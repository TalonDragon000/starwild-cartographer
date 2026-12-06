import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv, sheetErrors } from "../js/crafting.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function readCsv(name) {
  return parseCsv(readFileSync(join(root, "data", name), "utf8"));
}

const sheets = {
  items: readCsv("items.csv"),
  recipes: readCsv("recipes.csv"),
  locations: readCsv("locations.csv"),
  ships: readCsv("ships.csv"),
};
const errors = sheetErrors(sheets);
if (errors.length > 0) {
  for (const error of errors) console.error(error);
  process.exit(1);
}

console.log(
  `ok: ${sheets.items.length} items, ${sheets.recipes.length} recipe rows, ${sheets.locations.length} locations, ${sheets.ships.length} ships`,
);
