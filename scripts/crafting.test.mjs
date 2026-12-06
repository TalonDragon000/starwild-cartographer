import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MAX_QTY,
  applyPricing,
  calculate,
  clampMargin,
  loadSheets,
  parseCsv,
  parseQuantity,
  sheetErrors,
  suggestRetail,
  upsertQuantity,
} from "../js/crafting.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function readCsv(name) {
  return parseCsv(readFileSync(join(root, "data", name), "utf8"));
}

function sheetsFromDisk() {
  return {
    items: readCsv("items.csv"),
    recipes: readCsv("recipes.csv"),
    locations: readCsv("locations.csv"),
    ships: readCsv("ships.csv"),
  };
}

const sheets = sheetsFromDisk();
const catalog = loadSheets(sheets);

function pairs(lines) {
  return lines.map((line) => [line.id, line.qty]);
}

test("the shipped sheet CSVs match the schema", () => {
  assert.deepEqual(sheetErrors(sheets), []);
});

test("quoted commas stay inside one field", () => {
  const rows = parseCsv('id,notes\nquartz-fin,"HUD, or a landmark"\n');
  assert.equal(rows[0].notes, "HUD, or a landmark");
});

test("raw materials sell for 1 CR and resolve to Eden", () => {
  const rawItems = ["wood", "fiber", "pod-panel", "iron-ore", "silica-ore", "copper-ore"].map((id) =>
    catalog.byId.get(id),
  );
  for (const item of rawItems) {
    assert.equal(item.sell.amount, 1);
    assert.equal(item.sell.status, "confirmed");
    assert.deepEqual(item.locations, ["Eden"]);
    assert.equal(item.recipe, null);
  }
  assert.deepEqual(catalog.byId.get("hyperlite").locations, ["Starfall"]);
});

test("glass uses 1 wood and the quantity is marked assumed", () => {
  const glass = catalog.byId.get("glass");
  assert.equal(glass.assumed, true);
  assert.match(glass.notes, /assumed/i);
  assert.equal(glass.recipe.find((entry) => entry.id === "wood").assumed, true);
  assert.equal(glass.recipe.find((entry) => entry.id === "wood").qty, 1);
  assert.equal(glass.sell.amount, 3);
  assert.equal(glass.sell.status, "confirmed");
});

test("tier 2 store prices are estimates", () => {
  assert.deepEqual(catalog.byId.get("thruster").sell, { amount: 27, status: "estimated", complete: true });
  assert.deepEqual(catalog.byId.get("control-board").sell, { amount: 9, status: "estimated", complete: true });
});

test("1 thruster breaks down to the reported raw materials and 27 CR", () => {
  const quote = calculate(catalog, [{ id: "thruster", qty: 1 }]);
  assert.deepEqual(pairs(quote.direct), [
    ["iron-plates", 4],
    ["copper", 3],
    ["seal", 2],
  ]);
  assert.deepEqual(pairs(quote.raw), [
    ["wood", 7],
    ["fiber", 6],
    ["iron-ore", 8],
    ["copper-ore", 6],
  ]);
  assert.ok(quote.raw.every((line) => line.locations[0] === "Eden"));
  assert.equal(quote.pricing.supply.amount, 27);
  assert.equal(quote.pricing.supply.status, "calculated");
  assert.equal(quote.pricing.store.amount, 27);
  assert.equal(quote.pricing.store.status, "estimated");
  assert.equal(quote.lines[0].supply.amount, 27);
  assert.equal(quote.lines[0].store.amount, 27);
});

test("1 control board breaks down to 4 copper ore, 2 silica ore, 3 wood, and 9 CR", () => {
  const quote = calculate(catalog, [{ id: "control-board", qty: 1 }]);
  assert.deepEqual(pairs(quote.direct), [
    ["copper", 2],
    ["glass", 1],
  ]);
  assert.deepEqual(pairs(quote.raw), [
    ["wood", 3],
    ["silica-ore", 2],
    ["copper-ore", 4],
  ]);
  assert.equal(quote.pricing.supply.amount, 9);
  assert.equal(quote.lines[0].supply.amount, 9);
  assert.equal(quote.pricing.store.amount, 9);
  assert.equal(quote.pricing.store.status, "estimated");
  assert.deepEqual(quote.assumptions.map((item) => item.id), ["glass"]);
});

test("1 thruster and 2 control boards sum raw materials and keep estimated sells", () => {
  const quote = calculate(catalog, [
    { id: "thruster", qty: 1 },
    { id: "control-board", qty: 2 },
  ]);
  assert.deepEqual(pairs(quote.direct), [
    ["iron-plates", 4],
    ["copper", 7],
    ["glass", 2],
    ["seal", 2],
  ]);
  assert.deepEqual(pairs(quote.raw), [
    ["wood", 13],
    ["fiber", 6],
    ["iron-ore", 8],
    ["silica-ore", 4],
    ["copper-ore", 14],
  ]);
  assert.equal(quote.raw.reduce((sum, line) => sum + line.qty, 0), 45);
  assert.equal(quote.pricing.supply.amount, 45);
  assert.equal(quote.pricing.supply.status, "calculated");
  assert.equal(quote.pricing.store.amount, 45);
  assert.equal(quote.pricing.store.status, "estimated");
  assert.equal(quote.pricing.store.complete, true);
  assert.equal(quote.lines[0].supply.amount, 27);
  assert.equal(quote.lines[1].supply.amount, 18);
  assert.equal(quote.lines[1].store.amount, 18);
  assert.ok(quote.raw.every((line) => line.locations.join(",") === "Eden"));
});

test("each tier 1 item breaks even at 3 CR", () => {
  for (const id of ["iron-plates", "copper", "glass", "seal"]) {
    const quote = calculate(catalog, [{ id, qty: 1 }]);
    assert.equal(quote.pricing.store.amount, 3, id);
    assert.equal(quote.pricing.store.status, "confirmed", id);
    assert.equal(quote.pricing.supply.amount, 3, id);
    assert.equal(quote.lines[0].store.amount - quote.lines[0].supply.amount, 0, id);
  }
});

test("an estimated store price stays in the total and is labeled estimated", () => {
  const quote = calculate(catalog, [
    { id: "iron-plates", qty: 1 },
    { id: "thruster", qty: 1 },
  ]);
  assert.equal(quote.pricing.store.amount, 30);
  assert.equal(quote.pricing.store.status, "estimated");
  assert.equal(quote.pricing.store.complete, true);
  assert.equal(quote.pricing.supply.amount, 30);
  assert.equal(quote.lines[0].store.status, "confirmed");
  assert.equal(quote.lines[1].store.status, "estimated");
});

test("a missing raw price stays unknown and drops out of the supply cost", () => {
  const edited = structuredClone(sheets);
  const wood = edited.items.find((item) => item.id === "wood");
  wood.sell_price_cr = "";
  wood.sell_price_status = "unknown";
  const priced = loadSheets(edited);
  const quote = calculate(priced, [{ id: "iron-plates", qty: 1 }]);
  const woodLine = quote.raw.find((line) => line.id === "wood");
  assert.equal(woodLine.qty, 1);
  assert.equal(woodLine.sell.status, "unknown");
  assert.equal(woodLine.sell.amount, null);
  assert.equal(quote.pricing.store.amount, 3);
  assert.equal(quote.pricing.supply.amount, 2);
  assert.equal(quote.pricing.supply.complete, false);
  assert.deepEqual(quote.pricing.supply.excluded.map((item) => item.id), ["wood"]);
  assert.equal(quote.lines[0].supply.status, "unknown");
});

test("suggested retail rounds up to the next 5 CR and applies a margin", () => {
  assert.equal(suggestRetail(27, "round5"), 30);
  assert.equal(suggestRetail(9, "round5"), 10);
  assert.equal(suggestRetail(27, "margin", 20), 34);
  assert.equal(suggestRetail(9, "margin", 20), 12);
  assert.equal(suggestRetail(10, "margin", 0), 10);
  assert.equal(clampMargin(120), 95);
  assert.equal(suggestRetail(27, "margin", 120), suggestRetail(27, "margin", 95));
  const quote = calculate(catalog, [
    { id: "thruster", qty: 1 },
    { id: "control-board", qty: 2 },
  ]);
  const rounded = applyPricing(quote, "round5", 20);
  assert.equal(rounded.lines[0].retail.amount, 30);
  assert.equal(rounded.lines[1].retail.amount, 20);
  assert.equal(rounded.retail.amount, 50);
  assert.equal(rounded.profit.amount, 5);
  const margin = applyPricing(quote, "margin", 20);
  assert.equal(margin.lines[0].retail.amount, 34);
  assert.equal(margin.lines[1].retail.amount, 24);
  assert.equal(margin.retail.amount, 58);
  assert.equal(margin.profit.amount, 13);
});

test("recorded bulk is 3 for Hyperlite, and crafted bulk stays unknown", () => {
  const quote = calculate(catalog, [{ id: "thruster", qty: 1 }]);
  assert.deepEqual(
    quote.bulk.known.filter((item) => item.id === "hyperlite").map((item) => [item.id, item.bulk, item.status]),
    [["hyperlite", 3, "confirmed"]],
  );
  assert.ok(quote.bulk.ships.some((ship) => ship.bulk === 1200));
  assert.equal(quote.bulk.selected.amount, null);
  assert.equal(quote.bulk.selected.complete, false);
});

test("adding an item already listed increases its quantity", () => {
  const start = [{ id: "thruster", qty: 1 }];
  const again = upsertQuantity(start, "thruster", 1);
  assert.equal(start[0].qty, 1);
  assert.deepEqual(again.entries, [{ id: "thruster", qty: 2 }]);
  const withBoards = upsertQuantity(again.entries, "control-board", "2");
  assert.deepEqual(withBoards.entries, [
    { id: "thruster", qty: 2 },
    { id: "control-board", qty: 2 },
  ]);
  const capped = upsertQuantity([{ id: "seal", qty: MAX_QTY - 1 }], "seal", 5);
  assert.equal(capped.entries[0].qty, MAX_QTY);
  assert.equal(capped.capped, true);
  assert.throws(() => upsertQuantity([], "seal", 0), /whole number/);
});

test("quantities are whole numbers, and a zero quantity is left out", () => {
  assert.equal(parseQuantity("2"), 2);
  assert.equal(parseQuantity(0), 0);
  assert.equal(parseQuantity("1.5"), null);
  const quote = calculate(catalog, [
    { id: "seal", qty: 0 },
    { id: "seal", qty: "2" },
  ]);
  assert.equal(quote.lines.length, 1);
  assert.equal(quote.lines[0].qty, 2);
  assert.equal(quote.pricing.supply.amount, 6);
  assert.equal(calculate(catalog, [{ id: "thruster", qty: 0 }]).empty, true);
  assert.throws(() => calculate(catalog, [{ id: "seal", qty: 1.5 }]), /whole number/);
  assert.throws(() => calculate(catalog, [{ id: "missing", qty: 1 }]), /Unknown item/);
});

test("a recipe cycle and a price without a status are rejected", () => {
  const base = {
    locations: [{ id: "eden", name: "Eden", type: "planet", parent_id: "", notes: "Home.", source: "Test" }],
    ships: [],
  };
  const item = (id, extra = {}) => ({
    id,
    name: id,
    type: "crafted",
    tier: "1",
    sell_price_cr: "1",
    sell_price_status: "confirmed",
    bulk_per_unit: "",
    bulk_status: "unknown",
    raw_value_cr: "",
    raw_value_status: "unknown",
    locations: "",
    notes: "Noted.",
    source: "Test",
    ...extra,
  });
  const recipe = (output, input) => ({
    output_id: output,
    output_qty: "1",
    input_id: input,
    input_qty: "1",
    assumed: "false",
    source: "Test",
  });
  const cycled = {
    ...base,
    items: [item("left"), item("right")],
    recipes: [recipe("left", "right"), recipe("right", "left")],
  };
  assert.ok(sheetErrors(cycled).some((error) => /cycle/i.test(error)));
  assert.throws(() => loadSheets(cycled), /cycle/);

  const unpriced = {
    ...base,
    items: [item("wood", { type: "raw", tier: "0", sell_price_cr: "1", sell_price_status: "" })],
    recipes: [],
  };
  assert.ok(sheetErrors(unpriced).some((error) => error.includes("sell_price")));
});
