#!/usr/bin/env node
/**
 * Benchmark the search paths against the real stop directory.
 *
 *   node_modules/.bin/tsx scripts/bench-search.mts
 *
 * The stop directory is what makes typing feel slow or fast: every keystroke runs over
 * 14k stops, so anything done per stop (normalising three name fields, computing initials,
 * measuring distances) is paid 14,000 times. This prints the per-keystroke cost so a
 * regression is visible before anyone has to feel it on a phone.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { searchStops, searchRoutes, warmSearchIndex } from "../packages/core/src/index.js";
import type { RouteEntry, StopInfo } from "../packages/core/src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const stopsRaw = JSON.parse(readFileSync(join(ROOT, "data", "stops.index.json"), "utf8"));
const routesRaw = JSON.parse(readFileSync(join(ROOT, "data", "routes.index.json"), "utf8"));

const stops: StopInfo[] = stopsRaw.stops.map((s: any) => ({
  operator: s.o,
  stopId: s.id,
  name: { en: s.n[0], tc: s.n[1], sc: s.n[2] || null },
  lat: s.lat,
  lng: s.lng,
}));

const routes: RouteEntry[] = routesRaw.routes.map((r: any) => ({
  operator: r.o,
  code: r.code,
  direction: r.dir,
  origin: { en: r.orig[0], tc: r.orig[1], sc: r.orig[2] || null },
  destination: { en: r.dest[0], tc: r.dest[1], sc: r.dest[2] || null },
  serviceType: r.st,
  routeSeq: r.rseq,
}));

const ORIGIN = { lat: 22.2855, lng: 114.2111 }; // Sunway Gardens, King's Road
// What a rider actually types, one keystroke at a time.
const TYPED = [
  "t",
  "ts",
  "tsi",
  "tsim",
  "tsim ",
  "tsim s",
  "tsim sh",
  "tsim sha",
  "tsim shau",
  "central",
  "hkust",
  "mong kok",
];

function time(fn: () => void, runs = 5): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

// The app prepares the index once, after the directory has loaded and painted, so the
// numbers below are what a keystroke costs in steady state. The preparation itself is
// reported separately because it is the one cost a rider can still feel: it happens once,
// before the first letter.
const warmStart = performance.now();
warmSearchIndex(stops, routes);
const warmMs = performance.now() - warmStart;

console.log(`${stops.length} stops, ${routes.length} routes, ${TYPED.length} keystrokes`);
console.log(`index preparation (once, after load): ${warmMs.toFixed(1)}ms\n`);
console.log("query            stops    routes   total");
let worstStops = 0;
let worstRoutes = 0;
let worstTotal = 0;
for (const query of TYPED) {
  const stopMs = time(() => searchStops(stops, query, ORIGIN, 12));
  const routeMs = time(() => searchRoutes(routes, query, 12));
  const total = stopMs + routeMs;
  worstStops = Math.max(worstStops, stopMs);
  worstRoutes = Math.max(worstRoutes, routeMs);
  worstTotal = Math.max(worstTotal, total);
  console.log(
    `${query.padEnd(16)} ${stopMs.toFixed(1).padStart(6)}ms ${routeMs.toFixed(1).padStart(6)}ms ${total.toFixed(1).padStart(6)}ms`,
  );
}
console.log(
  `\nworst case: ${worstStops.toFixed(1)}ms stops + ${worstRoutes.toFixed(1)}ms routes = ${worstTotal.toFixed(1)}ms per keystroke`,
);
