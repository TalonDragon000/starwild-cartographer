import {
  DEFAULT_MARGIN,
  MAX_QTY,
  RESERVED_QUERY,
  applyPricing,
  calculate,
  clampMargin,
  craftedItems,
  loadSheets,
  parseCsv,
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
const priceSupply = document.querySelector("#price-supply");
const priceRetail = document.querySelector("#price-retail");
const priceProfit = document.querySelector("#price-profit");
const priceNote = document.querySelector("#price-note");
const priceFoot = document.querySelector("#price-foot");
const marginInput = document.querySelector("#margin");
const assumptions = document.querySelector("#detail-assumptions");
const priceBody = document.querySelector("#price-body");
const bulkTotal = document.querySelector("#bulk-total");
const bulkNote = document.querySelector("#bulk-note");
const bulkList = document.querySelector("#bulk-list");
const sourceList = document.querySelector("#source-list");

const countFormat = new Intl.NumberFormat("en-US");

let catalog = null;
let list = [];
let pricingMode = "round5";
let marginValue = DEFAULT_MARGIN;

document.querySelectorAll('input[name="pricing"]').forEach((input) => {
  input.addEventListener("change", () => {
    if (!input.checked) return;
    pricingMode = input.value;
    render({ rebuildList: false });
  });
});
marginInput.addEventListener("input", () => {
  const clamped = clampMargin(marginInput.value);
  if (clamped == null) {
    marginInput.setAttribute("aria-invalid", "true");
    return;
  }
  marginInput.removeAttribute("aria-invalid");
  marginValue = clamped;
  render({ rebuildList: false });
});
marginInput.addEventListener("blur", () => {
  const clamped = clampMargin(marginInput.value);
  marginValue = clamped ?? marginValue;
  marginInput.value = String(marginValue);
  marginInput.removeAttribute("aria-invalid");
  render({ rebuildList: false });
});
marginInput.addEventListener("wheel", (event) => {
  if (document.activeElement === marginInput) event.preventDefault();
}, { passive: false });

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
    const [items, recipes, locations, ships] = await Promise.all([
      fetchText("data/items.csv"),
      fetchText("data/recipes.csv"),
      fetchText("data/locations.csv"),
      fetchText("data/ships.csv"),
    ]);
    catalog = loadSheets({
      items: parseCsv(items),
      recipes: parseCsv(recipes),
      locations: parseCsv(locations),
      ships: parseCsv(ships),
    });
    fillSelect();
    readUrl();
    render({ rebuildList: true });
  } catch (error) {
    showError("The crafting list could not be loaded. Check the CSV files in data/.");
    summary.textContent = "The calculator did not load.";
    console.error(error);
  }
}

async function fetchText(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.text();
}

function fillSelect() {
  for (const item of craftedItems(catalog)) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.tier == null ? item.name : `${item.name}, tier ${item.tier}`;
    itemSelect.append(option);
  }
}

function readUrl() {
  const params = new URLSearchParams(location.search);
  const mode = params.get("pricing");
  if (mode === "round5" || mode === "margin") pricingMode = mode;
  if (params.has("margin")) {
    const margin = clampMargin(params.get("margin"));
    if (margin != null) marginValue = margin;
  }
  document.querySelector(`input[name="pricing"][value="${pricingMode}"]`).checked = true;
  marginInput.value = String(marginValue);
  const entries = [];
  for (const [id, value] of params) {
    if (RESERVED_QUERY.has(id)) continue;
    if (!craftedItems(catalog).some((item) => item.id === id)) continue;
    const qty = parseQuantity(value);
    if (qty == null || qty < 1) continue;
    const updated = upsertQuantity(entries, id, qty);
    entries.splice(0, entries.length, ...updated.entries);
  }
  list = entries;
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
  fillBulk(quote);
  fillSources(quote);
}

function writeUrl() {
  const params = new URLSearchParams();
  for (const entry of list) {
    if (entry.qty > 0) params.set(entry.id, String(entry.qty));
  }
  params.set("pricing", pricingMode);
  params.set("margin", String(marginValue));
  const query = params.toString();
  const next = query ? `${location.pathname}?${query}` : location.pathname;
  const current = `${location.pathname}${location.search}`;
  if (next !== current) history.replaceState(null, "", next);
}

function summaryText(quote) {
  if (quote.empty) return "Your list is empty. Choose an item and a quantity, then add it.";
  const priced = applyPricing(quote, pricingMode, marginValue);
  const items = quote.lines
    .map((line) => `${countFormat.format(line.qty)} × ${line.name}`)
    .join(", ");
  const supply = priced.supply.amount == null
    ? "Supply cost unknown."
    : `Supply cost ${formatPrice(priced.supply)}${priced.supply.complete ? "" : ", with unknown prices left out"}.`;
  const retail = priced.retail.amount == null
    ? "Suggested retail unknown."
    : `Suggested retail ${formatPrice(priced.retail)}.`;
  const profit = priced.profit.amount == null ? "Profit unknown." : `Profit ${formatPrice(priced.profit)}.`;
  const store = priced.store.amount == null
    ? "Store sell unknown."
    : `Store sell ${formatPrice(priced.store)}${priced.store.status === "estimated" ? ", includes estimates" : ""}.`;
  const assumed = quote.assumptions.length ? ` ${joinNames(quote.assumptions)} uses an assumed figure.` : "";
  return `${items}. ${supply} ${retail} ${profit} ${store}${assumed}`;
}

function directCells(row) {
  return [nameCell(row), numCell(row.qty, "Quantity")];
}

function rawCells(row) {
  const found = row.locations.length ? row.locations.join(", ") : "Not recorded";
  return [nameCell(row), numCell(row.qty, "Quantity"), textCell(found, "Found on")];
}

function fillPricing(quote) {
  const priced = applyPricing(quote, pricingMode, marginValue);
  fillPriceFigure(priceSupply, priced.supply);
  fillPriceFigure(priceRetail, priced.retail);
  fillPriceFigure(priceProfit, priced.profit);
  const note = priceNoteText(quote, priced);
  priceNote.hidden = note === "";
  priceNote.textContent = note;
  clear(priceBody);
  clear(priceFoot);
  for (const line of priced.lines) {
    const tr = document.createElement("tr");
    tr.append(
      nameCell(line),
      numCell(line.qty, "Qty"),
      moneyCell(line.supply, "Supply cost"),
      moneyCell(line.retail, "Suggested retail"),
      moneyCell(line.profit, "Profit"),
      storeCell(line),
    );
    priceBody.append(tr);
  }
  const total = document.createElement("tr");
  const label = document.createElement("th");
  label.scope = "row";
  label.textContent = "Total";
  total.append(
    label,
    textCell("", "Qty"),
    moneyCell(priced.supply, "Supply cost"),
    moneyCell(priced.retail, "Suggested retail"),
    moneyCell(priced.profit, "Profit"),
    moneyCell(priced.store, "Store"),
  );
  priceFoot.append(total);
}

function priceNoteText(quote, priced) {
  const bits = [];
  if (priced.store.status === "estimated") bits.push("The store total includes estimated prices");
  if (priced.supply.status === "estimated") bits.push("The supply cost includes estimated prices");
  if (!priced.supply.complete && priced.supply.excluded.length > 0) {
    bits.push(
      `${joinNames(priced.supply.excluded)} ${are(priced.supply.excluded)} left out of the supply cost because ${priced.supply.excluded.length === 1 ? "the price was not reported" : "the prices were not reported"}`,
    );
  }
  if (!priced.store.complete && priced.store.excluded.length > 0) {
    bits.push(
      `${joinNames(priced.store.excluded)} ${are(priced.store.excluded)} left out of the store total because ${priced.store.excluded.length === 1 ? "the sell price was not reported" : "the sell prices were not reported"}`,
    );
  }
  if (quote.assumptions.length > 0) bits.push(`${joinNames(quote.assumptions)} uses an assumed figure`);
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

function fillPriceFigure(node, price) {
  clear(node);
  node.classList.remove("price-unknown", "price-profit", "price-loss", "price-even");
  const text = formatPrice(price);
  if (text == null) {
    node.append(unknownNode());
    node.classList.add("price-unknown");
    return;
  }
  node.textContent = price.complete === false ? `${text} (known prices)` : text;
  if (price.amount > 0 && node.id === "price-profit") node.classList.add("price-profit");
  if (price.amount < 0 && node.id === "price-profit") node.classList.add("price-loss");
  if (price.amount === 0 && node.id === "price-profit") node.classList.add("price-even");
}

function fillBulk(quote) {
  clear(bulkTotal);
  bulkTotal.classList.remove("price-unknown");
  const selected = quote.bulk.selected;
  if (selected.complete && selected.amount != null) {
    bulkTotal.textContent = `${countFormat.format(selected.amount)} bulk`;
    bulkNote.textContent = "Every listed item has a recorded bulk.";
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
    const mark = item.status === "estimated" ? " (est.)" : "";
    li.textContent = `${item.name}: ${countFormat.format(item.bulk)} bulk${mark}. ${item.notes}`;
    bulkList.append(li);
  }
  for (const ship of quote.bulk.ships) {
    const li = document.createElement("li");
    li.textContent = `${ship.name}: ${countFormat.format(ship.bulk)} bulk. ${ship.notes}`;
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

function moneyCell(price, label) {
  const cell = document.createElement("td");
  cell.className = "num";
  const text = formatPrice(price);
  return withLabel(cell, label, text == null ? unknownNode() : text);
}

function storeCell(line) {
  const cell = document.createElement("td");
  cell.className = "num";
  const value = document.createElement("span");
  value.className = "cell-value";
  const text = formatPrice(line.store);
  if (text == null) value.append(unknownNode());
  else value.append(document.createTextNode(text));
  if (line.qty > 1 && line.sell && line.sell.amount != null && line.sell.status !== "unknown") {
    const each = document.createElement("span");
    each.className = "each-price";
    each.textContent = `${formatPrice(line.sell)} each`;
    value.append(each);
  }
  return withLabel(cell, "Store", value);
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

function formatPrice(price) {
  if (!price || price.amount == null || price.status === "unknown") return null;
  const suffix = price.status === "estimated" ? " (est.)" : "";
  return `${countFormat.format(price.amount)} ${catalog.credits}${suffix}`;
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
