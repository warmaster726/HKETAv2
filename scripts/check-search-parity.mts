#!/usr/bin/env node
/**
 * Prove the fast search returns the same rows as the slow one.
 *
 *   node_modules/.bin/tsx scripts/check-search-parity.mts
 *
 * `searchStops` skips work it can prove is not needed (letter masks, lazy distances,
 * folding only as many candidates as reach the list). Every one of those is an optimisation
 * that could quietly change *which* stops are listed, and a rider would notice a missing
 * stop long before anyone noticed a benchmark. So the current implementation is run against
 * a deliberately naive reference — every stop scored, all sixty candidates folded — over
 * real names from the directory, and the rows must match exactly.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  clusterNearbyStops,
  haversineMeters,
  searchRoutes,
  searchStops,
  scoreStopName,
} from "../packages/core/src/index.js";
import type { RouteEntry, StopCluster, StopInfo } from "../packages/core/src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const stopsRaw = JSON.parse(readFileSync(join(ROOT, "data", "stops.index.json"), "utf8"));

const routesRaw = JSON.parse(readFileSync(join(ROOT, "data", "routes.index.json"), "utf8"));

const routes: RouteEntry[] = routesRaw.routes.map((r: any) => ({
  operator: r.o,
  code: r.code,
  direction: r.dir,
  origin: { en: r.orig[0], tc: r.orig[1], sc: r.orig[2] || null },
  destination: { en: r.dest[0], tc: r.dest[1], sc: r.dest[2] || null },
  serviceType: r.st,
  routeSeq: r.rseq,
}));

const stops: StopInfo[] = stopsRaw.stops.map((s: any) => ({
  operator: s.o,
  stopId: s.id,
  name: { en: s.n[0], tc: s.n[1], sc: s.n[2] || null },
  lat: s.lat,
  lng: s.lng,
}));

const ORIGIN = { lat: 22.2855, lng: 114.2111 }; // Sunway Gardens, King's Road

/** The straightforward implementation: no masks, no lazy work, sixty candidates folded. */
function referenceSearch(rawQuery: string, limit = 12): string[] {
  const scored: Array<{ stop: StopInfo; score: number; distanceM: number }> = [];
  for (const stop of stops) {
    const names = [stop.name.en ?? "", stop.name.tc ?? "", stop.name.sc ?? ""];
    const score = Math.min(...names.map((name) => scoreStopName(name, rawQuery)));
    if (score === Number.POSITIVE_INFINITY) continue;
    scored.push({ stop, score, distanceM: haversineMeters(ORIGIN, stop) });
  }
  scored.sort((a, b) => (a.score !== b.score ? a.score - b.score : a.distanceM - b.distanceM));

  const built: StopCluster[] = [];
  for (const candidate of scored.slice(0, 60)) {
    const [cluster] = clusterNearbyStops(stops, candidate.stop, { maxMeters: 200, maxClusters: 1 });
    built.push(
      cluster ?? {
        id: `${candidate.stop.operator}:${candidate.stop.stopId}`,
        name: candidate.stop.name,
        lat: candidate.stop.lat,
        lng: candidate.stop.lng,
        distanceM: candidate.distanceM,
        members: [{ ...candidate.stop, distanceM: candidate.distanceM }],
        poles: [{ ...candidate.stop, distanceM: candidate.distanceM }],
        operators: [candidate.stop.operator],
      },
    );
  }

  const shown: Array<Set<string>> = [];
  const rows: string[] = [];
  for (const cluster of built) {
    const keys = new Set(cluster.poles.map((pole) => `${pole.operator}:${pole.stopId}`));
    const anchor = cluster.members[0];
    const anchorKey = anchor ? `${anchor.operator}:${anchor.stopId}` : "";
    const duplicate = anchorKey.length > 0 && shown.some((entry) => entry.has(anchorKey));
    shown.push(keys);
    if (duplicate) continue;
    rows.push(anchorKey);
    if (rows.length >= limit) break;
  }
  return rows;
}

const QUERIES = [
  "t",
  "ts",
  "tsi",
  "tsim",
  "tsim s",
  "tsim sha tsui",
  "central",
  "central ferry",
  "hkust",
  "mong kok",
  "kowloon",
  "sha tin",
  "tuen mun",
  "airport",
  "ferry",
  "wan chai",
  "causeway bay",
  "north point",
  "kwun tong",
  "yuen long",
  "tai po",
  "stanley",
  "aberdeen",
  "kennedy town",
  "sai kung",
  "tsing yi",
  "university",
  "hospital",
  "station",
  "road",
  "a",
  "e",
  "m",
  "p",
  "s",
  "w",
  "中環",
  "尖沙咀",
  "旺角",
  "沙田",
  "荃灣",
];

/** The route sort as it read before: normalise both codes in every comparison. */
function referenceRoutes(rawQuery: string, limit = 12): string[] {
  const code = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const query = code(rawQuery);
  const nameQuery = rawQuery.toLowerCase().trim();
  const hits: Array<{ entry: RouteEntry; score: number }> = [];
  for (const entry of routes) {
    const entryCode = code(entry.code);
    let score = Number.POSITIVE_INFINITY;
    if (query) {
      if (entryCode === query) score = 0;
      else if (entryCode.startsWith(query)) score = 1;
      else if (entryCode.includes(query)) score = 2;
    }
    if (score === Number.POSITIVE_INFINITY && nameQuery) {
      const dest = scoreStopName(entry.destination.en || entry.destination.tc || "", nameQuery);
      const orig = scoreStopName(entry.origin.en || entry.origin.tc || "", nameQuery);
      const best = Math.min(dest, orig);
      if (best !== Number.POSITIVE_INFINITY) score = 3 + best * 0.1;
    }
    if (score !== Number.POSITIVE_INFINITY) hits.push({ entry, score });
  }
  hits.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const byCode = code(a.entry.code).localeCompare(code(b.entry.code), "en", { numeric: true });
    if (byCode !== 0) return byCode;
    if (a.entry.operator !== b.entry.operator)
      return a.entry.operator.localeCompare(b.entry.operator);
    if (a.entry.direction !== b.entry.direction)
      return a.entry.direction.localeCompare(b.entry.direction);
    return (a.entry.serviceType ?? 1) - (b.entry.serviceType ?? 1);
  });
  return hits
    .slice(0, limit)
    .map(
      (hit) =>
        `${hit.entry.operator}:${hit.entry.code}:${hit.entry.direction}:${hit.entry.serviceType ?? 1}`,
    );
}

let mismatches = 0;
for (const query of QUERIES) {
  const fast = searchStops(stops, query, ORIGIN, 12).map((hit) => {
    const anchor = hit.cluster.members[0];
    return anchor ? `${anchor.operator}:${anchor.stopId}` : "";
  });
  const slow = referenceSearch(query, 12);
  const same = fast.length === slow.length && fast.every((key, i) => key === slow[i]);
  if (!same) {
    mismatches += 1;
    console.log(`MISMATCH ${JSON.stringify(query)}`);
    console.log(`  fast (${fast.length}): ${fast.join(", ")}`);
    console.log(`  ref  (${slow.length}): ${slow.join(", ")}`);
  }
}

console.log(
  mismatches === 0
    ? `stop parity ok: ${QUERIES.length}/${QUERIES.length} queries return the identical rows`
    : `stop parity BROKEN: ${mismatches} of ${QUERIES.length} queries differ`,
);

/* ---------------------------------------------------------------- route search -- */

const ROUTE_QUERIES = [
  "1",
  "2",
  "5",
  "5c",
  "10",
  "102",
  "102p",
  "6x",
  "n",
  "n2",
  "a",
  "e",
  "9",
  "968",
  "88",
  "8x",
  "central",
  "tsim sha tsui",
  "mong kok",
  "airport",
  "sha tin",
  "a11",
  "b3",
  "k51",
];

let routeMismatches = 0;
for (const query of ROUTE_QUERIES) {
  const fast = searchRoutes(routes, query, 12).map(
    (hit) =>
      `${hit.entry.operator}:${hit.entry.code}:${hit.entry.direction}:${hit.entry.serviceType ?? 1}`,
  );
  const slow = referenceRoutes(query, 12);
  if (fast.length !== slow.length || fast.some((key, i) => key !== slow[i])) {
    routeMismatches += 1;
    console.log(`ROUTE MISMATCH ${JSON.stringify(query)}`);
    console.log(`  fast: ${fast.join(", ")}`);
    console.log(`  ref : ${slow.join(", ")}`);
  }
}

console.log(
  routeMismatches === 0
    ? `route parity ok: ${ROUTE_QUERIES.length}/${ROUTE_QUERIES.length} queries return the identical rows`
    : `route parity BROKEN: ${routeMismatches} of ${ROUTE_QUERIES.length} queries differ`,
);

process.exitCode = mismatches + routeMismatches === 0 ? 0 : 1;
