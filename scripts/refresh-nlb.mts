import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { buildNlbIndex } from "./lib/nlb-index.mts";
import { fetchRawSourceJson } from "./lib/raw-source.mts";
const fetchJson = async (url) => {
  const payload = await fetchRawSourceJson(url);
  if (payload === null) throw new Error(`Source not found: ${url}`);
  return payload;
};
const nlb = await buildNlbIndex(fetchJson);
const path = new URL("../data/", import.meta.url);
const stops = JSON.parse(await readFile(new URL("stops.index.json", path), "utf8"));
const routes = JSON.parse(await readFile(new URL("routes.index.json", path), "utf8"));
const refreshedAt = new Date().toISOString();
stops.generatedAt = refreshedAt;
routes.generatedAt = refreshedAt;
stops.stops = [...stops.stops.filter((s) => s.o !== "NLB"), ...nlb.stops];
stops.nlbJourneys = nlb.journeys;
stops.nlbStopRoutes = nlb.nlbStopRoutes;
stops.counts.NLB = nlb.stops.length;
routes.routes = [...routes.routes.filter((r) => r.o !== "NLB"), ...nlb.routeRows];
routes.stopFares = {
  ...Object.fromEntries(Object.entries(routes.stopFares).filter(([k]) => !k.startsWith("NLB:"))),
  ...nlb.nlbStopFares,
};
for (const [file, obj] of [
  ["stops.index.json", stops],
  ["routes.index.json", routes],
])
  await writeFile(new URL(file, path), JSON.stringify(obj));
console.log(
  `NLB: ${nlb.journeys.length} journeys, ${nlb.stops.length} stops; other operators preserved`,
);

execFileSync(
  process.execPath,
  ["--import", "tsx", fileURLToPath(new URL("./build-pole-evidence.mts", import.meta.url))],
  { stdio: "inherit" },
);
