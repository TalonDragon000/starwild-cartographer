import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MAX_QTY,
  calculate,
  catalogErrors,
  loadCatalog,
  parseQuantity,
  upsertQuantity,
} from "../js/crafting.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(join(root, "data/crafting.json"), "utf8");
const data = JSON.parse(raw);
const catalog = loadCatalog(data);

function pairs(lines) {
  return lines.map((line) => [line.id, line.qty]);
}

test("the shipped crafting file matches the schema", () => {
  assert.deepEqual(catalogErrors(data), []);
});

test("raw materials sell for 1 CR and are found on Eden", () => {
  const rawItems = catalog.items.filter((item) => item.kind === "raw");
  assert.deepEqual(
    rawItems.map((item) => item.id),
    ["wood", "fiber", "pod-panel", "iron-ore", "silica-ore", "copper-ore"],
  );
  for (const item of rawItems) {
    assert.equal(item.sell, 1);
    assert.deepEqual(item.locations, ["Eden"]);
    assert.equal(item.recipe, null);
  }
});

test("glass uses 1 wood and the quantity is marked assumed", () => {
  const glass = catalog.byId.get("glass");
  assert.equal(glass.assumed, true);
  assert.match(glass.notes, /assumed/i);
  assert.deepEqual(glass.recipe, [
    { id: "silica-ore", qty: 2 },
    { id: "wood", qty: 1 },
  ]);
  assert.equal(glass.sell, 3);
});

test("tier 2 sell prices stay unknown", () => {
  assert.equal(catalog.byId.get("thruster").sell, null);
  assert.equal(catalog.byId.get("control-board").sell, null);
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
  assert.ok(quote.raw.every((line) => line.kind === "raw"));
  assert.ok(quote.raw.every((line) => line.locations.length === 1 && line.locations[0] === "Eden"));
  assert.equal(quote.pricing.raw.amount, 27);
  assert.equal(quote.pricing.raw.complete, true);
  assert.equal(quote.pricing.crafted.amount, null);
  assert.equal(quote.pricing.crafted.complete, false);
  assert.deepEqual(quote.pricing.crafted.excluded.map((item) => item.id), ["thruster"]);
  assert.equal(quote.pricing.difference.amount, null);
  assert.equal(quote.pricing.difference.scope, "unknown");
  assert.equal(quote.lines[0].rawValue, 27);
  assert.equal(quote.lines[0].lineSell, null);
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
  assert.equal(quote.pricing.raw.amount, 9);
  assert.equal(quote.lines[0].rawValue, 9);
  assert.equal(quote.pricing.crafted.amount, null);
  assert.deepEqual(quote.assumptions.map((item) => item.id), ["glass"]);
});

test("1 thruster and 2 control boards sum raw materials and keep unknown sells out", () => {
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
  assert.equal(quote.pricing.raw.amount, 45);
  assert.equal(quote.pricing.crafted.amount, null);
  assert.deepEqual(
    quote.pricing.crafted.excluded.map((item) => item.id),
    ["thruster", "control-board"],
  );
  assert.equal(quote.pricing.difference.amount, null);
  assert.equal(quote.lines[0].rawValue, 27);
  assert.equal(quote.lines[1].rawValue, 18);
  assert.ok(quote.raw.every((line) => line.locations.join(",") === "Eden"));
});

test("each tier 1 item breaks even at 3 CR", () => {
  for (const id of ["iron-plates", "copper", "glass", "seal"]) {
    const quote = calculate(catalog, [{ id, qty: 1 }]);
    assert.equal(quote.pricing.crafted.amount, 3, id);
    assert.equal(quote.pricing.raw.amount, 3, id);
    assert.equal(quote.pricing.difference.amount, 0, id);
    assert.equal(quote.pricing.difference.scope, "full", id);
    assert.equal(quote.lines[0].difference, 0, id);
  }
});

test("a known craft beside an unknown sell does not invent a profit for the whole order", () => {
  const quote = calculate(catalog, [
    { id: "iron-plates", qty: 1 },
    { id: "thruster", qty: 1 },
  ]);
  assert.equal(quote.pricing.crafted.amount, 3);
  assert.equal(quote.pricing.crafted.complete, false);
  assert.equal(quote.pricing.raw.amount, 30);
  assert.equal(quote.pricing.raw.complete, true);
  assert.equal(quote.pricing.difference.scope, "partial");
  assert.equal(quote.pricing.difference.amount, 0);
  assert.notEqual(quote.pricing.difference.amount, 3 - 30);
  assert.deepEqual(quote.pricing.difference.excluded.map((item) => item.id), ["thruster"]);
});

test("a missing raw price stays null and drops out of the raw total", () => {
  const edited = structuredClone(data);
  edited.items.find((item) => item.id === "wood").sell = null;
  const priced = loadCatalog(edited);
  const quote = calculate(priced, [{ id: "iron-plates", qty: 1 }]);
  const wood = quote.raw.find((line) => line.id === "wood");
  assert.equal(wood.qty, 1);
  assert.equal(wood.sell, null);
  assert.equal(wood.lineSell, null);
  assert.equal(quote.pricing.crafted.amount, 3);
  assert.equal(quote.pricing.raw.amount, 2);
  assert.deepEqual(quote.pricing.raw.excluded.map((item) => item.id), ["wood"]);
  assert.equal(quote.lines[0].rawValue, null);
  assert.equal(quote.pricing.difference.amount, null);
  assert.equal(quote.pricing.difference.scope, "unknown");
});

test("recorded bulk is 3 for Hyperlite and 300 for a backpack, and other bulk stays unknown", () => {
  const quote = calculate(catalog, [{ id: "thruster", qty: 1 }]);
  assert.equal(quote.bulk.backpackBulk, 300);
  assert.deepEqual(
    quote.bulk.known.map((item) => [item.id, item.bulk]),
    [
      ["hyperlite", 3],
      ["backpack", 300],
    ],
  );
  assert.equal(quote.bulk.selected.amount, null);
  assert.equal(quote.bulk.selected.complete, false);
  assert.deepEqual(quote.bulk.selected.excluded.map((item) => item.id), ["thruster"]);

  const withBulk = loadCatalog({
    updated: "2026-12-06",
    credits: "CR",
    notes: "Fixture.",
    items: [
      {
        id: "wood",
        name: "Wood",
        kind: "raw",
        tier: null,
        sell: 1,
        bulk: null,
        locations: ["Eden"],
        recipe: null,
        notes: "Noted.",
        source: "Test",
      },
      {
        id: "backpack",
        name: "Backpack",
        kind: "reference",
        tier: null,
        sell: null,
        bulk: 300,
        locations: [],
        recipe: null,
        notes: "A backpack holds 300 bulk.",
        source: "Test",
      },
      {
        id: "widget",
        name: "Widget",
        kind: "crafted",
        tier: 1,
        sell: 5,
        bulk: 3,
        locations: [],
        recipe: [{ id: "wood", qty: 1 }],
        notes: "Noted.",
        source: "Test",
      },
    ],
  });
  const bulked = calculate(withBulk, [{ id: "widget", qty: 2 }]);
  assert.equal(bulked.bulk.selected.amount, 6);
  assert.equal(bulked.bulk.selected.complete, true);
  assert.equal(bulked.bulk.backpackBulk, 300);
  assert.equal(bulked.pricing.crafted.amount, 10);
  assert.equal(bulked.pricing.raw.amount, 2);
  assert.equal(bulked.pricing.difference.amount, 8);
});

test("adding an item already listed increases its quantity", () => {
  const start = [{ id: "thruster", qty: 1 }];
  const again = upsertQuantity(start, "thruster", 1);
  assert.equal(start[0].qty, 1);
  assert.deepEqual(again.entries, [{ id: "thruster", qty: 2 }]);
  assert.equal(again.capped, false);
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
  assert.equal(parseQuantity(""), null);
  assert.equal(parseQuantity("1.5"), null);
  assert.equal(parseQuantity("-1"), null);
  assert.equal(parseQuantity("01"), null);
  const quote = calculate(catalog, [
    { id: "seal", qty: 0 },
    { id: "seal", qty: "2" },
  ]);
  assert.equal(quote.lines.length, 1);
  assert.equal(quote.lines[0].qty, 2);
  assert.equal(quote.pricing.raw.amount, 6);
  assert.equal(calculate(catalog, [{ id: "thruster", qty: 0 }]).empty, true);
  assert.throws(
    () => calculate(catalog, [{ id: "seal", qty: 1.5 }]),
    /whole number/,
  );
  assert.throws(
    () => calculate(catalog, [{ id: "missing", qty: 1 }]),
    /Unknown item/,
  );
});

test("a recipe cycle and a bad price are rejected", () => {
  const cycled = {
    updated: "2026-12-06",
    credits: "CR",
    notes: "Fixture.",
    items: [
      {
        id: "left",
        name: "Left",
        kind: "crafted",
        tier: 1,
        sell: 1,
        bulk: null,
        locations: [],
        recipe: [{ id: "right", qty: 1 }],
        notes: "Noted.",
        source: "Test",
      },
      {
        id: "right",
        name: "Right",
        kind: "crafted",
        tier: 1,
        sell: 1,
        bulk: null,
        locations: [],
        recipe: [{ id: "left", qty: 1 }],
        notes: "Noted.",
        source: "Test",
      },
    ],
  };
  assert.ok(catalogErrors(cycled).some((error) => /cycle/i.test(error)));
  assert.throws(() => loadCatalog(cycled), /cycle/);

  const priced = structuredClone(data);
  priced.items.find((item) => item.id === "seal").sell = "3";
  assert.ok(catalogErrors(priced).some((error) => error.includes("sell")));
});
