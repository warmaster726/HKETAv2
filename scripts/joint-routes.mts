#!/usr/bin/env node
/**
 * Regenerate the list of jointly operated bus routes.
 *
 * Some Hong Kong routes are run by two franchised companies together — the cross-harbour
 * numbers are the classic case, where KMB and Citybus each publish the same route number and
 * each run part of the headway. Neither feed says "this route is joint", so the list has to be
 * inferred.
 *
 * The inference used to be terminological: two companies publish the number and spell the same
 * terminus. That was wrong in both directions. It *missed* routes both companies run whenever
 * they name the end differently — Citybus's 985 ends at "Causeway Bay", KMB's at "WAN CHAI";
 * KMB has "SHATIN STATION" where Citybus has "Sha Tin Station"; 111's KMB end is "PING SHEK /
 * CHOI HUNG STATION" against Citybus's "Ping Shek Estate" — 18 routes, including everyday ones
 * like 111, 170, 948 and 985. And its second test (every Citybus direction must have a KMB
 * counterpart) threw out real routes for the same reason. Meanwhile a number two companies
 * publish is not evidence of anything: KMB's 6 runs Lai Chi Kok to Star Ferry, Citybus's 6 runs
 * Central to Stanley Market. 71 numbers collide like that.
 *
 * So the test is now what a rider would use: **the buses stop in the same places.** For a code
 * both companies publish, the KMB stop list and the Citybus stop list are compared by location
 * (the two companies keep separate stop ids and separate poles, so names and ids cannot be
 * compared, but a pole is a pole within 120 m). A run of three stops in the same order is a
 * route both companies run; a collision shares none. Measured across all 148 codes both
 * companies publish: genuine joint routes share 4 to 48 stops in order, collisions share 0.
 * Short routes that share everything (X1: two stops, both shared) count on the "every stop of
 * the shorter list" branch.
 *
 *   node_modules/.bin/tsx scripts/joint-routes.mts
 *
 * Writes packages/core/src/data/jointRoutes.ts. Re-run when the operators reorganise their
 * networks (a few times a year); it prints what changed, so a surprising diff is visible.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KMB_ALL = "https://data.etabus.gov.hk/v1/transport/kmb/route/";
const CTB_ALL = "https://rt.data.gov.hk/v2/transport/citybus/route/CTB";
const CTB_ROUTE_STOP = (route: string, dir: string) =>
  `https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB/${route}/${dir}`;
const KMB_ROUTE_STOP = (route: string, dir: string, st: number) =>
  `https://data.etabus.gov.hk/v1/transport/kmb/route-stop/${route}/${dir}/${st}`;

/** Two poles of one interchange, near enough. */
const SAME_STOP_M = 120;
/** Stops in the same order that make two lists one route. */
const RUN = 3;

interface RawRoute {
  co?: string;
  route: string;
  bound?: string;
  service_type?: string;
  orig_en?: string;
  dest_en: string;
}

type Coord = [number, number];
type Bound = "O" | "I";

async function getJson<T>(url: string, attempts = 3): Promise<T | null> {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as T;
      if (res.status === 422 || res.status === 404) return null; // no such direction
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  return null;
}

/**
 * The stop directory, which this repo already ships.
 *
 * It is the only local record of both companies' stop locations — Citybus has no bulk stop
 * endpoint, so its half is built once by `build-stop-index.mts --include-ctb` and committed.
 * Jointness is therefore measured against the same directory the app draws its map from.
 */
function stopCoords(): Map<string, Coord> {
  const index = JSON.parse(readFileSync(join(ROOT, "data", "stops.index.json"), "utf8")) as {
    stops: Array<{ o: string; id: string; lat: number; lng: number }>;
  };
  const coords = new Map<string, Coord>();
  for (const stop of index.stops) coords.set(`${stop.o}:${stop.id}`, [stop.lat, stop.lng]);
  return coords;
}

const metres = (a: Coord, b: Coord): number => {
  const dy = (a[0] - b[0]) * 111_320;
  const dx = (a[1] - b[1]) * 111_320 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(dx, dy);
};

/**
 * How many stops two stop lists share, in the same order.
 *
 * Order matters: two routes can serve the same corridor in opposite directions, and a joint
 * number's counterpart runs the same way round. The longest common subsequence of "same place"
 * is the count; the sequences are under 70 stops, so the quadratic table is cheap.
 */
function sharedRun(a: readonly Coord[], b: readonly Coord[]): number {
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i]![j] =
        metres(a[i]!, b[j]!) <= SAME_STOP_M
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  return table[0]![0]!;
}

const dirWords = ["outbound", "inbound"] as const;

async function ctbStops(
  code: string,
  coords: Map<string, Coord>,
): Promise<Array<{ stops: Coord[]; bound: Bound }>> {
  const out: Array<{ stops: Coord[]; bound: Bound }> = [];
  for (const dir of dirWords) {
    const body = await getJson<{ data: Array<{ stop: string }> }>(CTB_ROUTE_STOP(code, dir));
    if (!body?.data?.length) continue;
    const stops = body.data
      .map((row) => coords.get(`CTB:${row.stop}`))
      .filter((c): c is Coord => c !== undefined);
    if (stops.length > 0) out.push({ stops, bound: dir === "outbound" ? "O" : "I" });
  }
  return out;
}

async function kmbStops(
  code: string,
  rows: readonly RawRoute[],
  coords: Map<string, Coord>,
): Promise<Array<{ stops: Coord[]; dest: string; bound: Bound }>> {
  const out: Array<{ stops: Coord[]; dest: string; bound: Bound }> = [];
  for (const row of rows) {
    const bound: Bound = (row.bound ?? "O").toUpperCase().startsWith("O") ? "O" : "I";
    const body = await getJson<{ data: Array<{ stop: string }> }>(
      KMB_ROUTE_STOP(code, bound === "O" ? "outbound" : "inbound", Number(row.service_type ?? 1)),
    );
    if (!body?.data?.length) continue;
    const stops = body.data
      .map((r) => coords.get(`KMB:${r.stop}`))
      .filter((c): c is Coord => c !== undefined);
    if (stops.length > 0) out.push({ stops, dest: row.dest_en, bound });
  }
  return out;
}

const [kmbBody, ctbBody] = await Promise.all([
  getJson<{ data: RawRoute[] }>(KMB_ALL),
  getJson<{ data: RawRoute[] }>(CTB_ALL),
]);
if (!kmbBody || !ctbBody) throw new Error("could not read the route catalogues");

/** KMB and its sister company LWB publish the same network from one feed. */
const kmb = kmbBody.data.filter((r) => (r.co ?? "KMB") !== "CTB" && (r.service_type ?? "1") === "1");
const ctb = ctbBody.data;

const kmbByCode = new Map<string, RawRoute[]>();
for (const row of kmb) {
  const code = row.route.toUpperCase();
  kmbByCode.set(code, [...(kmbByCode.get(code) ?? []), row]);
}
const ctbCodes = [...new Set(ctb.map((r) => r.route.toUpperCase()))].sort((a, b) =>
  a.localeCompare(b, "en", { numeric: true }),
);

const coords = stopCoords();
const candidates = ctbCodes.filter((code) => kmbByCode.has(code));

/** route code -> the terminus of the KMB direction that matched, and how well it matched. */
const joint = new Map<string, { dest: string; shared: number }>();
/**
 * route code -> which KMB bound is the same journey as which Citybus bound.
 *
 * The two companies letter their directions independently: on 101 KMB's outbound is Citybus's
 * inbound, and 110 is worse still, because KMB publishes one circular journey where Citybus
 * publishes two directions. Nothing in either catalogue says which is which — but the stop
 * lists do, in order, so the same measurement that proves the number joint also records the
 * correspondence. The search list needs it to put one row on screen instead of two.
 */
const bounds = new Map<string, Array<[Bound, Bound]>>();
const rejected: string[] = [];

const queue = [...candidates];
async function worker() {
  for (;;) {
    const code = queue.shift();
    if (!code) return;
    const ctbLists = await ctbStops(code, coords);
    const kmbLists = await kmbStops(code, kmbByCode.get(code) ?? [], coords);
    let best = { shared: 0, dest: "" };
    const pairs: Array<[Bound, Bound]> = [];
    for (const c of ctbLists) {
      let bestForCtb = { shared: 0, bound: null as Bound | null };
      for (const k of kmbLists) {
        const shared = sharedRun(c.stops, k.stops);
        if (shared > best.shared) best = { shared, dest: k.dest };
        if (shared > bestForCtb.shared) bestForCtb = { shared, bound: k.bound };
      }
      // Two stops shared is evidence of a correspondence; one is a coincidence of kerbs.
      if (bestForCtb.bound && bestForCtb.shared >= 2) pairs.push([bestForCtb.bound, c.bound]);
    }
    // Either a run of stops in the same order, or every stop of the shorter list: a two-stop
    // airport shuttle shares its whole route and could never produce a run of three.
    const shorter = Math.min(
      ...ctbLists.map((l) => l.stops.length),
      ...kmbLists.map((l) => l.stops.length),
    );
    const isJoint = best.shared >= RUN || (best.shared >= 2 && best.shared === shorter);
    if (isJoint) {
      joint.set(code, best);
      if (pairs.length > 0) bounds.set(code, pairs);
    }
    else if (best.shared > 0) rejected.push(`${code} (${best.shared} of ${shorter})`);
  }
}

await Promise.all(Array.from({ length: 6 }, worker));

const rows = [...joint.entries()].sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));

/** What this run changes, so a surprising diff is visible in the terminal and not in review. */
const previous = readFileSync(join(ROOT, "packages", "core", "src", "data", "jointRoutes.ts"), "utf8");
const before = new Set([...previous.matchAll(/^\s{2}"([^"]+)",/gm)].map((m) => m[1]!));
const added = rows.map(([code]) => code).filter((code) => !before.has(code));
const dropped = [...before].filter((code) => !joint.has(code));

const body = `/**
 * Jointly operated bus routes — GENERATED, do not edit by hand.
 *
 * Regenerate with \`node_modules/.bin/tsx scripts/joint-routes.mts\`. Each entry is a route
 * number that both KMB and CTB run, which is what "jointly operated" means in the two feeds:
 * neither API states it, but the two companies' stop lists agree — a run of ${RUN} stops at the
 * same places, in the same order, or every stop of the shorter list. Terminus names are not
 * evidence: they are spelled differently on both sides of every one of the routes that used to
 * be missed here, and a number alone is no evidence at all (71 numbers are published by both
 * companies for two unrelated routes). ${rows.length} routes as of ${new Date().toISOString().slice(0, 10)}.
 */
export const JOINT_ROUTES: ReadonlySet<string> = new Set([
${rows.map(([code, hit]) => `  "${code}", // → ${hit.dest}`).join("\n")}
]);

/**
 * Which bound of one company is the same journey as which bound of the other — GENERATED.
 *
 * Each entry is \`[KMB's bound, Citybus's bound]\`. The two companies letter their directions
 * independently (KMB's outbound 101 is Citybus's inbound), and 110 is worse: KMB publishes one
 * circular journey where Citybus publishes two directions. Nothing in either catalogue states
 * the correspondence; the stop lists do, in order, so it is measured the same way jointness is.
 *
 * The list that shows two rows for one joint number needs this: it can pair rows by terminus
 * name only where the companies happen to spell the terminus the same, and 17 of these numbers
 * they do not — Citybus's 985 ends at "Causeway Bay", KMB's at "WAN CHAI".
 */
export const JOINT_BOUNDS: ReadonlyMap<string, ReadonlyArray<readonly ["O" | "I", "O" | "I"]>> =
  new Map([
${[...bounds.entries()]
  .sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }))
  .map(([code, pairs]) => `    ["${code}", [${pairs.map(([k, c]) => `["${k}", "${c}"]`).join(", ")}]],`)
  .join("\n")}
  ]);
`;

writeFileSync(join(ROOT, "packages", "core", "src", "data", "jointRoutes.ts"), body);
console.log(
  `wrote ${rows.length} joint routes and ${bounds.size} bound correspondences ` +
    `(${candidates.length} codes published by both companies)`,
);
if (added.length > 0) console.log(`added (${added.length}): ${added.join(", ")}`);
if (dropped.length > 0) console.log(`dropped (${dropped.length}): ${dropped.join(", ")}`);
if (rejected.length > 0) console.log(`rejected, some stops shared (${rejected.length}): ${rejected.join(", ")}`);
