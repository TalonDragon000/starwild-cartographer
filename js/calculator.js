import {
  MAX_QTY,
  calculate,
  craftedItems,
  loadCatalog,
  parseQuantity,
  upsertQuantity,
} from "./crafting.js";

const form = document.querySelector("#adder");
const itemSelect = document.querySelector("#item");
const addQty = document.querySelector("#add-qty");
const addError = document.querySelector("#add-error");
const listEl = document.querySelector("#my-list");
const summary = document.querySelector("#summary");
const loadError = document.querySelector("#load-error");
const results = document.querySelector("#results");
const directBody = document.querySelector("#direct-body");
const rawBody = document.querySelector("#raw-body");
const priceCrafted = document.querySelector("#price-crafted");
const priceRaw = document.querySelector("#price-raw");
const priceDifference = document.querySelector("#price-difference");
const priceNote = document.querySelector("#price-note");
const assumptions = document.querySelector("#detail-assumptions");
const priceBody = document.querySelector("#price-body");
const bulkTotal = document.querySelector("#bulk-total");
const bulkNote = document.querySelector("#bulk-note");
const bulkList = document.querySelector("#bulk-list");
const sourceList = document.querySelector("#source-list");

const countFormat = new Intl.NumberFormat("en-US");

let catalog = null;
let list = [];

form.addEventListener("submit", (event) => {
  event.preventDefault();
  addFromForm();
});
addQty.addEventListener("wheel", (event) => {
  if (document.activeElement === addQty) event.preventDefault();
}, { passive: false });

main();

async function main() {
  try {
    const response = await fetch("data/crafting.json");
    if (!response.ok) throw new Error(`data/crafting.json returned ${response.status}`);
    catalog = loadCatalog(await response.json());
    fillSelect();
    list = listFromUrl();
    render({ rebuildList: true });
  } catch (error) {
    showError("The crafting list could not be loaded. Check data/crafting.json.");
    summary.textContent = "The calculator did not load.";
    console.error(error);
  }
}

function fillSelect() {
  for (const item of craftedItems(catalog)) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.tier == null ? item.name : `${item.name}, tier ${item.tier}`;
    itemSelect.append(option);
  }
}

function listFromUrl() {
  const params = new URLSearchParams(location.search);
  const entries = [];
  for (const [id, value] of params) {
    if (!craftedItems(catalog).some((item) => item.id === id)) continue;
    const qty = parseQuantity(value);
    if (qty == null || qty < 1) continue;
    const updated = upsertQuantity(entries, id, qty);
    entries.splice(0, entries.length, ...updated.entries);
  }
  return entries;
}

function addFromForm() {
  clearAddError();
  const id = itemSelect.value;
  const qty = parseQuantity(addQty.value.trim());
  if (!id) {
    itemSelect.setAttribute("aria-invalid", "true");
    showAddError("Choose an item.");
    itemSelect.focus();
    return;
  }
  if (qty == null || qty < 1) {
    addQty.setAttribute("aria-invalid", "true");
    showAddError(`Enter a whole number from 1 to ${countFormat.format(MAX_QTY)}.`);
    addQty.focus();
    return;
  }
  const updated = upsertQuantity(list, id, qty);
  list = updated.entries;
  addQty.value = "1";
  render({ rebuildList: true });
  if (updated.capped) {
    const item = catalog.byId.get(id);
    showAddError(`${item.name} stops at ${countFormat.format(MAX_QTY)}.`);
  }
}

function paintList() {
  clear(listEl);
  for (const entry of list) {
    const item = catalog.byId.get(entry.id);
    listEl.append(listRow(item, entry.qty));
  }
}

function listRow(item, qty) {
  const row = document.createElement("li");
  row.className = "list-row";

  const name = document.createElement("p");
  name.className = "list-name";
  name.id = `list-name-${item.id}`;
  name.textContent = item.name;

  const qtyWrap = document.createElement("div");
  qtyWrap.className = "list-qty";
  const label = document.createElement("label");
  label.htmlFor = `list-qty-${item.id}`;
  const hiddenName = document.createElement("span");
  hiddenName.className = "visually-hidden";
  hiddenName.textContent = `${item.name} `;
  label.append(hiddenName, document.createTextNode("Quantity"));
  const input = document.createElement("input");
  input.id = `list-qty-${item.id}`;
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "1";
  input.max = String(MAX_QTY);
  input.step = "1";
  input.value = String(qty);
  input.autocomplete = "off";
  input.setAttribute("aria-describedby", `list-error-${item.id}`);
  input.addEventListener("input", () => onListQty(item.id, input));
  input.addEventListener("blur", () => commitListQty(item.id, input));
  input.addEventListener("wheel", (event) => {
    if (document.activeElement === input) event.preventDefault();
  }, { passive: false });
  qtyWrap.append(label, input);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", `Remove ${item.name}`);
  remove.addEventListener("click", () => removeItem(item.id));

  const error = document.createElement("p");
  error.id = `list-error-${item.id}`;
  error.className = "qty-error";
  error.hidden = true;

  row.append(name, qtyWrap, remove, error);
  return row;
}

function onListQty(id, input) {
  const error = document.getElementById(`list-error-${id}`);
  const qty = parseQuantity(input.value.trim());
  if (qty == null || qty < 1) {
    input.setAttribute("aria-invalid", "true");
    error.hidden = false;
    error.textContent = `Enter a whole number from 1 to ${countFormat.format(MAX_QTY)}.`;
    return;
  }
  input.removeAttribute("aria-invalid");
  error.hidden = true;
  const entry = list.find((item) => item.id === id);
  if (!entry || entry.qty === qty) return;
  entry.qty = qty;
  render({ rebuildList: false });
}

function commitListQty(id, input) {
  const qty = parseQuantity(input.value.trim());
  if (qty != null && qty >= 1) return;
  const entry = list.find((item) => item.id === id);
  input.value = String(entry ? entry.qty : 1);
  input.removeAttribute("aria-invalid");
  const error = document.getElementById(`list-error-${id}`);
  if (error) error.hidden = true;
}

function removeItem(id) {
  const index = list.findIndex((entry) => entry.id === id);
  if (index < 0) return;
  list.splice(index, 1);
  render({ rebuildList: true });
  const buttons = listEl.querySelectorAll("button");
  const next = buttons[index] || buttons[index - 1] || itemSelect;
  next.focus();
}

function render({ rebuildList }) {
  if (!catalog) return;
  if (rebuildList) paintList();
  writeUrl();

  let quote;
  try {
    quote = calculate(catalog, list);
  } catch (error) {
    showError("The totals could not be calculated.");
    console.error(error);
    return;
  }

  clearPageError();
  summary.textContent = summaryText(quote);
  summary.classList.toggle("calc-empty", quote.empty);
  summary.classList.toggle("visually-hidden", !quote.empty);
  if (quote.empty) {
    results.hidden = true;
    return;
  }

  results.hidden = false;
  fillTable(directBody, quote.direct, directCells);
  fillTable(rawBody, quote.raw, rawCells);
  fillPricing(quote);
  fillAssumptions(quote);
  fillItemPrices(quote);
  fillBulk(quote);
  fillSources(quote);
}

function writeUrl() {
  const params = new URLSearchParams();
  for (const entry of list) {
    if (entry.qty > 0) params.set(entry.id, String(entry.qty));
  }
  const query = params.toString();
  const next = query ? `${location.pathname}?${query}` : location.pathname;
  const current = `${location.pathname}${location.search}`;
  if (next !== current) history.replaceState(null, "", next);
}

function summaryText(quote) {
  if (quote.empty) return "Your list is empty. Choose an item and a quantity, then add it.";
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
    difference = quote.pricing.difference.scope === "partial" ? "Priced items break even." : "Breaks even.";
  } else if (quote.pricing.difference.amount > 0) {
    difference = `${money(quote.pricing.difference.amount)} profit.`;
  } else {
    difference = `${money(Math.abs(quote.pricing.difference.amount))} loss.`;
  }
  const assumed = quote.assumptions.length ? ` ${joinNames(quote.assumptions)} uses an assumed figure.` : "";
  return `${items}. ${raw} ${crafted} ${difference}${assumed}`;
}

function directCells(row) {
  return [nameCell(row), numCell(row.qty, "Quantity")];
}

function rawCells(row) {
  const found = row.locations.length ? row.locations.join(", ") : "Not recorded";
  return [nameCell(row), numCell(row.qty, "Quantity"), textCell(found, "Found on")];
}

function fillPricing(quote) {
  fillMoneyFigure(priceCrafted, quote.pricing.crafted);
  fillMoneyFigure(priceRaw, quote.pricing.raw);
  fillDifference(priceDifference, quote.pricing.difference);
  const note = priceNoteText(quote);
  priceNote.hidden = note === "";
  priceNote.textContent = note;
}

function priceNoteText(quote) {
  const { crafted, raw, difference } = quote.pricing;
  const bits = [];
  if (crafted.excluded.length > 0) {
    bits.push(
      `${joinNames(crafted.excluded)} ${are(crafted.excluded)} left out of the crafted sell and the difference because ${crafted.excluded.length === 1 ? "the sell price was not reported" : "the sell prices were not reported"}`,
    );
  } else if (difference.scope === "full") {
    if (difference.amount === 0) bits.push("Crafting and selling returns the same credits as selling the raw materials");
    else if (difference.amount > 0) bits.push(`Crafting and selling returns ${money(difference.amount)} more than selling the raw materials`);
    else bits.push(`Selling the raw materials returns ${money(Math.abs(difference.amount))} more than crafting and selling`);
  } else if (difference.scope === "partial") {
    bits.push(`The difference counts only priced items. ${joinNames(difference.excluded)} ${are(difference.excluded)} left out`);
  }
  if (raw.excluded.length > 0) {
    bits.push(
      `${joinNames(raw.excluded)} ${are(raw.excluded)} left out of the raw total because ${raw.excluded.length === 1 ? "the sell price was not reported" : "the sell prices were not reported"}`,
    );
  }
  if (quote.assumptions.length > 0) {
    bits.push(`${joinNames(quote.assumptions)} uses an assumed figure`);
  }
  return bits.length ? `${bits.join(". ")}.` : "";
}

function fillAssumptions(quote) {
  clear(assumptions);
  if (quote.assumptions.length === 0) {
    assumptions.hidden = true;
    return;
  }
  assumptions.hidden = false;
  const list = document.createElement("ul");
  for (const item of quote.assumptions) {
    const li = document.createElement("li");
    li.textContent = `${item.name}: ${item.notes}`;
    list.append(li);
  }
  assumptions.append(list);
}

function fillItemPrices(quote) {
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

function fillBulk(quote) {
  clear(bulkTotal);
  bulkTotal.classList.remove("price-unknown");
  const selected = quote.bulk.selected;
  if (selected.complete && selected.amount != null) {
    bulkTotal.textContent = `${countFormat.format(selected.amount)} bulk`;
    bulkNote.textContent = quote.bulk.backpackBulk == null
      ? "Every listed item has a recorded bulk."
      : `Every listed item has a recorded bulk. A backpack holds ${countFormat.format(quote.bulk.backpackBulk)} bulk.`;
  } else {
    bulkTotal.append(unknownNode());
    bulkTotal.classList.add("price-unknown");
    bulkNote.textContent = selected.excluded.length > 0
      ? `${joinNames(selected.excluded)} ${are(selected.excluded)} left out because bulk was not reported, so the bulk total is unknown.`
      : "Bulk for the listed items was not reported.";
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

function fillTable(body, rows, cellsFor) {
  clear(body);
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const value of cellsFor(row)) tr.append(value);
    body.append(tr);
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

function showAddError(message) {
  addError.hidden = false;
  addError.textContent = message;
}

function clearAddError() {
  addError.hidden = true;
  addError.textContent = "";
  itemSelect.removeAttribute("aria-invalid");
  addQty.removeAttribute("aria-invalid");
}

function showError(message) {
  loadError.hidden = false;
  loadError.textContent = message;
}

function clearPageError() {
  loadError.hidden = true;
  loadError.textContent = "";
}
