/** One line per joint number: how many search rows it gets and what each row is. */
import { readFileSync } from "node:fs";
import { JOINT_ROUTES } from "../packages/core/src/data/jointRoutes.js";
import { expandRouteRow, searchRoutes } from "../packages/core/src/index.js";
import { realisationKey } from "../packages/core/src/jointLedger.js";

const index = JSON.parse(readFileSync("data/routes.index.json", "utf8")) as { routes: unknown[] };
const routes = index.routes.map((row) => expandRouteRow(row as never));
const codes = process.argv.slice(2).length ? process.argv.slice(2) : [...JOINT_ROUTES].sort();

let total = 0;
for (const code of codes) {
  const hits = searchRoutes(routes, code, 40).filter((hit) => hit.entry.code.toUpperCase() === code.toUpperCase());
  if (hits.length === 0) continue;
  total += hits.length;
  console.log(`${code.padEnd(6)} ${hits.length}  ${hits.map((hit) => realisationKey(hit.entry)).join(" ")}`);
}
console.log(`total rows ${total}`);
