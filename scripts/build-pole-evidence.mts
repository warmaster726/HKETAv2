import { readFileSync, writeFileSync } from "node:fs";
import {
  buildPoleEvidence,
  type PoleJourney,
  type StopInfo,
  type Operator,
} from "../packages/core/src/index.js";
const path = new URL("../data/stops.index.json", import.meta.url);
const raw = JSON.parse(readFileSync(path, "utf8"));
const fares = JSON.parse(readFileSync(new URL("../data/fare-stops.json", import.meta.url), "utf8"));
const variants = JSON.parse(
  readFileSync(new URL("../data/ctb-variants.json", import.meta.url), "utf8"),
);
const catalogue = JSON.parse(
  readFileSync(new URL("../data/routes.index.json", import.meta.url), "utf8"),
).routes as any[];
const names = (tuple: string[] | undefined) =>
  tuple ? { en: tuple[0] ?? "", tc: tuple[1] ?? "", sc: tuple[2] ?? null } : undefined;
const published = new Map(
  catalogue.map((row) => [`${row.o}|${row.code}|${row.dir}|${row.st ?? 1}`, row]),
);
const stops: StopInfo[] = raw.stops.map((s: any) => ({
  operator: s.o,
  stopId: s.id,
  name: { en: s.n[0], tc: s.n[1], sc: s.n[2] },
  lat: s.lat,
  lng: s.lng,
  pole: s.p,
}));
const journeys: PoleJourney[] = [];
for (const operator of ["KMB", "CTB"] as Operator[]) {
  for (const [key, value] of Object.entries(fares[operator.toLowerCase()] ?? {})) {
    const [code, direction, serviceType = "1"] = key.split("|");
    const ids = (value as { ids: string[] }).ids;
    if (code && (direction === "O" || direction === "I") && ids?.length)
      journeys.push({
        operator,
        code,
        direction,
        stops: ids,
        destination: names(published.get(`${operator}|${code}|${direction}|${serviceType}`)?.dest),
      });
  }
}
for (const [code, rows] of Object.entries(variants.numbers))
  for (const row of rows as any[]) {
    const ids = row.stops.map((s: any) => s[0]);
    const publishedRow = catalogue.find(
      (r) =>
        r.o === "CTB" &&
        r.code === code &&
        r.dir === row.dir &&
        r.stops?.length === ids.length &&
        r.stops.every((id: string, i: number) => id === ids[i]),
    );
    if (row.dir === "O" || row.dir === "I")
      journeys.push({
        operator: "CTB",
        code,
        direction: row.dir,
        stops: ids,
        destination: names(publishedRow?.dest),
      });
  }
for (const row of raw.nlbJourneys ?? [])
  journeys.push({
    operator: "NLB",
    code: row.code,
    direction: row.dir,
    stops: row.stops,
    destination: names(row.dest),
  });
const evidence = buildPoleEvidence(stops, journeys);
for (const stop of raw.stops) {
  const pole = evidence.get(`${stop.o}:${stop.id}`);
  if (pole) stop.p = pole;
  else delete stop.p;
}
writeFileSync(path, JSON.stringify(raw));
console.log(
  `Pole evidence: ${evidence.size} stops, ${[...evidence.values()].filter((p) => p.heading !== undefined).length} unambiguous headings; no physical shared-pole IDs invented`,
);
