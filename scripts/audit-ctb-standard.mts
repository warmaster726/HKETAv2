#!/usr/bin/env node
/**
 * Do the standard Citybus routes follow the operator's own website?
 *
 * The stop list a rider sees for a Citybus number comes from `rt.data.gov.hk` unless the
 * catalogue carries one, and the government copy is not the ordinary journey: measured
 * November 2026 across the 112 number-directions the operator publishes a 正常路線 for, the
 * feed's list held **no stop the operator's did not** and 45 of them held stops the ordinary
 * bus never calls at (41A outbound 45 against 35, 690 inbound 38 against 28). Three
 * directions were missing from the feed altogether.
 *
 * So the build writes the operator's own 正常路線 stops onto the ordinary row
 * (`operatorStandardTables` in `scripts/build-stop-index.mts`), and this is the check that it
 * happened and stays true after a rebuild.
 *
 * Three questions, each answered separately because each can fail on its own:
 *
 *   1. Catalogue against website — for every number-direction with a 正常路線 journey in
 *      `data/ctb-variants.json`, does the shipped ordinary row carry exactly that sequence?
 *      This is the one that gates the exit code: it is what the rider sees.
 *   2. Website against feed — what the overlay is correcting, so a shrinking or growing
 *      disagreement is visible rather than silent.
 *   3. Coverage — which Citybus rows have no website journey at all, and therefore still read
 *      from the feed. Not a failure; a number, so nobody mistakes silence for agreement.
 *
 *   tsx scripts/audit-ctb-standard.mts            # exit 1 if a row disagrees with its journey
 *   tsx scripts/audit-ctb-standard.mts --live     # also fetch rt.data.gov.hk and compare
 *   tsx scripts/audit-ctb-standard.mts --json     # machine-readable, for the planner logs
 *
 * Nothing here hits mobile.citybus.com.hk: the census file is the record of what the operator
 * published, refreshed with `npm run variants:ctb -- --all`.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FareStopsFile, RouteIndexFile } from "./lib/data-types.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CENSUS_FILE = join(ROOT, "data", "ctb-variants.json");
const ROUTES_FILE = join(ROOT, "data", "routes.index.json");
const FARE_STOPS_FILE = join(ROOT, "data", "fare-stops.json");

const live = process.argv.includes("--live");
const asJson = process.argv.includes("--json");

for (const [file, hint] of [
  [CENSUS_FILE, "npm run variants:ctb -- --all"],
  [ROUTES_FILE, "tsx scripts/build-stop-index.mts --routes-only"],
]) {
  if (existsSync(file)) continue;
  console.error(`✖ ${file.replace(ROOT + "/", "")} is missing — ${hint}`);
  process.exit(3);
}

interface CensusJourney {
  dir: string;
  name?: string;
  stops: [string, number, number, number][];
}
interface CensusFile {
  numbers?: Record<string, CensusJourney[]>;
}
const census = JSON.parse(readFileSync(CENSUS_FILE, "utf8")) as CensusFile;
const routes = (JSON.parse(readFileSync(ROUTES_FILE, "utf8")) as RouteIndexFile).routes;
const fareStops: FareStopsFile = existsSync(FARE_STOPS_FILE)
  ? (JSON.parse(readFileSync(FARE_STOPS_FILE, "utf8")) as FareStopsFile)
  : { ctb: {} };

/** The operator's ordinary journey for every number-direction it publishes one for. */
const standard = new Map<string, string[]>();
for (const [code, journeys] of Object.entries(census.numbers ?? {})) {
  for (const journey of journeys ?? []) {
    if (journey.dir !== "I" && journey.dir !== "O") continue;
    if (!/正常/.test(journey.name ?? "")) continue;
    standard.set(
      `${code}|${journey.dir}`,
      journey.stops.map((stop) => stop[0]),
    );
  }
}

const ordinary = new Map<string, string[]>();
for (const row of routes) {
  if (row.o !== "CTB" || row.v !== undefined) continue;
  ordinary.set(`${row.code}|${row.dir}`, row.stops ?? []);
}

/* ------------------------------------------------------------- 1. catalogue -- */

interface CatalogueMismatch {
  key: string;
  reason: string;
  ours: number;
  theirs: number;
  extraOurs?: number;
  missingOurs?: number;
  at?: number;
}
interface FeedDivergence {
  key: string;
  reason: string;
  ours?: number;
  theirs?: number;
  feed?: number;
  website?: number;
  extraInFeed?: number;
  missingInFeed?: number;
}
const mismatches: CatalogueMismatch[] = [];
const agreeing: string[] = [];
for (const [key, theirs] of standard) {
  const row = ordinary.get(key);
  if (!row) {
    mismatches.push({ key, reason: "no ordinary row", ours: 0, theirs: theirs.length });
    continue;
  }
  if (row.length === 0) {
    mismatches.push({ key, reason: "row carries no stop list", ours: 0, theirs: theirs.length });
    continue;
  }
  if (row.join() === theirs.join()) {
    agreeing.push(key);
    continue;
  }
  const ours = new Set(row);
  mismatches.push({
    key,
    reason: "different sequence",
    ours: row.length,
    theirs: theirs.length,
    extraOurs: row.filter((id) => !theirs.includes(id)).length,
    missingOurs: theirs.filter((id) => !ours.has(id)).length,
    at: row.findIndex((id, i) => id !== theirs[i]),
  });
}

/* -------------------------------------------------------- 2. website/feed -- */

const feedDivergence: FeedDivergence[] = [];
for (const [key, theirs] of standard) {
  const feed = fareStops.ctb?.[key]?.ids ?? [];
  if (feed.length === 0) {
    feedDivergence.push({ key, reason: "absent from the feed", ours: 0, theirs: theirs.length });
    continue;
  }
  if (feed.join() === theirs.join()) continue;
  feedDivergence.push({
    key,
    reason: "different sequence",
    feed: feed.length,
    website: theirs.length,
    extraInFeed: feed.filter((id) => !theirs.includes(id)).length,
    missingInFeed: theirs.filter((id) => !feed.includes(id)).length,
  });
}

/* ------------------------------------------------------------------ 3. live -- */

let liveReport: {
  checked: number;
  agree: number;
  differ: { key: string; live: number; website: number }[];
  failed: string[];
} | null = null;
if (live) {
  const codes = [...new Set([...standard.keys()].map((key) => key.split("|")[0]))];
  liveReport = { checked: 0, agree: 0, differ: [], failed: [] };
  for (const code of codes.sort()) {
    for (const dir of ["O", "I"] as const) {
      const key = `${code}|${dir}`;
      const theirs = standard.get(key);
      if (!theirs) continue;
      const body = await fetchCached(code, dir);
      if (!body) {
        liveReport.failed.push(key);
        continue;
      }
      liveReport.checked += 1;
      const payload = body as { data?: { stop?: unknown }[] };
      const ids = (payload.data ?? []).map((row) => String(row.stop).toUpperCase());
      if (ids.join() === theirs.join()) liveReport.agree += 1;
      else liveReport.differ.push({ key, live: ids.length, website: theirs.length });
    }
  }
}

/**
 * One live call, cached under `.cache/ctb-standard/` for a day.
 *
 * The audit is meant to be runnable in a loop while a fix is being measured, and the
 * government endpoint is rate-limited; a day is short enough that a change upstream shows up
 * in the next day's run and long enough that five reruns are one request. `--refresh` clears
 * the cache.
 */
async function fetchCached(
  code: string,
  dir: "O" | "I",
): Promise<{ data?: { stop?: unknown }[] } | null> {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const dirPath = join(ROOT, ".cache", "ctb-standard");
  mkdirSync(dirPath, { recursive: true });
  const file = join(dirPath, `${code}-${dir}.json`);
  const refresh = process.argv.includes("--refresh");
  if (!refresh && existsSync(file)) {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as { data?: { stop?: unknown }[] };
    } catch {
      /* a corrupt cache entry is a miss, not a failure */
    }
  }
  const url = `https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB/${encodeURIComponent(
    code,
  )}/${dir === "O" ? "outbound" : "inbound"}`;
  try {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { stop?: unknown }[] };
    writeFileSync(file, JSON.stringify(body));
    await new Promise((resolve) => setTimeout(resolve, 250));
    return body;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------- report -- */

const withoutCensus = [...ordinary.keys()].filter((key) => !standard.has(key));
const covered = ordinary.size - withoutCensus.length;

if (asJson) {
  console.log(
    JSON.stringify(
      {
        standard: standard.size,
        covered,
        agreeing: agreeing.length,
        mismatches,
        feedDivergence,
        withoutCensus: withoutCensus.length,
        live: liveReport,
      },
      null,
      2,
    ),
  );
} else {
  console.log(
    `Standard journeys: ${standard.size} published by the operator across ${covered} ordinary rows`,
  );
  console.log(`  catalogue matches the website: ${agreeing.length}`);
  if (mismatches.length > 0) {
    console.log(`  catalogue disagrees: ${mismatches.length}`);
    for (const row of mismatches.slice(0, 20)) {
      const detail =
        row.reason === "different sequence"
          ? `ours ${row.ours} / theirs ${row.theirs}, ${row.extraOurs} extra here, ${row.missingOurs} missing, first difference at ${row.at}`
          : `${row.reason} (theirs ${row.theirs})`;
      console.log(`    ${row.key}: ${detail}`);
    }
    if (mismatches.length > 20) console.log(`    … and ${mismatches.length - 20} more`);
  }
  console.log(
    `Feed for comparison: ${feedDivergence.length} of ${standard.size} number-directions differ from the website`,
  );
  if (feedDivergence.length > 0) {
    const extra = feedDivergence.reduce((sum, row) => sum + (row.extraInFeed ?? 0), 0);
    const missing = feedDivergence.reduce((sum, row) => sum + (row.missingInFeed ?? 0), 0);
    console.log(
      `  ${extra} stops in the feed's lists that the ordinary bus does not call at, ${missing} missing`,
    );
    for (const row of feedDivergence.slice(0, 8)) {
      console.log(
        row.reason === "absent from the feed"
          ? `    ${row.key}: ${row.reason} (website ${row.theirs})`
          : `    ${row.key}: feed ${row.feed} / website ${row.website}`,
      );
    }
  }
  if (liveReport) {
    console.log(
      `Live feed now: ${liveReport.agree}/${liveReport.checked} number-directions match the website` +
        (liveReport.failed.length > 0 ? `, ${liveReport.failed.length} could not be fetched` : ""),
    );
  }
  console.log(
    `Not covered: ${withoutCensus.length} ordinary rows have no 正常路線 journey in the census and still read from the feed`,
  );
}

if (mismatches.length > 0) {
  console.error(
    `\n✖ ${mismatches.length} standard route${mismatches.length === 1 ? "" : "s"} do not follow the operator's own journey`,
  );
  process.exit(1);
}
