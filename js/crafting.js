/** Recipe totals and credit math for the item calculator.

Prices stay null when they were not reported. Callers show that as unknown
and leave it out of the totals. This module does not fill in a number.

Data shape lives in data/crafting.json. Add a recipe, a price, or a world
there. The page reads the file. It does not keep its own copy.
*/

export const MAX_QTY = 1_000_000;

const TOP_KEYS = new Set(["updated", "credits", "notes", "items"]);
const ITEM_KEYS = new Set([
  "id",
  "name",
  "kind",
  "tier",
  "sell",
  "bulk",
  "locations",
  "recipe",
  "notes",
  "source",
  "assumed",
]);
const ITEM_REQUIRED = [
  "id",
  "name",
  "kind",
  "tier",
  "sell",
  "bulk",
  "locations",
  "recipe",
  "notes",
  "source",
];
const KINDS = new Set(["raw", "crafted", "reference"]);
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function catalogErrors(data) {
  const errors = [];
  const fail = (path, message) => errors.push(`${path}: ${message}`);

  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    fail("crafting", "must be an object");
    return errors;
  }

  for (const key of Object.keys(data)) {
    if (!TOP_KEYS.has(key)) fail("crafting", `unknown property ${key}`);
  }
  for (const key of ["updated", "credits", "notes", "items"]) {
    if (!Object.prototype.hasOwnProperty.call(data, key)) fail("crafting", `missing ${key}`);
  }

  if (!isRealDate(data.updated)) fail("crafting.updated", "must be YYYY-MM-DD");
  if (typeof data.credits !== "string" || data.credits.trim() === "") {
    fail("crafting.credits", "must be a non-empty string");
  }
  if (typeof data.notes !== "string" || data.notes.trim() === "") {
    fail("crafting.notes", "must be a non-empty string");
  }
  if (!Array.isArray(data.items)) {
    fail("crafting.items", "must be an array");
    return errors;
  }

  const byId = new Map();
  data.items.forEach((item, index) => {
    const path = `items[${index}]`;
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      fail(path, "must be an object");
      return;
    }
    for (const key of ITEM_REQUIRED) {
      if (!Object.prototype.hasOwnProperty.call(item, key)) fail(path, `missing ${key}`);
    }
    for (const key of Object.keys(item)) {
      if (!ITEM_KEYS.has(key)) fail(path, `unknown property ${key}`);
    }

    if (typeof item.id !== "string" || !ID_PATTERN.test(item.id)) {
      fail(`${path}.id`, "must be lowercase words separated by hyphens");
    } else if (byId.has(item.id)) {
      fail(`${path}.id`, `duplicate id ${item.id}`);
    } else {
      byId.set(item.id, item);
    }

    if (typeof item.name !== "string" || item.name.trim() === "") {
      fail(`${path}.name`, "must be a non-empty string");
    }
    if (!KINDS.has(item.kind)) {
      fail(`${path}.kind`, "must be raw, crafted, or reference");
    }

    const crafted = item.kind === "crafted";
    if (crafted) {
      if (!isPositiveInt(item.tier)) fail(`${path}.tier`, "must be a positive integer for a crafted item");
    } else if (item.tier !== null) {
      fail(`${path}.tier`, "must be null unless the item is crafted");
    }

    if (!isPrice(item.sell)) fail(`${path}.sell`, "must be a non-negative number or null");
    if (!isPrice(item.bulk)) fail(`${path}.bulk`, "must be a non-negative number or null");

    if (!Array.isArray(item.locations)) {
      fail(`${path}.locations`, "must be an array of worlds");
    } else {
      const seen = new Set();
      item.locations.forEach((world, worldIndex) => {
        if (typeof world !== "string" || world.trim() === "") {
          fail(`${path}.locations[${worldIndex}]`, "must be a non-empty string");
        } else if (seen.has(world)) {
          fail(`${path}.locations[${worldIndex}]`, `duplicate world ${world}`);
        } else {
          seen.add(world);
        }
      });
    }

    if (crafted) {
      if (!Array.isArray(item.recipe) || item.recipe.length === 0) {
        fail(`${path}.recipe`, "must list at least one ingredient");
      } else {
        const seen = new Set();
        item.recipe.forEach((entry, entryIndex) => {
          const entryPath = `${path}.recipe[${entryIndex}]`;
          if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
            fail(entryPath, "must be an object");
            return;
          }
          for (const key of Object.keys(entry)) {
            if (key !== "id" && key !== "qty") fail(entryPath, `unknown property ${key}`);
          }
          if (typeof entry.id !== "string" || !ID_PATTERN.test(entry.id)) {
            fail(`${entryPath}.id`, "must be an item id");
          } else if (seen.has(entry.id)) {
            fail(`${entryPath}.id`, `duplicate ingredient ${entry.id}`);
          } else {
            seen.add(entry.id);
          }
          if (!isPositiveInt(entry.qty)) {
            fail(`${entryPath}.qty`, `must be a whole number from 1 to ${MAX_QTY}`);
          }
        });
      }
    } else if (item.recipe !== null) {
      fail(`${path}.recipe`, "must be null unless the item is crafted");
    }

    if (typeof item.notes !== "string" || item.notes.trim() === "") {
      fail(`${path}.notes`, "must be a non-empty string");
    }
    if (typeof item.source !== "string" || item.source.trim() === "") {
      fail(`${path}.source`, "must be a non-empty string");
    }
    if (Object.prototype.hasOwnProperty.call(item, "assumed") && typeof item.assumed !== "boolean") {
      fail(`${path}.assumed`, "must be true or false");
    }
    if (item.assumed === true && (typeof item.notes !== "string" || !/assumed/i.test(item.notes))) {
      fail(`${path}.notes`, "must say the figure is assumed");
    }
  });

  for (const [id, item] of byId) {
    if (!Array.isArray(item.recipe)) continue;
    item.recipe.forEach((entry, entryIndex) => {
      if (!entry || typeof entry.id !== "string" || !byId.has(entry.id)) {
        fail(`items.${id}.recipe[${entryIndex}]`, `unknown item ${entry?.id}`);
      }
    });
  }

  const color = new Map();
  const reported = new Set();
  function visit(id, trail) {
    const state = color.get(id) ?? 0;
    if (state === 2) return;
    if (state === 1) {
      const cycle = [...trail, id].join(" -> ");
      if (!reported.has(cycle)) {
        reported.add(cycle);
        fail("items", `recipe cycle: ${cycle}`);
      }
      return;
    }
    color.set(id, 1);
    const item = byId.get(id);
    if (item && Array.isArray(item.recipe)) {
      for (const entry of item.recipe) {
        if (entry && typeof entry.id === "string" && byId.has(entry.id)) visit(entry.id, [...trail, id]);
      }
    }
    color.set(id, 2);
  }
  for (const id of byId.keys()) visit(id, []);

  return errors;
}

export function loadCatalog(data) {
  const errors = catalogErrors(data);
  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }
  const items = data.items.map(toItem);
  const byId = new Map(items.map((item) => [item.id, item]));
  return {
    credits: data.credits.trim(),
    items,
    byId,
  };
}

export function craftedItems(catalog) {
  return catalog.items.filter((item) => item.kind === "crafted");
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
  const direct = sumParts(
    catalog,
    lines.flatMap((line) => line.direct.map((part) => ({ id: part.id, qty: part.qty }))),
  );
  const raw = sumParts(
    catalog,
    lines.flatMap((line) => line.raw.map((part) => ({ id: part.id, qty: part.qty }))),
  );
  const used = usedItems(catalog, lines.map((line) => line.id));

  return {
    empty: false,
    credits: catalog.credits,
    lines,
    direct,
    raw,
    pricing: priceReport(lines, raw),
    bulk: bulkReport(catalog, lines),
    assumptions: used
      .filter((item) => item.assumed)
      .map((item) => ({ id: item.id, name: item.name, notes: item.notes, source: item.source })),
    used: used.map(describe),
  };
}

function emptyResult(catalog) {
  return {
    empty: true,
    credits: catalog.credits,
    lines: [],
    direct: [],
    raw: [],
    pricing: {
      crafted: { amount: null, complete: false, excluded: [] },
      raw: { amount: null, complete: false, excluded: [] },
      difference: { amount: null, scope: "unknown", excluded: [] },
    },
    bulk: bulkReport(catalog, []),
    assumptions: [],
    used: [],
  };
}

function lineFor(catalog, item, qty) {
  const direct = (item.recipe ?? []).map((ingredient) =>
    component(catalog, ingredient.id, ingredient.qty * qty),
  );
  const raw = sumParts(catalog, flattenRaw(catalog, item, qty));
  const lineSell = multiplyPrice(item.sell, qty);
  const rawValue = priceOf(raw);
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    tier: item.tier,
    qty,
    sell: item.sell,
    lineSell,
    bulk: item.bulk,
    notes: item.notes,
    source: item.source,
    assumed: item.assumed,
    direct,
    raw,
    rawValue,
    difference: lineSell == null || rawValue == null ? null : lineSell - rawValue,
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
  for (const part of parts) {
    qtyById.set(part.id, (qtyById.get(part.id) ?? 0) + part.qty);
  }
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
    lineSell: multiplyPrice(item.sell, qty),
    bulk: item.bulk,
    locations: item.locations.slice(),
    notes: item.notes,
    source: item.source,
    assumed: item.assumed,
  };
}

function priceReport(lines, raw) {
  const crafted = priceBundle(lines);
  const rawPrice = priceBundle(raw);
  const priced = lines.filter((line) => line.difference != null);
  const excluded = lines.filter((line) => line.difference == null).map(brief);
  let difference;
  if (priced.length === 0) {
    difference = { amount: null, scope: "unknown", excluded };
  } else if (priced.length === lines.length) {
    difference = {
      amount: priced.reduce((sum, line) => sum + line.difference, 0),
      scope: "full",
      excluded: [],
    };
  } else {
    difference = {
      amount: priced.reduce((sum, line) => sum + line.difference, 0),
      scope: "partial",
      excluded,
    };
  }
  return { crafted, raw: rawPrice, difference };
}

function priceBundle(lines) {
  let known = 0;
  let amount = 0;
  const excluded = [];
  for (const line of lines) {
    if (line.sell == null) excluded.push(brief(line));
    else {
      known += 1;
      amount += line.sell * line.qty;
    }
  }
  return {
    amount: known > 0 ? amount : null,
    complete: lines.length > 0 && excluded.length === 0,
    excluded,
  };
}

function priceOf(lines) {
  if (lines.length === 0) return null;
  if (lines.some((line) => line.sell == null)) return null;
  return lines.reduce((sum, line) => sum + line.sell * line.qty, 0);
}

function bulkReport(catalog, lines) {
  const backpack = catalog.byId.get("backpack");
  const known = catalog.items
    .filter((item) => item.bulk != null)
    .map((item) => ({ id: item.id, name: item.name, bulk: item.bulk, notes: item.notes }));
  let knownLines = 0;
  let amount = 0;
  const excluded = [];
  for (const line of lines) {
    if (line.bulk == null) excluded.push(brief(line));
    else {
      knownLines += 1;
      amount += line.bulk * line.qty;
    }
  }
  return {
    backpackBulk: backpack && typeof backpack.bulk === "number" ? backpack.bulk : null,
    known,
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

function toItem(item) {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    tier: item.tier,
    sell: item.sell,
    bulk: item.bulk,
    locations: item.locations.slice(),
    recipe: item.recipe == null ? null : item.recipe.map((entry) => ({ id: entry.id, qty: entry.qty })),
    notes: item.notes,
    source: item.source,
    assumed: item.assumed === true,
  };
}

function multiplyPrice(price, qty) {
  return price == null ? null : price * qty;
}

function isPrice(value) {
  return value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);
}

function isPositiveInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_QTY;
}

function isRealDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}
