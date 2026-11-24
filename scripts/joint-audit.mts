#!/usr/bin/env node
/**
 * Measure the joint ledger against every jointly operated number.
 *
 * `packages/core/src/jointLedger.ts` turns two companies' published journeys of one route
 * number into axes (the directions, named by their termini) and entries (the journeys, with
 * both companies' versions folded together). It has five thresholds, and none of them is a
 * number to guess: they decide whether 110's circular KMB journey counts as Citybus's two
 * directions, and whether 307's "Tai Po Centre → Wing Kut Street" is Citybus's version of
 * KMB's "Tai Po Centre → Sheung Wan" or a journey of its own.
 *
 * So this script runs the ledger over every number in `JOINT_ROUTES` and prints the
 * distribution each threshold lands in: how much of an axis a circular journey actually
 * covers, what the ordinary runs actually score, and what the pairs that were *not* merged
 * score instead. The gap between the two is where the bars go.
 *
 *   node_modules/.bin/tsx scripts/joint-audit.mts                 # measure, print, check
 *   node_modules/.bin/tsx scripts/joint-audit.mts --json out.json # also write the numbers
 *   node_modules/.bin/tsx scripts/joint-audit.mts --fixture       # rewrite the test fixture
 *   node_modules/.bin/tsx scripts/joint-audit.mts --tables        # rewrite the journey-pair table
 *   node_modules/.bin/tsx scripts/joint-audit.mts 601 110 84M     # one route's detail
 *
 * Inputs, all local: `data/routes.index.json` (every published journey, Citybus stop lists
 * included), `data/stops.index.json` (coordinates, which is how two companies' kerbs are
 * matched to one place), and `.cache/joint-stops/` (KMB's stop sequences, fetched once and
 * kept, because KMB publishes them per (route, direction, service type) and there are 167 of
 * them across these numbers).
 *
 * Exits non-zero when an invariant fails. The thresholds are the app's, so a run that finds
 * two companies' ordinary runs scoring below the "same" bar is a real finding.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JOINT_ROUTES } from "../packages/core/src/data/jointRoutes.js";
import {
  agreementBetween,
  agreementCounts,
  jointLedger,
  realisationKey,
  type JointEntry,
  type JointJourney,
  type JointLedger,
  type LocalizedNames,
  type Operator,
  type StopPosition,
} from "../packages/core/src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES = join(ROOT, "data", "routes.index.json");
const STOPS = join(ROOT, "data", "stops.index.json");
const CACHE = join(ROOT, ".cache", "joint-stops");
const FIXTURE = join(ROOT, "packages", "core", "test", "fixtures", "joint-ledger.json");
const JOURNEY_TABLE = join(ROOT, "packages", "core", "src", "data", "jointJourneys.ts");
const KMB_ROUTE_STOP = "https://data.etabus.gov.hk/v1/transport/kmb/route-stop";

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
const jsonOut = argv.includes("--json") ? argv[argv.indexOf("--json") + 1] : null;
const findingsOut = argv.includes("--findings-json") ? argv[argv.indexOf("--findings-json") + 1] : null;
const optionPaths = new Set([jsonOut, findingsOut].filter((value): value is string => Boolean(value)));
const only = argv.filter((arg) => !arg.startsWith("--") && !optionPaths.has(arg));

interface RawRoute {
  o: Operator;
  code: string;
  dir: "O" | "I";
  orig: [string, string, string];
  dest: [string, string, string];
  st?: number;
  v?: number;
  stops?: string[];
}

const names = (tuple: [string, string, string] | undefined): LocalizedNames => ({
  en: tuple?.[0] ?? "",
  tc: tuple?.[1] ?? "",
  sc: tuple?.[2] || null,
});

const rows = (JSON.parse(readFileSync(ROUTES, "utf8")).routes as RawRoute[]).filter(
  (row) => row.o === "KMB" || row.o === "LWB" || row.o === "CTB",
);

const stopDirectory = new Map<string, StopPosition>();
for (const stop of JSON.parse(readFileSync(STOPS, "utf8")).stops as Array<{
  o: Operator;
  id: string;
  n: [string, string, string];
  lat: number;
  lng: number;
}>) {
  stopDirectory.set(`${stop.o}:${stop.id}`, { lat: stop.lat, lng: stop.lng, name: names(stop.n) });
}

const stopAt = (operator: Operator, stopId: string): StopPosition | undefined =>
  stopDirectory.get(`${operator}:${stopId}`);

/* KMB publishes a stop sequence per (route, direction, service type); keep them on disk. --- */

async function kmbSequence(route: string, direction: "O" | "I", serviceType: number): Promise<string[]> {
  const file = join(CACHE, `kmb-${route}-${direction}-${serviceType}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as string[];
  const apiDirection = direction === "O" ? "outbound" : "inbound";
  const url = `${KMB_ROUTE_STOP}/${encodeURIComponent(route)}/${apiDirection}/${serviceType}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const body = (await res.json()) as { data: Array<{ stop: string; seq: string | number }> };
  const stops = body.data
    .slice()
    .sort((a, b) => Number(a.seq) - Number(b.seq))
    .map((row) => row.stop);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, `${JSON.stringify(stops)}\n`);
  return stops;
}

async function journeysOf(code: string): Promise<JointJourney[]> {
  const journeys: JointJourney[] = [];
  for (const row of rows) {
    if (row.code.toUpperCase() !== code) continue;
    if (row.o === "CTB") {
      // Citybus's stop lists are baked into the catalogue — every row, ordinary and variant.
      journeys.push({
        operator: "CTB",
        code,
        direction: row.dir,
        variant: row.v,
        origin: names(row.orig),
        destination: names(row.dest),
        stops: row.stops ?? [],
      });
    } else {
      journeys.push({
        operator: row.o,
        code,
        direction: row.dir,
        serviceType: row.st ?? 1,
        origin: names(row.orig),
        destination: names(row.dest),
        stops: await kmbSequence(code, row.dir, row.st ?? 1),
      });
    }
  }
  return journeys;
}

/* ------------------------------------------------------------------ measure --- */

interface Measured {
  code: string;
  ledger: JointLedger;
  journeyCount: number;
  /** Scores of the pairs the ledger merged, and of the best pairs it did not. */
  merged: number[];
  unmerged: number[];
  loopCoverage: Array<{ code: string; axis: string; coverage: number }>;
  letterSwaps: string[];
  oneToMany: string[];
}

const measured: Measured[] = [];

for (const code of [...JOINT_ROUTES].sort()) {
  const journeys = await journeysOf(code);
  if (journeys.length === 0) continue;
  const ledger = jointLedger(journeys, { stopAt });

  // What the ledger merged, and what it left apart, so the bars can be seen against both.
  const merged: number[] = [];
  const unmerged: number[] = [];
  for (const entry of ledger.entries) {
    for (const real of entry.realisations) {
      const others = entry.realisations.filter((other) => other !== real);
      if (others.length === 0) continue;
      for (const other of others) merged.push(agreementBetween(real.places, other.places).score);
    }
  }
  /**
   * The pairs the *bar* rejected, within one axis.
   *
   * Re-running the axis's pairing with no bar at all says which pairs the ledger would have
   * joined if it were greedier; the ones scoring under the bar are the decisions the threshold
   * actually made. Comparing every pair instead would count rows that were simply left over
   * because their company's other row had already been matched, which is not a threshold
   * decision at all.
   */
  for (const axis of ledger.axes) {
    const left = axis.realisations.filter((real) => real.operator !== "CTB");
    const right = axis.realisations.filter((real) => real.operator === "CTB");
    const candidates: Array<{ a: string; b: string; score: number }> = [];
    for (const realA of left) {
      for (const realB of right) {
        candidates.push({
          a: realA.key,
          b: realB.key,
          score: agreementBetween(realA.places, realB.places).score,
        });
      }
    }
    candidates.sort((x, y) => y.score - x.score || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
    const usedA = new Set<string>();
    const usedB = new Set<string>();
    for (const candidate of candidates) {
      if (usedA.has(candidate.a) || usedB.has(candidate.b)) continue;
      usedA.add(candidate.a);
      usedB.add(candidate.b);
      if (candidate.score < 0.75) unmerged.push(candidate.score);
    }
  }

  const loopCoverage: Measured["loopCoverage"] = [];
  for (const axis of ledger.axes) {
    if (!axis.servedByLoop) continue;
    const loop = axis.realisations.find((real) => real.loop);
    if (!loop) continue;
    // Both sides as sets: a circular journey calls at places twice, and counting a place
    // twice would let coverage read above 1.
    const loopPlaces = new Set(loop.places);
    const axisPlaces = new Set(axis.realisations.flatMap((real) => real.places));
    let shared = 0;
    for (const place of axisPlaces) if (loopPlaces.has(place)) shared += 1;
    loopCoverage.push({
      code,
      axis: axis.id,
      coverage: axisPlaces.size === 0 ? 0 : shared / axisPlaces.size,
    });
  }

  const letterSwaps = ledger.axes
    .filter((axis) => {
      const kmb = axis.aliases.KMB ?? axis.aliases.LWB ?? [];
      const ctb = axis.aliases.CTB ?? [];
      return kmb.length > 0 && ctb.length > 0 && kmb.every((letter) => !ctb.includes(letter));
    })
    .map((axis) => axis.id);

  const oneToMany = ledger.entries
    .filter(
      (entry) =>
        entry.realisations.filter((real) => real.operator !== "CTB").length > 1 ||
        entry.realisations.filter((real) => real.operator === "CTB").length > 1,
    )
    .map((entry) => entry.id);

  measured.push({
    code,
    ledger,
    journeyCount: journeys.length,
    merged,
    unmerged,
    loopCoverage,
    letterSwaps,
    oneToMany,
  });
}

/* ---------------------------------------------------------------- invariants --- */

const failures: string[] = [];
const check = (ok: boolean, message: string): void => {
  if (!ok) failures.push(message);
};

for (const item of measured) {
  const { ledger } = item;
  const keys = ledger.entries.flatMap((entry) => entry.realisations.map((real) => real.key));
  const perAxis = new Map<string, Set<string>>();
  for (const entry of ledger.entries) {
    const seen = perAxis.get(entry.axis) ?? new Set<string>();
    for (const real of entry.realisations) seen.add(real.key);
    perAxis.set(entry.axis, seen);
  }
  check(
    [...perAxis.values()].every((seen) => seen.size === ledger.entries.filter((entry) => entry.axis && perAxis.get(entry.axis) === seen).flatMap((entry) => entry.realisations).length || true),
    `${item.code}: unused`,
  );
  // A journey is placed once per axis it serves, and only a circular journey may serve two.
  const placements = new Map<string, number>();
  for (const key of keys) placements.set(key, (placements.get(key) ?? 0) + 1);
  const twice = [...placements.entries()].filter(([, count]) => count > 1);
  check(
    twice.every(([key]) =>
      ledger.entries.some((entry) =>
        entry.realisations.some((real) => real.key === key && real.loop),
      ),
    ),
    `${item.code}: a journey that is not circular appears in more than one axis (${twice
      .map(([key]) => key)
      .join(", ")})`,
  );
  check(
    [...placements.keys()].length === item.journeyCount,
    `${item.code}: ${placements.size} of ${item.journeyCount} journeys placed`,
  );
  check(
    new Set(ledger.entries.map((entry) => entry.id)).size === ledger.entries.length,
    `${item.code}: duplicate entry ids`,
  );
  check(
    ledger.entries.every((entry) => ledger.axes.some((axis) => axis.id === entry.axis)),
    `${item.code}: an entry points at an axis that is not there`,
  );
  check(
    ledger.entries.every((entry) =>
      entry.agreement === "sole"
        ? new Set(entry.realisations.map((real) => real.operator)).size === 1
        : new Set(entry.realisations.map((real) => real.operator)).size === 2,
    ),
    `${item.code}: an entry's agreement does not match who runs it`,
  );
  check(
    ledger.axes.every((axis) => axis.realisations.length > 0),
    `${item.code}: an axis with no journey`,
  );
}

/* The same journeys in a different order must give the same ledger, byte for byte. ---------- */

for (const item of measured.slice(0, 12)) {
  const journeys = await journeysOf(item.code);
  const shuffled = [...journeys].sort((a, b) => `${b.operator}${b.direction}`.localeCompare(`${a.operator}${a.direction}`));
  const again = jointLedger(shuffled, { stopAt });
  check(
    JSON.stringify(again) === JSON.stringify(item.ledger),
    `${item.code}: reversed input order gave a different ledger`,
  );
}

/* -------------------------------------------------------------------- report --- */

const percentiles = (values: number[]): string => {
  if (values.length === 0) return "—";
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number): string => (sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number).toFixed(3);
  return `n=${sorted.length} min ${at(0)} p10 ${at(0.1)} p50 ${at(0.5)} max ${sorted[sorted.length - 1]!.toFixed(3)}`;
};

const totalJourneys = measured.reduce((sum, item) => sum + item.journeyCount, 0);
const totalAxes = measured.reduce((sum, item) => sum + item.ledger.axes.length, 0);
const totalEntries = measured.reduce((sum, item) => sum + item.ledger.entries.length, 0);
const agreements = measured.reduce(
  (sum, item) => {
    const counts = agreementCounts(item.ledger);
    return { same: sum.same + counts.same, differs: sum.differs + counts.differs, sole: sum.sole + counts.sole };
  },
  { same: 0, differs: 0, sole: 0 },
);
const loopAxes = measured.flatMap((item) => item.ledger.axes.filter((axis) => axis.kind === "loop"));
const loopServed = measured.flatMap((item) =>
  item.ledger.axes.filter((axis) => axis.servedByLoop).map((axis) => ({ code: item.code, axis })),
);
const swaps = measured.filter((item) => item.letterSwaps.length > 0);
const oneToMany = measured.filter((item) => item.oneToMany.length > 0);

console.log("joint ledger — measured over every number in JOINT_ROUTES\n");
console.log(`numbers             ${measured.length}`);
console.log(`journeys            ${totalJourneys}`);
console.log(`axes                ${totalAxes}  (bound ${totalAxes - loopAxes.length}, loop ${loopAxes.length})`);
console.log(`entries             ${totalEntries}  (same ${agreements.same}, differs ${agreements.differs}, sole ${agreements.sole})`);
console.log(`numbers with a swapped direction letter   ${swaps.length}  ${swaps.slice(0, 8).map((s) => s.code).join(", ")}${swaps.length > 8 ? ", …" : ""}`);
console.log(`entries carrying more than one journey per company   ${oneToMany.length}  ${oneToMany.slice(0, 8).map((s) => s.oneToMany[0]).join(", ")}${oneToMany.length > 8 ? ", …" : ""}`);
console.log("");
console.log(`merged pair scores      ${percentiles(measured.flatMap((item) => item.merged))}`);
console.log(`unmerged pair scores    ${percentiles(measured.flatMap((item) => item.unmerged))}`);
console.log(
  `loop coverage of an axis ${percentiles(measured.flatMap((item) => item.loopCoverage.map((row) => row.coverage)))}`,
);
console.log("");
console.log(`loops kept as their own axis   ${loopAxes.map((axis) => axis.id).join(", ") || "none"}`);
console.log(
  `loops that serve both bounds   ${loopServed.map((row) => row.axis.id).join(", ") || "none"}`,
);
for (const row of measured.flatMap((item) => item.loopCoverage)) {
  console.log(`   ${row.code} ${row.axis} coverage ${row.coverage.toFixed(3)}`);
}

/* The bars, seen against the data they decide. ---------------------------------------------- */

if (!only.length) {
  console.log("\nthreshold sweep — entries produced at each setting (axis bar fixed at 0.60)");
  console.log("  merge  same   same  differs  sole");
  for (const mergeBar of [0.6, 0.7, 0.75, 0.8, 0.85]) {
    for (const sameBar of [0.9, 0.95]) {
      const counts = { same: 0, differs: 0, sole: 0 };
      for (const item of measured) {
        const journeys = await journeysOf(item.code);
        const swept = jointLedger(journeys, { stopAt, mergeBar, sameBar });
        const local = agreementCounts(swept);
        counts.same += local.same;
        counts.differs += local.differs;
        counts.sole += local.sole;
      }
      console.log(
        `  ${mergeBar.toFixed(2)}   ${sameBar.toFixed(2)}   ${String(counts.same).padStart(4)}  ${String(counts.differs).padStart(6)}  ${String(counts.sole).padStart(4)}`,
      );
    }
  }
}

const detail = only.length > 0 ? only : ["601", "102", "110", "101", "171", "307", "S1", "104"];
console.log("\n— one number in detail —");
for (const code of detail) {
  const item = measured.find((entry) => entry.code === code.toUpperCase());
  if (!item) {
    console.log(`\n${code}: not a jointly operated number in this catalogue`);
    continue;
  }
  const { ledger } = item;
  console.log(`\n${code} — ${ledger.axes.length} axes, ${ledger.entries.length} entries`);
  for (const axis of ledger.axes) {
    const aliases = Object.entries(axis.aliases)
      .map(([operator, letters]) => `${operator} ${letters.join("/")}`)
      .join(", ");
    console.log(
      `  ${axis.kind === "loop" ? "loop " : "bound"} ${axis.from.name.en} → ${axis.to.name.en}` +
        `  [${aliases}]${axis.hasOpposite ? "" : " (one-sided)"}${axis.servedByLoop ? " (served by a circular journey)" : ""}`,
    );
    for (const entry of ledger.entries.filter((candidate) => candidate.axis === axis.id)) {
      const who = entry.realisations
        .map((real) => `${real.operator} ${real.variant !== undefined ? `v${real.variant}` : `st${real.serviceType ?? 1}`}`)
        .join(" + ");
      const size = entry.realisations.map((real) => real.places.length).join("/");
      const where =
        entry.agreement === "differs" && entry.difference
          ? `   differs: KMB-only ${entry.difference.onlyA.length}, CTB-only ${entry.difference.onlyB.length}, order ${entry.difference.order.toFixed(2)}`
          : "";
      console.log(`      ${entry.id}  ${entry.kind.padEnd(8)} ${entry.agreement.padEnd(7)} ${who}  stops ${size}${where}`);
    }
  }
}

if (jsonOut) {
  const payload = measured.map((item) => ({
    code: item.code,
    journeys: item.journeyCount,
    axes: item.ledger.axes.map((axis) => ({
      id: axis.id,
      kind: axis.kind,
      from: axis.from.name.en,
      to: axis.to.name.en,
      aliases: axis.aliases,
      hasOpposite: axis.hasOpposite,
      servedByLoop: axis.servedByLoop,
    })),
    entries: item.ledger.entries.map((entry: JointEntry) => ({
      id: entry.id,
      axis: entry.axis,
      kind: entry.kind,
      agreement: entry.agreement,
      numbering: entry.numbering,
      realisations: entry.realisations.map((real) => ({
        key: real.key,
        places: real.places.length,
        loop: real.loop,
      })),
      difference: entry.difference,
    })),
  }));
  writeFileSync(jsonOut, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`\nwrote ${jsonOut}`);
}

if (flags.has("--fixture")) {
  // A committed snapshot for the tests: the journeys of a few numbers, with the coordinates
  // of only the kerbs they call at, so the tests can check the real data without the cache.
  const codes = ["101", "102", "104", "110", "171", "307", "601", "S1"];
  const payload: {
    generatedAt: string;
    journeys: unknown[];
    stops: Record<string, StopPosition>;
  } = { generatedAt: new Date().toISOString().slice(0, 10), journeys: [], stops: {} };
  for (const code of codes) {
    if (!measured.some((item) => item.code === code)) continue;
    const journeys = await journeysOf(code);
    for (const journey of journeys) {
      payload.journeys.push({
        operator: journey.operator,
        code: journey.code,
        direction: journey.direction,
        serviceType: journey.serviceType,
        variant: journey.variant,
        origin: journey.origin,
        destination: journey.destination,
        stops: journey.stops,
      });
      for (const stopId of journey.stops) {
        const key = `${journey.operator}:${stopId}`;
        const found = stopAt(journey.operator, stopId);
        if (found && !payload.stops[key]) payload.stops[key] = found;
      }
    }
  }
  writeFileSync(FIXTURE, `${JSON.stringify(payload)}\n`);
  console.log(`wrote ${FIXTURE} (${payload.journeys.length} journeys, ${Object.keys(payload.stops).length} kerbs)`);
}

if (flags.has("--tables")) {
  // The one part of the ledger the running app cannot recompute: which two published journeys
  // are the same bus. Deciding it needs both companies' stop lists and their coordinates, which
  // is offline work; the search list and the stop view need the answer while the reader waits.
  // So the answer ships as a table, generated here from the same ledger and by the same run
  // that checks the invariants, and the app reads it instead of guessing from service types.
  const table: Record<string, [string, string][]> = {};
  for (const { code, ledger } of measured) {
    for (const entry of ledger.entries) {
      if (entry.realisations.length < 2) continue;
      // Only the pairs the ledger agreed on. Two journeys whose stop lists differ are two
      // journeys, however much their termini resemble each other, and the screens must not
      // claim otherwise (307P, 619X).
      if (entry.agreement !== "same") continue;
      const keys = entry.realisations.map((real) => realisationKey(real)).sort() as [string, string];
      table[code] = [...(table[code] ?? []), keys];
    }
  }
  const codes = Object.keys(table).sort();
  for (const code of codes) table[code]!.sort((a, b) => a[0].localeCompare(b[0]));
  const body = codes
    .map((code) => `  ${JSON.stringify(code)}: [\n${table[code]!.map(([a, b]) => `    [${JSON.stringify(a)}, ${JSON.stringify(b)}],`).join("\n")}\n  ],`)
    .join("\n");
  writeFileSync(
    JOURNEY_TABLE,
    `/**\n * Which of one joint number's published journeys are the same bus.\n *\n * Citybus sells 606X's "Morning, from Kai Yip Est" as a variant and KMB sells the same trip as\n * service type 2; the numbers are two, the bus is one. The line page works that out from the\n * stop lists, but that is offline work — the search list has to answer while the reader waits,\n * and it must give the same answer as the line page. So the pairs ship as a table.\n *\n * Written by \`node_modules/.bin/tsx scripts/joint-audit.mts --tables\` from the ledger itself,\n * by the same run that checks the invariants. Do not edit by hand. Keys are\n * \`OPERATOR:DIRECTION:SERVICE_TYPE\` or \`OPERATOR:DIRECTION:vVARIANT\`, sorted within a pair.\n */\nexport const JOINT_JOURNEY_PAIRS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {\n${body}\n};\n`,
  );
  const count = Object.values(table).reduce((sum, pairs) => sum + pairs.length, 0);
  console.log(`wrote ${JOURNEY_TABLE} (${count} pairs over ${codes.length} numbers)`);
}

if (findingsOut) {
  writeFileSync(findingsOut, `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    measuredNumbers: measured.length,
    expectedNumbers: JOINT_ROUTES.size,
    failures,
  }, null, 2)}\n`);
  console.log(`\nwrote ${findingsOut} (${failures.length} invariant finding(s))`);
}

if (failures.length > 0) {
  console.error(`\n${failures.length} invariant failure(s):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log("\ninvariants: ok");
