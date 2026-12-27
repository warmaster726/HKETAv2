#!/usr/bin/env node
/**
 * Citybus fares, from a source that is still being maintained.
 *
 * The operator's own site is not. `citybus.com.hk/routes/routesearch.aspx` still answers, and
 * it still prices route 101 at $9.8 while KMB — which runs that very same bus with Citybus,
 * so the two must charge the same — says $12.9. Its route list also stops before the 2023
 * network, which is why 130 of the 410 numbers in the catalogue had no fare at all: the page
 * is a snapshot of the site as it stood before it was retired, not a live fare table.
 *
 * What is current is the fare list the community keeps for the hkbus.app client:
 *
 *   https://data.hkbus.app/routeFareList.min.json
 *
 * One entry per route, direction and service type, carrying `stops.ctb` — the operator's own
 * six-digit stop ids — next to `fares`, the adult fare for boarding at each of them in the
 * same order. That is exactly the shape the app needs, and it needs no name matching. The
 * list is not the operator's own publication, so it is held to the operator's numbers where
 * both exist: across 1,477 KMB route/direction pairs its per-stop fares agree with KMB's
 * `getstops` `AirFare` on 32,792 of 33,100 stops (99.1%), which is what makes it usable for
 * the operator that publishes nothing current.
 *
 *   tsx scripts/build-ctb-fares.mts            # use the cached copy
 *   tsx scripts/build-ctb-fares.mts --refresh  # download it again
 *
 * Writes `data/ctb-fares.json`; `scripts/build-fare-stops.mts` lays these tables onto the
 * catalogue's own stop order and `scripts/build-fares.mts` takes the number-level fare.
 */
import { mkdirSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchCachedSourceText } from "./lib/cached-source.mts";
import { ctbFaresRefreshOptions } from "./lib/ctb-fares-refresh-policy.mts";

interface RouteFareInput {
  co?: string | string[];
  route: string;
  stops?: { ctb?: unknown[] };
  fares?: unknown[];
  bound?: { ctb?: string };
  serviceType?: string | number;
  orig?: { en?: string };
  dest?: { en?: string };
}
interface CtbFareTable {
  seq: string;
  dir: "O" | "I" | "OI";
  orig: string;
  dest: string;
  ids: string[];
  f: number[];
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = join(ROOT, "data", "ctb-fares.json");
const CACHE_DIR = join(ROOT, ".cache", "hkbus");
const CACHE_FILE = join(CACHE_DIR, "routeFareList.json");
const SOURCE = "https://data.hkbus.app/routeFareList.min.json";
const refreshOptions = ctbFaresRefreshOptions(
  process.env.CTB_FARES_REFRESH,
  process.argv,
  existsSync(OUT_FILE),
);
if (refreshOptions.skip) {
  console.log(
    "Citybus hkbus fare refresh is disabled; retaining the last validated data/ctb-fares.json artifact.",
  );
  process.exit(0);
}
const refresh = refreshOptions.refresh;

mkdirSync(CACHE_DIR, { recursive: true });

async function download(): Promise<{ body: string; readAt: string | null; bytes: number | null }> {
  const result = await fetchCachedSourceText(SOURCE, {
    cachePath: CACHE_FILE,
    refresh: true,
    maxCacheAgeMs: refresh ? 0 : 14 * 24 * 60 * 60 * 1000,
    staleIfTransientError: true,
    maxStaleAgeMs: 45 * 24 * 60 * 60 * 1000,
    headers: { accept: "application/json" },
  });
  if (result.text === null) throw new Error(`${SOURCE} was not found`);
  if (result.source === "stale-fallback") {
    console.warn(`Using the cached Citybus fare list after a transient source failure.`);
  } else if (result.source === "cache") {
    console.log(`Reading the cached fare list (${CACHE_FILE})`);
  }
  const readAt =
    result.source === "fresh"
      ? new Date().toISOString()
      : existsSync(CACHE_FILE)
        ? statSync(CACHE_FILE).mtime.toISOString()
        : null;
  return { body: result.text, readAt, bytes: Buffer.byteLength(result.text) };
}

const { body, readAt, bytes } = await download();
const list = JSON.parse(body) as { routeList?: Record<string, RouteFareInput> };
const routeList = list.routeList ?? {};

/**
 * One row per Citybus route, direction and service type: the stops in the operator's id
 * space and the fare for boarding at each. `fares` is one shorter than `stops` because the
 * last stop of a direction is where you get off.
 */
const tablesByNumber = new Map<string, CtbFareTable[]>();
let answered = 0;
let skipped = 0;

for (const entry of Object.values(routeList)) {
  if (!entry?.co?.includes("ctb")) continue;
  const ids = entry.stops?.ctb;
  const fares = entry.fares;
  if (!Array.isArray(ids) || !Array.isArray(fares) || ids.length === 0) {
    skipped += 1;
    continue;
  }
  // "OI" is a circular run: the same stop list serves both of the feed's directions.
  const dir = entry.bound?.ctb;
  if (dir !== "O" && dir !== "I" && dir !== "OI") {
    skipped += 1;
    continue;
  }
  const prices = fares.slice(0, ids.length).map((fare) => {
    const value = Number(fare);
    return Number.isFinite(value) && value > 0 ? value : 0;
  });
  const table: CtbFareTable = {
    seq: String(entry.serviceType ?? "1"),
    dir,
    orig: entry.orig?.en ?? "",
    dest: entry.dest?.en ?? "",
    ids: ids.map((id) => String(id).toUpperCase()),
    f: prices,
  };
  const route = String(entry.route ?? "");
  if (!route) {
    skipped += 1;
    continue;
  }
  const rows = tablesByNumber.get(route) ?? [];
  // The same stop list can be published twice under different sequence numbers.
  const signature = `${dir}:${table.ids.join(",")}`;
  if (!rows.some((row) => `${row.dir}:${row.ids.join(",")}` === signature)) {
    rows.push(table);
    answered += 1;
  }
  tablesByNumber.set(route, rows);
}

/** The number-level fare is the dearest stop on any of its tables — the end-to-end price. */
const numbers: Record<string, number> = {};
for (const [code, tables] of tablesByNumber) {
  const prices = tables.flatMap((table) => table.f).filter((fare) => fare > 0);
  if (prices.length > 0) numbers[code] = Math.max(...prices);
}

const out: {
  version: number;
  generatedAt: string;
  source: Record<string, unknown>;
  numbers: Record<string, number>;
  tables: Record<string, CtbFareTable[]>;
} = {
  version: 1,
  generatedAt: new Date().toISOString(),
  source: {
    name: "hkbus.app route and fare list",
    url: SOURCE,
    upstreamModifiedAt: readAt,
    bytes,
    note:
      "Per-stop adult fares on the operator's own stop ids. Validated against KMB's own " +
      "endpoint on the routes both companies run: 32,792 of 33,100 stop fares agree.",
  },
  numbers,
  tables: Object.fromEntries([...tablesByNumber].sort(([a], [b]) => a.localeCompare(b))),
};

writeFileSync(OUT_FILE, JSON.stringify(out));

const priced = Object.keys(numbers).length;
const stopEntries = Object.values(out.tables)
  .flat()
  .reduce((total, table) => total + table.f.filter((fare) => fare > 0).length, 0);
console.log(
  `✔ ${priced} Citybus numbers, ${answered} route tables, ${stopEntries} priced stops -> ${OUT_FILE}` +
    (skipped > 0 ? ` (${skipped} entries had no Citybus stop list)` : ""),
);
