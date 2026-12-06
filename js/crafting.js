/** Recipe totals, store prices, and suggested retail for the item calculator.

Figures come from the sheet CSVs in data/. An empty cell is unknown.
confirmed and calculated prices show as recorded. estimated prices are
included and labeled. Unknown prices stay out of the totals.

This module does not invent a number for an unknown price.
*/

export const MAX_QTY = 1_000_000;
export const DEFAULT_MARGIN = 20;
export const RESERVED_QUERY = new Set(["pricing", "margin"]);

const STATUSES = new Set(["confirmed", "calculated", "estimated", "unknown"]);
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ITEM_HEADERS = [
  "id",
  "name",
  "type",
  "tier",
  "sell_price_cr",
  "sell_price_status",
  "bulk_per_unit",
  "bulk_status",
  "raw_value_cr",
  "raw_value_status",
  "locations",
  "notes",
  "source",
];
const RECIPE_HEADERS = ["output_id", "output_qty", "input_id", "input_qty", "assumed", "source"];
const LOCATION_HEADERS = ["id", "name", "type", "parent_id", "notes", "source"];
const SHIP_HEADERS = ["id", "name", "bulk", "max_speed_kmh", "fuel", "notes", "source"];

export function parseCsv(text) {
  const source = String(text).replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell.trim() === "")) rows.pop();
  if (rows.length === 0) return [];
  const headers = rows[0].map((header) => header.trim());
  return rows.slice(1).filter((cells) => cells.some((cell) => cell.trim() !== "")).map((cells) => {
    const record = {};
    headers.forEach((header, index) => {
      record[header] = cells[index] ?? "";
    });
    return record;
  });
}

export function sheetErrors(sheets) {
  const errors = [];
  const fail = (path, message) => errors.push(`${path}: ${message}`);
  const items = sheets?.items;
  const recipes = sheets?.recipes;
  const locations = sheets?.locations;
  const ships = sheets?.ships;
  if (!Array.isArray(items) || !Array.isArray(recipes) || !Array.isArray(locations) || !Array.isArray(ships)) {
    fail("sheets", "items, recipes, locations, and ships are required");
    return errors;
  }

  requireHeaders(items, ITEM_HEADERS, "items", fail);
  requireHeaders(recipes, RECIPE_HEADERS, "recipes", fail);
  requireHeaders(locations, LOCATION_HEADERS, "locations", fail);
  requireHeaders(ships, SHIP_HEADERS, "ships", fail);

  const locationIds = new Set();
  locations.forEach((row, index) => {
    const path = `locations[${index}]`;
    if (!ID_PATTERN.test(cell(row, "id"))) fail(`${path}.id`, "must be lowercase words separated by hyphens");
    else if (locationIds.has(cell(row, "id"))) fail(`${path}.id`, `duplicate id ${cell(row, "id")}`);
    else locationIds.add(cell(row, "id"));
    if (cell(row, "name") === "") fail(`${path}.name`, "must be a non-empty string");
    const parent = cell(row, "parent_id");
    if (parent !== "" && !ID_PATTERN.test(parent)) fail(`${path}.parent_id`, "must be a location id or empty");
  });
  locations.forEach((row, index) => {
    const parent = cell(row, "parent_id");
    if (parent !== "" && !locationIds.has(parent)) fail(`locations[${index}].parent_id`, `unknown location ${parent}`);
  });

  const itemIds = new Map();
  items.forEach((row, index) => {
    const path = `items[${index}]`;
    const id = cell(row, "id");
    if (!ID_PATTERN.test(id)) fail(`${path}.id`, "must be lowercase words separated by hyphens");
    else if (itemIds.has(id)) fail(`${path}.id`, `duplicate id ${id}`);
    else itemIds.set(id, row);
    if (cell(row, "name") === "") fail(`${path}.name`, "must be a non-empty string");
    const tier = cell(row, "tier");
    if (tier !== "" && !/^\d+$/.test(tier)) fail(`${path}.tier`, "must be a whole number or empty");
    readPriced(cell(row, "sell_price_cr"), cell(row, "sell_price_status"), `${path}.sell_price`, fail);
    readPriced(cell(row, "bulk_per_unit"), cell(row, "bulk_status"), `${path}.bulk`, fail);
    readPriced(cell(row, "raw_value_cr"), cell(row, "raw_value_status"), `${path}.raw_value`, fail);
    splitIds(cell(row, "locations")).forEach((locationId) => {
      if (!ID_PATTERN.test(locationId)) fail(`${path}.locations`, `bad id ${locationId}`);
      else if (!locationIds.has(locationId)) fail(`${path}.locations`, `unknown location ${locationId}`);
    });
    if (cell(row, "notes") === "") fail(`${path}.notes`, "must be a non-empty string");
    if (cell(row, "source") === "") fail(`${path}.source`, "must be a non-empty string");
  });

  const recipeKeys = new Set();
  recipes.forEach((row, index) => {
    const path = `recipes[${index}]`;
    const outputId = cell(row, "output_id");
    const inputId = cell(row, "input_id");
    if (!itemIds.has(outputId)) fail(`${path}.output_id`, `unknown item ${outputId}`);
    if (!itemIds.has(inputId)) fail(`${path}.input_id`, `unknown item ${inputId}`);
    if (!isPositiveIntText(cell(row, "output_qty"))) fail(`${path}.output_qty`, "must be a positive whole number");
    if (!isPositiveIntText(cell(row, "input_qty"))) fail(`${path}.input_qty`, "must be a positive whole number");
    const assumed = cell(row, "assumed").toLowerCase();
    if (assumed !== "true" && assumed !== "false") fail(`${path}.assumed`, "must be true or false");
    if (cell(row, "source") === "") fail(`${path}.source`, "must be a non-empty string");
    const key = `${outputId}:${inputId}`;
    if (recipeKeys.has(key)) fail(path, `duplicate ingredient ${inputId} for ${outputId}`);
    recipeKeys.add(key);
  });

  const shipsSeen = new Set();
  ships.forEach((row, index) => {
    const path = `ships[${index}]`;
    const id = cell(row, "id");
    if (!ID_PATTERN.test(id)) fail(`${path}.id`, "must be lowercase words separated by hyphens");
    else if (shipsSeen.has(id)) fail(`${path}.id`, `duplicate id ${id}`);
    else shipsSeen.add(id);
    if (cell(row, "name") === "") fail(`${path}.name`, "must be a non-empty string");
    const bulk = cell(row, "bulk");
    if (bulk !== "" && !/^\d+(\.\d+)?$/.test(bulk)) fail(`${path}.bulk`, "must be a number or empty");
    if (cell(row, "notes") === "") fail(`${path}.notes`, "must be a non-empty string");
    if (cell(row, "source") === "") fail(`${path}.source`, "must be a non-empty string");
  });

  const recipeByOutput = new Map();
  for (const row of recipes) {
    const outputId = cell(row, "output_id");
    if (!itemIds.has(outputId) || !itemIds.has(cell(row, "input_id"))) continue;
    if (!recipeByOutput.has(outputId)) recipeByOutput.set(outputId, []);
    recipeByOutput.get(outputId).push(cell(row, "input_id"));
  }
  const color = new Map();
  function visit(id, trail) {
    const state = color.get(id) ?? 0;
    if (state === 2) return;
    if (state === 1) {
      fail("recipes", `recipe cycle: ${[...trail, id].join(" -> ")}`);
      return;
    }
    color.set(id, 1);
    for (const inputId of recipeByOutput.get(id) ?? []) {
      if (itemIds.has(inputId)) visit(inputId, [...trail, id]);
    }
    color.set(id, 2);
  }
  for (const id of itemIds.keys()) visit(id, []);

  return errors;
}

export function loadSheets(sheets) {
  const errors = sheetErrors(sheets);
  if (errors.length > 0) throw new Error(errors.join("\n"));

  const locationName = new Map(sheets.locations.map((row) => [cell(row, "id"), cell(row, "name")]));
  const recipesByOutput = new Map();
  for (const row of sheets.recipes) {
    const outputId = cell(row, "output_id");
    const outputQty = Number(cell(row, "output_qty"));
    if (!recipesByOutput.has(outputId)) recipesByOutput.set(outputId, []);
    recipesByOutput.get(outputId).push({
      id: cell(row, "input_id"),
      qty: Number(cell(row, "input_qty")) / outputQty,
      assumed: cell(row, "assumed").toLowerCase() === "true",
    });
  }

  const items = sheets.items.map((row) => {
    const id = cell(row, "id");
    const recipe = recipesByOutput.get(id) ?? null;
    const tierText = cell(row, "tier");
    return {
      id,
      name: cell(row, "name"),
      kind: cell(row, "type") || "other",
      tier: tierText === "" ? null : Number(tierText),
      sell: readPriced(cell(row, "sell_price_cr"), cell(row, "sell_price_status"), "sell", () => {}),
      bulk: readPriced(cell(row, "bulk_per_unit"), cell(row, "bulk_status"), "bulk", () => {}),
      locations: splitIds(cell(row, "locations")).map((locationId) => locationName.get(locationId)),
      recipe,
      notes: cell(row, "notes"),
      source: cell(row, "source"),
      assumed: Boolean(recipe?.some((entry) => entry.assumed)),
    };
  });
  const ships = sheets.ships.map((row) => ({
    id: cell(row, "id"),
    name: cell(row, "name"),
    bulk: cell(row, "bulk") === "" ? null : Number(cell(row, "bulk")),
    notes: cell(row, "notes"),
    source: cell(row, "source"),
  }));
  return {
    credits: "CR",
    items,
    byId: new Map(items.map((item) => [item.id, item])),
    ships,
  };
}

export function craftedItems(catalog) {
  return catalog.items.filter((item) => item.recipe && item.recipe.length > 0);
}

export function clampMargin(value) {
  const number = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(number)) return null;
  return Math.min(95, Math.max(0, number));
}

export function suggestRetail(cost, mode, marginPercent = DEFAULT_MARGIN) {
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return null;
  if (mode === "round5") return Math.ceil(cost / 5) * 5;
  if (mode !== "margin") return null;
  const margin = clampMargin(marginPercent);
  if (margin == null) return null;
  return ceilWhole(cost / (1 - margin / 100));
}

export function applyPricing(quote, mode, marginPercent = DEFAULT_MARGIN) {
  const margin = clampMargin(marginPercent) ?? DEFAULT_MARGIN;
  const lines = quote.lines.map((line) => {
    const unit = line.unitSupply;
    if (!unit || unit.status === "unknown" || unit.amount == null || unit.complete === false) {
      return { ...line, retail: unknownPrice(), profit: unknownPrice() };
    }
    const unitRetail = suggestRetail(unit.amount, mode, margin);
    const amount = unitRetail * line.qty;
    const status = unit.status === "estimated" ? "estimated" : "calculated";
    const retail = { amount, status, complete: true };
    const profit = { amount: amount - line.supply.amount, status, complete: true };
    return { ...line, retail, profit };
  });
  return {
    mode,
    margin,
    supply: quote.pricing.supply,
    store: quote.pricing.store,
    retail: sumPrices(lines.map((line) => line.retail)),
    profit: sumPrices(lines.map((line) => line.profit)),
    lines,
  };
}

export function upsertQuantity(entries, id, qty) {
  const amount = parseQuantity(qty);
  if (amount == null || amount < 1) {
    throw new Error(`Quantity for ${id} must be a whole number from 1 to ${MAX_QTY}`);
  }
  const next = entries.map((entry) => ({ id: entry.id, qty: entry.qty }));
  const existing = next.find((entry) => entry.id === id);
  if (!existing) {
    next.push({ id, qty: amount });
    return { entries: next, capped: false };
  }
  const sum = existing.qty + amount;
  existing.qty = sum > MAX_QTY ? MAX_QTY : sum;
  return { entries: next, capped: sum > MAX_QTY };
}

export function parseQuantity(value) {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > MAX_QTY) return null;
    return value;
  }
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) return null;
  const qty = Number(value);
  if (!Number.isSafeInteger(qty) || qty > MAX_QTY) return null;
  return qty;
}

export function calculate(catalog, selections) {
  const chosen = [];
  for (const selection of selections) {
    const qty = parseQuantity(selection?.qty);
    const id = selection?.id;
    if (qty == null) {
      throw new Error(`Quantity for ${id} must be a whole number from 0 to ${MAX_QTY}`);
    }
    if (qty === 0) continue;
    const item = catalog.byId.get(id);
    if (!item) throw new Error(`Unknown item ${id}`);
    chosen.push({ item, qty });
  }
  if (chosen.length === 0) return emptyResult(catalog);

  const lines = chosen.map(({ item, qty }) => lineFor(catalog, item, qty));
  const direct = sumParts(catalog, lines.flatMap((line) => line.direct.map((part) => ({ id: part.id, qty: part.qty }))));
  const raw = sumParts(catalog, lines.flatMap((line) => line.raw.map((part) => ({ id: part.id, qty: part.qty }))));
  const used = usedItems(catalog, lines.map((line) => line.id));
  return {
    empty: false,
    credits: catalog.credits,
    lines,
    direct,
    raw,
    pricing: {
      supply: priceOf(raw),
      store: sumPrices(lines.map((line) => ({ price: line.store, id: line.id, name: line.name }))),
    },
    bulk: bulkReport(catalog, lines),
    assumptions: used
      .filter((item) => item.assumed)
      .map((item) => ({ id: item.id, name: item.name, notes: item.notes, source: item.source })),
    used: used.map(describe),
  };
}

function emptyResult(catalog) {
  const unknown = unknownPrice();
  return {
    empty: true,
    credits: catalog.credits,
    lines: [],
    direct: [],
    raw: [],
    pricing: { supply: unknown, store: unknown },
    bulk: bulkReport(catalog, []),
    assumptions: [],
    used: [],
  };
}

function lineFor(catalog, item, qty) {
  const direct = (item.recipe ?? []).map((ingredient) => component(catalog, ingredient.id, ingredient.qty * qty));
  const unitRaw = sumParts(catalog, flattenRaw(catalog, item, 1));
  const raw = sumParts(catalog, flattenRaw(catalog, item, qty));
  const pricedUnit = priceOf(unitRaw);
  const unitSupply = pricedUnit.complete ? pricedUnit : unknownPrice();
  const supply = unitSupply.status === "unknown" ? unknownPrice() : scalePrice(unitSupply, qty);
  const store = scalePrice(item.sell, qty);
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    tier: item.tier,
    qty,
    sell: item.sell,
    store,
    bulk: item.bulk,
    notes: item.notes,
    source: item.source,
    assumed: item.assumed,
    direct,
    raw,
    unitSupply,
    supply,
  };
}

function flattenRaw(catalog, item, qty, trail = new Set()) {
  if (!item.recipe || item.recipe.length === 0) return [{ id: item.id, qty }];
  if (trail.has(item.id)) throw new Error(`Recipe cycle at ${item.id}`);
  trail.add(item.id);
  const parts = [];
  for (const ingredient of item.recipe) {
    const next = catalog.byId.get(ingredient.id);
    if (!next) throw new Error(`Unknown item ${ingredient.id}`);
    parts.push(...flattenRaw(catalog, next, ingredient.qty * qty, trail));
  }
  trail.delete(item.id);
  return parts;
}

function sumParts(catalog, parts) {
  const qtyById = new Map();
  for (const part of parts) qtyById.set(part.id, (qtyById.get(part.id) ?? 0) + part.qty);
  const lines = [];
  for (const item of catalog.items) {
    const qty = qtyById.get(item.id);
    if (qty) lines.push(component(catalog, item.id, qty));
  }
  return lines;
}

function component(catalog, id, qty) {
  const item = catalog.byId.get(id);
  if (!item) throw new Error(`Unknown item ${id}`);
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    tier: item.tier,
    qty,
    sell: item.sell,
    lineSell: scalePrice(item.sell, qty),
    bulk: item.bulk,
    locations: item.locations.slice(),
    notes: item.notes,
    source: item.source,
    assumed: item.assumed,
  };
}

function priceOf(lines) {
  if (lines.length === 0) return unknownPrice();
  return sumPrices(lines.map((line) => ({
    price: scalePrice(line.sell, line.qty),
    id: line.id,
    name: line.name,
  })));
}

function sumPrices(entries) {
  const known = [];
  const excluded = [];
  let unknown = 0;
  for (const entry of entries) {
    const price = entry && Object.prototype.hasOwnProperty.call(entry, "price") ? entry.price : entry;
    if (!price || price.status === "unknown" || price.amount == null) {
      unknown += 1;
      if (entry?.id) excluded.push({ id: entry.id, name: entry.name });
    } else {
      known.push(price);
    }
  }
  if (known.length === 0) return { ...unknownPrice(), excluded };
  return {
    amount: known.reduce((sum, price) => sum + price.amount, 0),
    status: known.some((price) => price.status === "estimated")
      ? "estimated"
      : known.length > 1 || known.some((price) => price.status === "calculated")
        ? "calculated"
        : "confirmed",
    complete: unknown === 0,
    excluded,
  };
}

function scalePrice(price, qty) {
  if (!price || price.status === "unknown" || price.amount == null) return unknownPrice();
  return { amount: price.amount * qty, status: price.status, complete: true };
}

function unknownPrice() {
  return { amount: null, status: "unknown", complete: false, excluded: [] };
}

function bulkReport(catalog, lines) {
  const known = catalog.items
    .filter((item) => item.bulk.status !== "unknown")
    .map((item) => ({
      id: item.id,
      name: item.name,
      bulk: item.bulk.amount,
      status: item.bulk.status,
      notes: item.notes,
    }));
  const ships = (catalog.ships ?? []).filter((ship) => ship.bulk != null);
  let knownLines = 0;
  let amount = 0;
  const excluded = [];
  for (const line of lines) {
    if (!line.bulk || line.bulk.status === "unknown" || line.bulk.amount == null) excluded.push(brief(line));
    else {
      knownLines += 1;
      amount += line.bulk.amount * line.qty;
    }
  }
  return {
    known,
    ships,
    selected: {
      amount: knownLines > 0 ? amount : null,
      complete: lines.length > 0 && excluded.length === 0,
      excluded,
    },
  };
}

function usedItems(catalog, ids) {
  const seen = new Set();
  function add(id) {
    if (seen.has(id)) return;
    seen.add(id);
    const item = catalog.byId.get(id);
    if (!item) return;
    for (const ingredient of item.recipe ?? []) add(ingredient.id);
  }
  for (const id of ids) add(id);
  return catalog.items.filter((item) => seen.has(item.id));
}

function describe(item) {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    notes: item.notes,
    source: item.source,
    assumed: item.assumed,
    sell: item.sell,
    locations: item.locations.slice(),
  };
}

function brief(line) {
  return { id: line.id, name: line.name };
}

function requireHeaders(rows, headers, label, fail) {
  if (rows.length === 0) return;
  for (const header of headers) {
    if (!Object.prototype.hasOwnProperty.call(rows[0], header)) fail(label, `missing column ${header}`);
  }
}

function readPriced(amountText, statusText, path, fail) {
  const status = String(statusText ?? "").trim().toLowerCase();
  const amount = String(amountText ?? "").trim();
  if (status === "" || status === "unknown") {
    if (amount !== "") fail(path, "a number needs a status");
    return { amount: null, status: "unknown", complete: false };
  }
  if (!STATUSES.has(status)) {
    fail(path, "status must be confirmed, calculated, estimated, or unknown");
    return { amount: null, status: "unknown", complete: false };
  }
  if (!/^\d+(\.\d+)?$/.test(amount)) {
    fail(path, `${status} needs a number`);
    return { amount: null, status: "unknown", complete: false };
  }
  return { amount: Number(amount), status, complete: true };
}

function splitIds(value) {
  return String(value ?? "").split(",").map((part) => part.trim()).filter(Boolean);
}

function cell(row, key) {
  return String(row?.[key] ?? "").trim();
}

function isPositiveIntText(value) {
  return /^[1-9]\d*$/.test(value) && Number(value) <= MAX_QTY;
}

function ceilWhole(value) {
  const nearest = Math.round(value);
  if (Math.abs(value - nearest) < 1e-9) return nearest;
  return Math.ceil(value);
}
