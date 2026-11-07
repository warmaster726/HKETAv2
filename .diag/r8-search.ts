/** What the search list actually returns for one number, row by row. */
import { readFileSync } from "node:fs";
import { expandRouteRow, searchRoutes } from "../packages/core/src/index.js";
import { realisationKey } from "../packages/core/src/jointLedger.js";

const code = process.argv[2] ?? "R8";
const index = JSON.parse(readFileSync("data/routes.index.json", "utf8")) as { routes: unknown[] };
const routes = index.routes.map((row) => expandRouteRow(row as never));
const hits = searchRoutes(routes, code, 20).filter((hit) => hit.entry.code.toUpperCase() === code.toUpperCase());
for (const hit of hits) {
  const e = hit.entry;
  console.log(
    `${realisationKey(e).padEnd(10)} ${e.origin.en} → ${e.destination.en} | ${e.description?.en ?? ""} | operators ${hit.operators.join("+")}`,
  );
}
console.log(`${hits.length} rows`);
