import {
  MAX_QTY,
  calculate,
  craftedItems,
  loadCatalog,
  parseQuantity,
} from "./crafting.js";

const form = document.querySelector("#picker");
const itemFields = document.querySelector("#item-fields");
const summary = document.querySelector("#summary");
const loadError = document.querySelector("#load-error");
const emptyState = document.querySelector("#calc-empty");
const report = document.querySelector("#report");
const assumption = document.querySelector("#assumption");
const directBody = document.querySelector("#direct-body");
const rawBody = document.querySelector("#raw-body");
const priceCrafted = document.querySelector("#price-crafted");
const priceRaw = document.querySelector("#price-raw");
const priceDifference = document.querySelector("#price-difference");
const priceNotes = document.querySelector("#price-notes");
const priceBody = document.querySelector("#price-body");
const bulkTotal = document.querySelector("#bulk-total");
const bulkNote = document.querySelector("#bulk-note");
const bulkList = document.querySelector("#bulk-list");
const sourceList = document.querySelector("#source-list");

const inputs = new Map();
const lastGood = new Map();
const countFormat = new Intl.NumberFormat("en-US");

let catalog = null;

form.addEventListener("submit", (event) => event.preventDefault());
document.querySelector("#clear").addEventListener("click", clearQuantities);

main();

async function main() {
  try {
    const response = await fetch("data/crafting.json");
    if (!response.ok) throw new Error(`data/crafting.json returned ${response.status}`);
    catalog = loadCatalog(await response.json());
    buildPicker();
    applyUrl();
    render();
  } catch (error) {
    showError("The crafting list could not be loaded. Check data/crafting.json.");
    summary.textContent = "The calculator did not load.";
    console.error(error);
  }
}

function buildPicker() {
  for (const item of craftedItems(catalog)) {
    itemFields.append(craftRow(item));
    lastGood.set(item.id, 0);
  }
}

function craftRow(item) {
  const row = document.createElement("li");
  row.className = "craft-row";
  row.dataset.tier = item.tier == null ? "" : String(item.tier);

  const info = document.createElement("div");
  info.className = "craft-info";
  const title = document.createElement("h3");
  title.id = `item-${item.id}`;
  title.textContent = item.name;
  const meta = document.createElement("p");
  meta.className = "hint";
  meta.textContent = itemMeta(item);
  info.append(title, meta);
  if (item.assumed) {
    const note = document.createElement("p");
    note.className = "assumed-note";
    note.textContent = item.notes;
    info.append(note);
  }

  const control = document.createElement("div");
  control.className = "qty-control";
  const label = document.createElement("label");
  label.htmlFor = `qty-${item.id}`;
  const hiddenName = document.createElement("span");
  hiddenName.className = "visually-hidden";
  hiddenName.textContent = `${item.name} `;
  label.append(hiddenName, document.createTextNode("Quantity"));

  const minus = document.createElement("button");
  minus.type = "button";
  minus.textContent = "−";
  minus.setAttribute("aria-label", `Decrease ${item.name} quantity`);
  minus.addEventListener("click", () => step(item.id, -1));

  const input = document.createElement("input");
  input.id = `qty-${item.id}`;
  input.name = item.id;
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "0";
  input.max = String(MAX_QTY);
  input.step = "1";
  input.value = "0";
  input.autocomplete = "off";
  input.setAttribute("aria-describedby", `qty-error-${item.id} item-${item.id}`);
  input.addEventListener("input", render);
  input.addEventListener("blur", () => commitQuantity(item.id));
  input.addEventListener("wheel", (event) => {
    if (document.activeElement === input) event.preventDefault();
  }, { passive: false });

  const plus = document.createElement("button");
  plus.type = "button";
  plus.textContent = "+";
  plus.setAttribute("aria-label", `Increase ${item.name} quantity`);
  plus.addEventListener("click", () => step(item.id, 1));

  control.append(label, minus, input, plus);

  const error = document.createElement("p");
  error.id = `qty-error-${item.id}`;
  error.className = "qty-error";
  error.hidden = true;
  error.textContent = `Enter a whole number from 0 to ${countFormat.format(MAX_QTY)}.`;

  row.append(info, control, error);
  inputs.set(item.id, input);
  return row;
}

function itemMeta(item) {
  const recipe = (item.recipe ?? [])
    .map((ingredient) => {
      const next = catalog.byId.get(ingredient.id);
      return `${countFormat.format(ingredient.qty)} ${next ? next.name : ingredient.id}`;
    })
    .join(" + ");
  const tier = item.tier == null ? "" : `Tier ${item.tier} · `;
  const sell = item.sell == null ? "sell ?" : `sells ${countFormat.format(item.sell)} ${catalog.credits}`;
  return `${tier}${recipe} · ${sell}`;
}

function applyUrl() {
  const params = new URLSearchParams(location.search);
  for (const [id, input] of inputs) {
    if (!params.has(id)) continue;
    const parsed = parseQuantity(params.get(id));
    if (parsed == null) continue;
    input.value = String(parsed);
    lastGood.set(id, parsed);
  }
}

function clearQuantities() {
  for (const [id, input] of inputs) {
    input.value = "0";
    input.removeAttribute("aria-invalid");
    document.getElementById(`qty-error-${id}`).hidden = true;
    lastGood.set(id, 0);
  }
  render();
  const first = inputs.values().next().value;
  if (first) first.focus();
}

function step(id, delta) {
  const input = inputs.get(id);
  const parsed = parseQuantity(input.value.trim());
  const base = parsed == null ? (lastGood.get(id) ?? 0) : parsed;
  const next = Math.min(MAX_QTY, Math.max(0, base + delta));
  input.value = String(next);
  input.removeAttribute("aria-invalid");
  document.getElementById(`qty-error-${id}`).hidden = true;
  lastGood.set(id, next);
  render();
}

function commitQuantity(id) {
  const input = inputs.get(id);
  if (input.value.trim() !== "") return;
  input.value = "0";
  input.removeAttribute("aria-invalid");
  document.getElementById(`qty-error-${id}`).hidden = true;
  lastGood.set(id, 0);
  render();
}

function currentQuantities() {
  const quantities = new Map();
  for (const [id, input] of inputs) {
    const raw = input.value.trim();
    const error = document.getElementById(`qty-error-${id}`);
    if (raw === "") {
      input.removeAttribute("aria-invalid");
      error.hidden = true;
      lastGood.set(id, 0);
      quantities.set(id, 0);
      continue;
    }
    const parsed = parseQuantity(raw);
    if (parsed == null) {
      input.setAttribute("aria-invalid", "true");
      error.hidden = false;
      quantities.set(id, lastGood.get(id) ?? 0);
      continue;
    }
    input.removeAttribute("aria-invalid");
    error.hidden = true;
    lastGood.set(id, parsed);
    quantities.set(id, parsed);
  }
  return quantities;
}

function render() {
  if (!catalog) return;
  const quantities = currentQuantities();
  writeUrl(quantities);
  const selections = craftedItems(catalog).map((item) => ({
    id: item.id,
    qty: quantities.get(item.id) ?? 0,
  }));

  let quote;
  try {
    quote = calculate(catalog, selections);
  } catch (error) {
    showError("The totals could not be calculated.");
    console.error(error);
    return;
  }

  clearPageError();
  summary.textContent = summaryText(quote);
  if (quote.empty) {
    emptyState.hidden = false;
    report.hidden = true;
    return;
  }

  emptyState.hidden = true;
  report.hidden = false;
  fillAssumptions(quote);
  fillTable(directBody, quote.direct, directCells);
  fillTable(rawBody, quote.raw, rawCells);
  fillPricing(quote);
  fillBulk(quote);
  fillSources(quote);
}

function writeUrl(quantities) {
  const params = new URLSearchParams();
  for (const item of craftedItems(catalog)) {
    const qty = quantities.get(item.id) ?? 0;
    if (qty > 0) params.set(item.id, String(qty));
  }
  const query = params.toString();
  const next = query ? `${location.pathname}?${query}` : location.pathname;
  const current = `${location.pathname}${location.search}`;
  if (next !== current) history.replaceState(null, "", next);
}

function summaryText(quote) {
  if (quote.empty) return "Set a quantity to see materials and prices.";
  const items = quote.lines
    .map((line) => `${countFormat.format(line.qty)} × ${line.name}`)
    .join(", ");
  const raw = quote.pricing.raw.amount == null
    ? "Raw value unknown."
    : `Raw materials ${money(quote.pricing.raw.amount)}${quote.pricing.raw.complete ? "" : ", with unknown prices left out"}.`;
  const crafted = quote.pricing.crafted.amount == null
    ? "Crafted sell unknown."
    : `Crafted sell ${money(quote.pricing.crafted.amount)}${quote.pricing.crafted.complete ? "" : ", with unknown prices left out"}.`;
  let difference;
  if (quote.pricing.difference.amount == null) difference = "Difference unknown.";
  else if (quote.pricing.difference.amount === 0) {
    difference = quote.pricing.difference.scope === "partial"
      ? "Priced items break even."
      : "Breaks even.";
  } else if (quote.pricing.difference.amount > 0) {
    difference = `${money(quote.pricing.difference.amount)} profit.`;
  } else {
    difference = `${money(Math.abs(quote.pricing.difference.amount))} loss.`;
  }
  const assumed = quote.assumptions.length
    ? ` ${joinNames(quote.assumptions)} uses an assumed figure.`
    : "";
  return `${items}. ${raw} ${crafted} ${difference}${assumed}`;
}

function fillAssumptions(quote) {
  clear(assumption);
  if (quote.assumptions.length === 0) {
    assumption.hidden = true;
    return;
  }
  assumption.hidden = false;
  const title = document.createElement("p");
  title.className = "assumption-title";
  title.textContent = quote.assumptions.length === 1 ? "Assumed figure" : "Assumed figures";
  const list = document.createElement("ul");
  for (const item of quote.assumptions) {
    const li = document.createElement("li");
    li.textContent = `${item.name}: ${item.notes}`;
    list.append(li);
  }
  assumption.append(title, list);
}

function fillTable(body, rows, cellsFor) {
  clear(body);
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const value of cellsFor(row)) tr.append(value);
    body.append(tr);
  }
}

function directCells(row) {
  return [
    nameCell(row),
    numCell(row.qty, "Quantity"),
    moneyCell(row.sell, "Sell each"),
    moneyCell(row.lineSell, "Line value"),
  ];
}

function rawCells(row) {
  const found = row.locations.length ? row.locations.join(", ") : "Not recorded";
  return [
    nameCell(row),
    numCell(row.qty, "Quantity"),
    textCell(found, "Found on"),
    moneyCell(row.sell, "Sell each"),
    moneyCell(row.lineSell, "Line value"),
  ];
}

function fillPricing(quote) {
  fillMoneyFigure(priceCrafted, quote.pricing.crafted);
  fillMoneyFigure(priceRaw, quote.pricing.raw);
  fillDifference(priceDifference, quote.pricing.difference);
  clear(priceNotes);
  const notes = priceNoteText(quote);
  priceNotes.hidden = notes.length === 0;
  for (const note of notes) {
    const li = document.createElement("li");
    li.textContent = note;
    priceNotes.append(li);
  }

  clear(priceBody);
  for (const line of quote.lines) {
    const tr = document.createElement("tr");
    tr.append(
      nameCell(line),
      numCell(line.qty, "Quantity"),
      moneyCell(line.sell, "Sell each"),
      moneyCell(line.lineSell, "Line sell"),
      moneyCell(line.rawValue, "Raw value"),
      differenceCell(line.difference, "Difference"),
    );
    priceBody.append(tr);
  }
}

function fillMoneyFigure(node, bundle) {
  clear(node);
  node.classList.remove("price-unknown", "price-profit", "price-loss", "price-even");
  if (bundle.amount == null) {
    node.append(unknownNode());
    node.classList.add("price-unknown");
    return;
  }
  const suffix = bundle.complete ? "" : " (known prices)";
  node.textContent = `${money(bundle.amount)}${suffix}`;
}

function fillDifference(node, difference) {
  clear(node);
  node.classList.remove("price-unknown", "price-profit", "price-loss", "price-even");
  if (difference.amount == null) {
    node.append(unknownNode());
    node.classList.add("price-unknown");
    return;
  }
  const partial = difference.scope === "partial" ? " (priced items)" : "";
  if (difference.amount === 0) {
    node.textContent = `Breaks even${partial}`;
    node.classList.add("price-even");
    return;
  }
  if (difference.amount > 0) {
    node.textContent = `${money(difference.amount)} profit${partial}`;
    node.classList.add("price-profit");
    return;
  }
  node.textContent = `${money(Math.abs(difference.amount))} loss${partial}`;
  node.classList.add("price-loss");
}

function priceNoteText(quote) {
  const notes = [];
  const { crafted, raw, difference } = quote.pricing;
  if (crafted.excluded.length > 0) {
    notes.push(
      `${joinNames(crafted.excluded)} ${are(crafted.excluded)} left out of the crafted sell because ${crafted.excluded.length === 1 ? "the sell price was not reported" : "the sell prices were not reported"}.`,
    );
  }
  if (raw.excluded.length > 0) {
    notes.push(
      `${joinNames(raw.excluded)} ${are(raw.excluded)} left out of the raw total because ${raw.excluded.length === 1 ? "the sell price was not reported" : "the sell prices were not reported"}.`,
    );
  }
  if (difference.scope === "full") {
    if (difference.amount === 0) {
      notes.push("Crafting and selling returns the same credits as selling the raw materials.");
    } else if (difference.amount > 0) {
      notes.push(`Crafting and selling returns ${money(difference.amount)} more than selling the raw materials.`);
    } else {
      notes.push(`Selling the raw materials returns ${money(Math.abs(difference.amount))} more than crafting and selling.`);
    }
  } else if (difference.scope === "partial") {
    const priced = quote.lines.filter((line) => line.difference != null);
    const bits = priced.map((line) => {
      if (line.difference === 0) return `${line.name} breaks even`;
      if (line.difference > 0) return `${line.name} profits ${money(line.difference)}`;
      return `${line.name} loses ${money(Math.abs(line.difference))}`;
    });
    notes.push(
      `The difference counts only ${bits.join("; ")}. ${joinNames(difference.excluded)} ${are(difference.excluded)} left out. Raw materials for left-out items stay in the raw total.`,
    );
  } else if (quote.lines.length > 0) {
    notes.push("The crafting difference is unknown because no selected item has both a sell price and known raw prices.");
  }
  return notes;
}

function fillBulk(quote) {
  clear(bulkTotal);
  bulkTotal.classList.remove("price-unknown");
  const selected = quote.bulk.selected;
  if (selected.complete && selected.amount != null) {
    bulkTotal.textContent = `${countFormat.format(selected.amount)} bulk`;
  } else {
    bulkTotal.append(unknownNode());
    bulkTotal.classList.add("price-unknown");
  }

  if (selected.complete && selected.amount != null) {
    bulkNote.textContent = quote.bulk.backpackBulk == null
      ? "Every selected item has a recorded bulk."
      : `Every selected item has a recorded bulk. A backpack holds ${countFormat.format(quote.bulk.backpackBulk)} bulk.`;
  } else if (selected.excluded.length > 0) {
    bulkNote.textContent = `${joinNames(selected.excluded)} ${are(selected.excluded)} left out because bulk was not reported, so the bulk total is unknown.`;
  } else {
    bulkNote.textContent = "Bulk for the selected items was not reported.";
  }

  clear(bulkList);
  for (const item of quote.bulk.known) {
    const li = document.createElement("li");
    li.textContent = `${item.name}: ${countFormat.format(item.bulk)} bulk. ${item.notes}`;
    bulkList.append(li);
  }
}

function fillSources(quote) {
  clear(sourceList);
  for (const item of quote.used) {
    const li = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = item.name;
    li.append(name, document.createTextNode(` — ${item.notes} Source: ${item.source}`));
    sourceList.append(li);
  }
}

function nameCell(row) {
  const cell = document.createElement("th");
  cell.scope = "row";
  cell.textContent = row.name;
  if (row.assumed) {
    cell.append(document.createTextNode(" "));
    const badge = document.createElement("span");
    badge.className = "calc-badge";
    badge.textContent = "Assumed";
    cell.append(badge);
  }
  return cell;
}

function numCell(value, label) {
  const cell = document.createElement("td");
  cell.className = "num";
  return withLabel(cell, label, countFormat.format(value));
}

function textCell(value, label) {
  return withLabel(document.createElement("td"), label, value);
}

function moneyCell(amount, label) {
  const cell = document.createElement("td");
  cell.className = "num";
  return withLabel(cell, label, amount == null ? unknownNode() : money(amount));
}

function differenceCell(amount, label) {
  const cell = document.createElement("td");
  let value;
  if (amount == null) value = unknownNode();
  else if (amount === 0) value = "Breaks even";
  else if (amount > 0) value = `${money(amount)} profit`;
  else value = `${money(Math.abs(amount))} loss`;
  return withLabel(cell, label, value);
}

function withLabel(cell, label, value) {
  if (label) {
    const tag = document.createElement("span");
    tag.className = "cell-label";
    tag.setAttribute("aria-hidden", "true");
    tag.textContent = label;
    cell.append(tag);
  }
  const content = document.createElement("span");
  content.className = "cell-value";
  if (typeof value === "string") content.textContent = value;
  else content.append(value);
  cell.append(content);
  return cell;
}

function unknownNode() {
  const fragment = document.createDocumentFragment();
  fragment.append(document.createTextNode("?"));
  const hidden = document.createElement("span");
  hidden.className = "visually-hidden";
  hidden.textContent = " unknown";
  fragment.append(hidden);
  return fragment;
}

function money(amount) {
  return `${countFormat.format(amount)} ${catalog.credits}`;
}

function joinNames(items) {
  const names = items.map((item) => item.name);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function are(items) {
  return items.length === 1 ? "is" : "are";
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function showError(message) {
  loadError.hidden = false;
  loadError.textContent = message;
}

function clearPageError() {
  loadError.hidden = true;
  loadError.textContent = "";
}
