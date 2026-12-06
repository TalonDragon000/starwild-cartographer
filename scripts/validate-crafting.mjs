import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogErrors } from "../js/crafting.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(join(root, "data/crafting.json"), "utf8");

let data;
try {
  data = JSON.parse(raw);
} catch (error) {
  console.error(`data/crafting.json is not valid JSON: ${error.message}`);
  process.exit(1);
}

const errors = catalogErrors(data);
if (errors.length > 0) {
  for (const error of errors) console.error(error);
  process.exit(1);
}

const count = data.items.length;
console.log(`ok: ${count} crafting entr${count === 1 ? "y" : "ies"}`);
