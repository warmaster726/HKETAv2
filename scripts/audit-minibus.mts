#!/usr/bin/env node
/**
 * Audit the green minibus (GMB) data.
 *
 *   node_modules/.bin/tsx scripts/audit-minibus.mts            # cached; ~2 minutes cold
 *   node_modules/.bin/tsx scripts/audit-minibus.mts --refresh  # ignore the cache
 *
 * Minibus data is the weakest of the three operators in this app, for a structural reason:
 * KMB and Citybus both publish a route list with a bound for every route, so a route's
 * identity is `(code, direction, service_type)` and the app can enumerate them. The minibus
 * feed does not. All we get from TD's GeoJSON dump is one point per route-stop, from which
 * the build derives stops and a set of `(routeId, routeSeq)` variants with **no direction**
 * — and `routeSeq` is a direction, not a service variant: seq 1 runs one way and seq 2 runs
 * back. Every variant used to be labelled "O" and folded against its own reverse.
 *
 * So this audit asks two questions, in order:
 *
 *   1. Does what we ship agree with what the operator publishes? (`/route/{region}/{code}`
 *      is the authority's own catalogue: route_id, description, directions, termini.)
 *   2. Is every published direction reachable in the app — and if not, is the one that got
 *      dropped a real journey or a genuine duplicate?
 *
 * Writes docs/minibus-audit.md and exits non-zero when something a rider would notice is
 * wrong.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readFileSync as read } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STOPS_FILE = join(ROOT, "data", "stops.index.json");
const ROUTES_FILE = join(ROOT, "data", "routes.index.json");
const REPORT = join(ROOT, "docs", "minibus-audit.md");
const CACHE = join(ROOT, ".cache", "gmb-audit");

const BASE = "https://data.etagmb.gov.hk";
const REGIONS = ["HKI", "KLN", "NT"] as const;
const refresh = process.argv.includes("--refresh");

/* --------------------------------------------------------------------- types -- */

interface GmbVariant {
  routeId: number;
  routeSeq: number;
  region: string;
  code: string;
  orig: [string, string, string];
  dest: [string, string, string];
}

interface RawStop {
  o: string;
  id: string;
  n: [string, string, string];
  lat: number;
  lng: number;
}

interface RawRoute {
  o: string;
  code: string;
  dir: "O" | "I";
  st?: number;
  rid?: number;
  rseq?: number;
  orig: [string, string, string];
  dest: [string, string, string];
}

/** One direction of one route, as the operator publishes it. */
interface Published {
  routeId: number;
  routeSeq: number;
  region: string;
  code: string;
  description: string;
  origEn: string;
  destEn: string;
  remarks: string;
}

/* ------------------------------------------------------------------ fetching -- */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchJson<T>(url: string, attempts = 4): Promise<T | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1" },
        signal: AbortSignal.timeout(25_000),
      });
      if (res.status === 404) return null;
      // 403 here is CloudFront refusing the *client*, not "no such route" — sweeping this
      // API hard enough to build the cache earns a block for an hour or so. Say so, because
      // the fix is to wait and reuse .cache/gmb-audit, not to retry.
      if (res.status === 403) {
        throw new Error(
          "HTTP 403 — this host has rate-limited the sandbox. Responses already fetched are " +
            "cached under .cache/gmb-audit; wait, then re-run (it will not re-request them).",
        );
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      if (attempt >= attempts) throw new Error(`${url} failed: ${(err as Error).message}`);
      await sleep(400 * attempt);
    }
  }
}

/**
 * Cached GET. The audit sweeps ~1,500 endpoints; without a disk cache every rerun is a
 * fresh two-minute crawl and a needless load on a free government API.
 */
async function cachedJson<T>(url: string): Promise<T | null> {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${url.replace(/^https?:\/\//, "").replace(/[^A-Za-z0-9._-]/g, "_")}.json`);
  if (!refresh && existsSync(file)) {
    const raw = read(file, "utf8");
    return raw === "null" ? null : (JSON.parse(raw) as T);
  }
  const value = await fetchJson<T>(url);
  writeFileSync(file, JSON.stringify(value));
  return value;
}

async function pool<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      out[index] = await run(items[index]!);
    }
  });
  await Promise.all(workers);
  return out;
}

/* --------------------------------------------------------------------- input -- */

const stopsRaw = JSON.parse(readFileSync(STOPS_FILE, "utf8"));
const routesRaw = JSON.parse(readFileSync(ROUTES_FILE, "utf8"));
const variants: GmbVariant[] = stopsRaw.gmbRoutes ?? [];
const catalogue: RawRoute[] = (routesRaw.routes as RawRoute[]).filter((r) => r.o === "GMB");
const gmbStops: RawStop[] = (stopsRaw.stops as RawStop[]).filter((s) => s.o === "GMB");

const variantKey = (routeId: number, routeSeq: number) => `${routeId}:${routeSeq}`;
const variantByKey = new Map(variants.map((v) => [variantKey(v.routeId, v.routeSeq), v]));
const catalogueKeys = new Set(catalogue.map((r) => variantKey(r.rid ?? -1, r.rseq ?? -1)));
const catalogueByKey = new Map(catalogue.map((r) => [variantKey(r.rid ?? -1, r.rseq ?? -1), r]));

/* ------------------------------------------------ 1. the operator's catalogue -- */

const regionCodes: Record<string, string[]> = {};
for (const region of REGIONS) {
  const payload = await cachedJson<{ data: { routes: string[] } }>(`${BASE}/route/${region}`);
  regionCodes[region] = payload?.data.routes ?? [];
}

const published = new Map<string, Published>();
const publishedRouteIds = new Map<number, Published[]>();
for (const region of REGIONS) {
  const codes = regionCodes[region] ?? [];
  await pool(codes, 3, async (code) => {
    const payload = await cachedJson<{
      data: Array<{
        route_id: number;
        region: string;
        route_code: string;
        description_en: string | null;
        directions: Array<{
          route_seq: number;
          orig_en: string;
          dest_en: string;
          remarks_en?: string | null;
        }>;
      }>;
    }>(`${BASE}/route/${region}/${encodeURIComponent(code)}`);
    for (const route of payload?.data ?? []) {
      for (const direction of route.directions ?? []) {
        const row: Published = {
          routeId: route.route_id,
          routeSeq: direction.route_seq,
          region: route.region ?? region,
          code: route.route_code ?? code,
          description: route.description_en ?? "",
          origEn: direction.orig_en ?? "",
          destEn: direction.dest_en ?? "",
          remarks: direction.remarks_en ?? "",
        };
        published.set(variantKey(row.routeId, row.routeSeq), row);
        const list = publishedRouteIds.get(row.routeId);
        if (list) list.push(row);
        else publishedRouteIds.set(row.routeId, [row]);
      }
    }
  });
}

/* --------------------------------------------------------- 2. the comparison -- */

const missing = [...published.values()].filter((p) => !variantByKey.has(variantKey(p.routeId, p.routeSeq)));
const unknown = [...variantByKey.values()].filter((v) => !published.has(variantKey(v.routeId, v.routeSeq)));

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "");

/**
 * Our variant ids the operator's current list does not carry.
 *
 * Two different things look identical here: a route that was withdrawn, and a route TD still
 * publishes under its *old* `route_id` after the operator re-registered it. The second is
 * worth separating, because the app is fine until an arrival arrives with the new id and
 * cannot be turned back into a route number.
 */
interface StaleVariant {
  ours: GmbVariant;
  rekeyedAs: Published | null;
}
const staleVariants: StaleVariant[] = unknown.map((ours) => {
  // Same number, same two termini — allowing for the service descriptor TD appends to ours.
  const fits = (oursName: string, theirName: string) => {
    const a = norm(oursName);
    const b = norm(theirName);
    return a.length > 0 && b.length > 0 && (a === b || a.includes(b) || b.includes(a));
  };
  const twin = [...published.values()].find(
    (p) =>
      norm(p.code) === norm(ours.code) &&
      fits(ours.orig[0], p.origEn) &&
      fits(ours.dest[0], p.destEn),
  );
  return { ours, rekeyedAs: twin ?? null };
});
const rekeyed = staleVariants.filter((v) => v.rekeyedAs !== null);
const withdrawn = staleVariants.filter((v) => v.rekeyedAs === null);

const codeMismatch: Array<{ ours: GmbVariant; theirs: Published }> = [];
/**
 * Termini, compared field by field rather than name by name.
 *
 * The two sources label a terminus differently on purpose: TD appends the service pattern
 * ("Moorsom Road (Circular) Special Route via Copper Road") where the operator's own list
 * just says "Moorsom Road". That is our name containing theirs — informative, not wrong. The
 * comparison below separates those from names that genuinely disagree, which are the only
 * ones worth a human's attention.
 */
const terminus = { exact: 0, descriptor: 0, different: 0 };
const terminusDifferent: Array<{ key: string; field: string; ours: string; theirs: string }> = [];
for (const variant of variants) {
  const theirs = published.get(variantKey(variant.routeId, variant.routeSeq));
  if (!theirs) continue;
  if (norm(variant.code) !== norm(theirs.code)) codeMismatch.push({ ours: variant, theirs });

  for (const [field, ours, theirsName] of [
    ["orig", variant.orig[0], theirs.origEn],
    ["dest", variant.dest[0], theirs.destEn],
  ] as const) {
    const a = norm(ours);
    const b = norm(theirsName);
    if (a === b) terminus.exact += 1;
    else if (b.length > 0 && a.includes(b)) terminus.descriptor += 1;
    else if (a.length > 0 && b.includes(a)) terminus.descriptor += 1;
    else {
      terminus.different += 1;
      terminusDifferent.push({ key: variantKey(variant.routeId, variant.routeSeq), field, ours, theirs: theirsName });
    }
  }
}

/**
 * A variant the operator publishes but the catalogue cannot offer.
 *
 * That is only harmless when it is a genuine repeat of a row we already ship (same journey,
 * second registration). When it is the other end of a route — the return trip — the app is
 * hiding half of a minibus route, which is exactly the failure this audit exists to catch.
 */
interface Folded {
  published: Published;
  siblingKey: string;
  kind: "reverse-direction" | "same-journey" | "other-variant" | "nothing-in-catalogue";
}

const folded: Folded[] = [];
for (const p of published.values()) {
  const key = variantKey(p.routeId, p.routeSeq);
  if (catalogueKeys.has(key)) continue;
  // The sibling is the other direction of the same route_id, if we ship one.
  const siblings = (publishedRouteIds.get(p.routeId) ?? []).filter((s) => s.routeSeq !== p.routeSeq);
  const sibling = siblings.find((s) => catalogueKeys.has(variantKey(s.routeId, s.routeSeq)));
  if (!sibling) {
    folded.push({ published: p, siblingKey: "", kind: "nothing-in-catalogue" });
    continue;
  }
  const reverse = norm(sibling.origEn) === norm(p.destEn) && norm(sibling.destEn) === norm(p.origEn);
  const same = norm(sibling.origEn) === norm(p.origEn) && norm(sibling.destEn) === norm(p.destEn);
  folded.push({
    published: p,
    siblingKey: variantKey(sibling.routeId, sibling.routeSeq),
    kind: reverse ? "reverse-direction" : same ? "same-journey" : "other-variant",
  });
}

/* --------------------------------------------- 3. offline integrity of the data -- */

const stopIds = new Set<string>();
const duplicateStopIds: string[] = [];
for (const stop of gmbStops) {
  if (stopIds.has(stop.id)) duplicateStopIds.push(stop.id);
  stopIds.add(stop.id);
}

const badIds = gmbStops.filter((s) => !/^\d{8}$/.test(s.id));
const outsideHk = gmbStops.filter((s) => !(22.1 <= s.lat && s.lat <= 22.6 && 113.8 <= s.lng && s.lng <= 114.5));
const missingNames = gmbStops.filter((s) => !s.n[0] || !s.n[1]);
const zeroCoords = gmbStops.filter((s) => s.lat === 0 || s.lng === 0);

/** Stops sharing a name *and* standing within 5 m: the same kerb published twice. */
const byName = new Map<string, RawStop[]>();
for (const stop of gmbStops) {
  const key = norm(stop.n[0] || stop.n[1]);
  const list = byName.get(key);
  if (list) list.push(stop);
  else byName.set(key, [stop]);
}
const coincident = [...byName.values()].filter((list) => {
  for (let i = 1; i < list.length; i += 1) {
    const a = list[0]!;
    const b = list[i]!;
    const dLat = (a.lat - b.lat) * 111_320;
    const dLng = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    if (Math.hypot(dLat, dLng) <= 5) return true;
  }
  return false;
});

const variantsPerCode = new Map<string, GmbVariant[]>();
for (const variant of variants) {
  const list = variantsPerCode.get(variant.code);
  if (list) list.push(variant);
  else variantsPerCode.set(variant.code, [variant]);
}

/* ------------------------------------- 4. do live arrivals actually resolve? -- */

/**
 * The stop screen asks `eta/stop/{id}` and turns each row's `(routeId, routeSeq)` back into
 * a route number through the variant list. A row whose key is not in that list has no number
 * to show, so the check is simply: does every arrival at a GMB stop resolve?
 */
const sampleStops = pickSampleStops(gmbStops, 6);
const etaRuns: Array<{ stop: RawStop; rows: number; unresolved: number }> = [];
let etaUnavailable = "";
for (const stop of sampleStops) {
  // `eta/stop/{id}` answers with one row per route at the stop; `eta` inside a row is the
  // list of upcoming buses (often empty between departures — that is not a failure).
  let rows: Array<{ route_id: number; route_seq: number; enabled?: boolean; eta?: unknown[] }> = [];
  try {
    const payload = await cachedJson<{
      data: Array<{ route_id: number; route_seq: number; enabled?: boolean; eta?: unknown[] }> | null;
    }>(`${BASE}/eta/stop/${stop.id}`);
    rows = payload?.data ?? [];
  } catch (err) {
    // A blocked host is not a data problem. Say so once and carry on — the rest of the
    // audit is offline and still tells you everything about the data itself.
    etaUnavailable = (err as Error).message;
    break;
  }
  let unresolved = 0;
  for (const row of rows) {
    if (!variantByKey.has(variantKey(row.route_id, row.route_seq))) unresolved += 1;
  }
  etaRuns.push({ stop, rows: rows.length, unresolved });
}

function pickSampleStops(list: RawStop[], count: number): RawStop[] {
  // Spread across the territory rather than taking the first six: the feed is regional.
  const sorted = [...list].sort((a, b) => a.lat - b.lat || a.lng - b.lng);
  const picked: RawStop[] = [];
  for (let i = 0; i < count; i += 1) {
    const stop = sorted[Math.floor((i + 0.5) * (sorted.length / count))];
    if (stop) picked.push(stop);
  }
  return picked;
}

/* ------------------------------- 5. do route stop lists point at our stops? -- */

/**
 * The route screen lists a minibus route's stops from `route-stop/{routeId}/{routeSeq}`,
 * then looks each stop up in the directory to get a name and a distance. A stop id the
 * directory does not know renders as a bare row, so the lists have to agree.
 */
const sequenceSamples = [...variantByKey.values()]
  .filter((_, i, all) => i % Math.max(1, Math.floor(all.length / 12)) === 0)
  .slice(0, 12);
const sequenceRuns: Array<{ variant: GmbVariant; stops: number; unknown: number; first: string; last: string }> = [];
for (const variant of sequenceSamples) {
  try {
    const payload = await cachedJson<{
      data: { route_stops: Array<{ stop_id: number; name_en: string }> };
    }>(`${BASE}/route-stop/${variant.routeId}/${variant.routeSeq}`);
    const list = payload?.data?.route_stops ?? [];
    const unknownStops = list.filter((stop) => !stopIds.has(String(stop.stop_id))).length;
    sequenceRuns.push({
      variant,
      stops: list.length,
      unknown: unknownStops,
      first: list[0]?.name_en ?? "",
      last: list[list.length - 1]?.name_en ?? "",
    });
  } catch (err) {
    if (!etaUnavailable) etaUnavailable = (err as Error).message;
    break;
  }
}
const sequenceProblems = sequenceRuns.filter((r) => r.unknown > 0 || r.stops === 0);

/* -------------------------------------------------------------------- report -- */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (n: number, of: number) => (of === 0 ? "0%" : `${((n / of) * 100).toFixed(1)}%`);
const reverseFolded = folded.filter((f) => f.kind === "reverse-direction");
const sameFolded = folded.filter((f) => f.kind === "same-journey");
const otherFolded = folded.filter((f) => f.kind === "other-variant" || f.kind === "nothing-in-catalogue");

const twoWayRoutes = [...publishedRouteIds.values()].filter((dirs) => dirs.length > 1);
const oneWayRoutes = [...publishedRouteIds.values()].filter((dirs) => dirs.length === 1);

const twoWayIncomplete = [...publishedRouteIds.entries()].filter(([routeId, dirs]) => {
  if (dirs.length < 2) return false;
  return dirs.some((dir) => !catalogueKeys.has(variantKey(dir.routeId, dir.routeSeq)));
});
const catalogueDirections = {
  O: catalogue.filter((r) => r.dir === "O").length,
  I: catalogue.filter((r) => r.dir === "I").length,
};

const warnings: string[] = [];
if (rekeyed.length > 0) {
  warnings.push(
    `${plural(rekeyed.length, "variant is", "variants are")} published under a different route id than TD's dump carries ` +
      `(${rekeyed.map((v) => v.ours.code).join(", ")}) — an arrival for the new id resolves to no number`,
  );
}
if (withdrawn.length > 0) {
  warnings.push(
    `${plural(withdrawn.length, "variant is", "variants are")} in TD's dump but not in the operator's current list`,
  );
}
if (etaUnavailable) warnings.push(`the live arrival check was skipped: ${etaUnavailable}`);

const problems: string[] = [];
if (missing.length > 0) problems.push(`${missing.length} published directions are missing from the stop index`);
if (twoWayIncomplete.length > 0) {
  problems.push(`${twoWayIncomplete.length} two-way routes can only be opened in one direction`);
}
if (reverseFolded.length > 0) problems.push(`${reverseFolded.length} published return directions cannot be opened in the app`);
if (codeMismatch.length > 0) problems.push(`${codeMismatch.length} variants carry a different route number than published`);
if (terminus.different > 0) {
  warnings.push(
    `${plural(terminus.different, "terminus name disagrees", "terminus names disagree")} with the operator ` +
      `(of ${terminus.exact + terminus.descriptor + terminus.different} compared)`,
  );
}
if (badIds.length > 0) problems.push(`${badIds.length} stops do not have an 8-digit minibus stop id`);
if (outsideHk.length > 0) problems.push(`${outsideHk.length} stops fall outside Hong Kong`);
if (duplicateStopIds.length > 0) problems.push(`${duplicateStopIds.length} duplicate stop ids`);
if (missingNames.length > 0) problems.push(`${missingNames.length} stops are missing an English or Chinese name`);
if (sequenceProblems.length > 0) {
  problems.push(`${sequenceProblems.length} sampled routes list stops that are not in the directory, or none at all`);
}
if (etaRuns.some((r) => r.unresolved > 0)) {
  problems.push("live arrivals reference route variants that are not in the index");
}

const sample = (rows: string[], n = 8) => rows.slice(0, n).join("\n");
const bullet = (lines: string[]) => (lines.length === 0 ? "_none_" : lines.map((l) => `- ${l}`).join("\n"));

/* Pre-computed fragments: nested template literals inside one big template are a trap. */
const missingLines = bullet(
  missing.slice(0, 12).map((m) => `${m.region} ${m.code} ${m.routeId}/${m.routeSeq}: ${m.origEn} → ${m.destEn}`),
);
const reverseLines = bullet(
  reverseFolded
    .slice(0, 12)
    .map((f) => `${f.published.region} ${f.published.code} ${f.published.routeId}/${f.published.routeSeq}: ${f.published.origEn} → ${f.published.destEn} (ships as ${f.siblingKey})`),
);
const etaLines = etaRuns
  .map((r) => `| ${r.stop.n[0]} (${r.stop.id}) | ${r.rows} | ${r.unresolved} |`)
  .join("\n");
const problemLines = problems.map((p) => `- **${p}**`).join("\n");
const warningLines = warnings.map((w) => `- ${w}`).join("\n");
const terminusLines = bullet(
  terminusDifferent
    .slice(0, 8)
    .map((t) => `${t.key} ${t.field}: ours "${t.ours}" vs operator "${t.theirs}"`),
);
const staleLines = bullet(
  staleVariants
    .slice(0, 12)
    .map((v) =>
      v.rekeyedAs
        ? `${v.ours.code} ${v.ours.routeId}/${v.ours.routeSeq} (${v.ours.orig[0]} → ${v.ours.dest[0]}) is published as ${v.rekeyedAs.routeId}/${v.rekeyedAs.routeSeq}`
        : `${v.ours.code} ${v.ours.routeId}/${v.ours.routeSeq} (${v.ours.orig[0]} → ${v.ours.dest[0]}) is not published at all`,
    ),
);
const fixNote = `\`routeSeq\` is a direction, not a service variant: seq 1 runs one way, seq 2 runs back.
TD's GeoJSON — the only minibus source the build uses — carries the same termini for both,
so the build cannot tell them apart and marks everything \`O\`. Two things follow:

1. The catalogue needs a real direction for minibus rows, or the return journey of every
   two-way minibus route stays unreachable.
2. De-duplication must not fold two \`routeSeq\` values of one \`routeId\` together, for the
   same reason.`;

/*
--------------------------------------------------------------------------------- fares --
 *
 * What the app can charge at a kerb.
 *
 * The fare section is a different question from the rest of this audit. Flat tables are priced
 * per stop; sectional tables are mapped only where every named boundary matches one unique,
 * ordered stop in TD's native GeoJSON sequence. The section is under active coverage review and
 * explicitly reports unresolved cases rather than using fuzzy or order-based guesses.
 */
const FARES_FILE = join(ROOT, "data", "gmb-fares.json");
const GMB_STOP_FARES_FILE = join(ROOT, "data", "gmb-stop-fares.json");
let fareLines: string[] = [];
if (existsSync(FARES_FILE)) {
  const fares = JSON.parse(readFileSync(FARES_FILE, "utf8"));
  const flat = fares.flat ?? {};
  const lowest = fares.lowest ?? {};
  const full = fares.full ?? {};
  const unpriced: string[] = fares.unpriced ?? [];
  const differing = Object.keys(fares.disagreements ?? {}).length;
  const higher = Object.values(fares.disagreements ?? {}).filter(
    (row: any) => row.shown !== row.published,
  ).length;
  const noPublished = catalogue.filter((row) => row.o === "GMB" && typeof row.fare !== "number");
  const rescued = noPublished.filter(
    (row) => full[`${row.rid}|${row.rseq}`] !== undefined,
  ).length;
  const flatPriced = Object.keys(flat).length;
  const sectional = Object.keys(lowest).length;
  const stopData = existsSync(GMB_STOP_FARES_FILE)
    ? JSON.parse(readFileSync(GMB_STOP_FARES_FILE, "utf8"))
    : {};
  const mapped = stopData.fares ?? {};
  const mappedStops = Object.values(mapped).reduce(
    (sum: number, row: any) => sum + (row.f ?? []).filter((fare: unknown) => typeof fare === "number" && fare > 0).length,
    0,
  );
  fareLines = [
    "> **Sectional stop mapping — REWORK IN PROGRESS.** Snapshot counts below are generated-data",
    "> coverage, not an independent accuracy audit or a complete TD stop-fare inventory.",
    "",
    "| | count |",
    "|---|---|",
    `| Variants shipped | ${variants.length} |`,
    `| Flat table: one fare applies at every boarding stop | ${flatPriced} |`,
    `| Sectional variants with a complete, unique stop map | ${Object.keys(mapped).length} |`,
    `| Priced stop entries in those sectional maps | ${mappedStops} |`,
    `| Sectional tables without a stop map (cheapest retained for header) | ${sectional - Object.keys(mapped).length} |`,
    `| No fare table on the page | ${unpriced.length} |`,
    `| Whole-route fare known | ${Object.keys(full).length} |`,
    `| Two TD publications disagree, dearer number shipped | ${differing} (${higher} of them the operator's page rather than TD's record) |`,
    `| Catalogue rows with no published fare at all | ${noPublished.length} (${rescued} priced from the operator's page) |`,
    "",
    "Flat fares are per-stop because every cell in the operator matrix is equal. Sectional",
    "maps require each interior label to fit one stop name; first/last labels must fit the exact",
    "route endpoints, with every boundary aligned in order. Repeated/broad labels and",
    "direction or name mismatches remain unresolved; no stop-order interpolation is used.",
    "The matched boundary names and TD stop IDs are stored in `data/gmb-stop-fares.json`.",
    "Earlier exploratory fuzzy name-match counts are superseded and should not be used as",
    "coverage claims. See `docs/logic-spec.md` §3a for the current rule and status.",
    "",
    `The ${unpriced.length} variants with no usable fare table remain explicit in the artifact.`,
    "Their route record may still carry a route-level fare, but it does not prove a stop-level",
    "boarding price."
  ];
} else {
  fareLines = ["`data/gmb-fares.json` is missing — run `npm run fares:gmb`."];
}

const md = [
  "# Minibus (GMB) data audit",
  "",
  `Generated by \`scripts/audit-minibus.mts\` on ${new Date().toISOString()}.`,
  `Operator catalogue: \`${BASE}/route/{region}/{code}\` — the authority's own list, with`,
  "`route_id`, `route_seq`, description and termini. Shipped data: `data/stops.index.json`",
  "(`gmbRoutes`, `stops`) and the GMB rows of `data/routes.index.json`.",
  "",
  "## Verdict",
  "",
  problems.length === 0
    ? "**Clean.** Every direction the operator publishes is present, resolvable and correctly named."
    : problemLines,
  "",
  ...(warnings.length > 0 ? ["### Warnings", "", warningLines, ""] : []),
  "",
  "## Inventory",
  "",
  "| | count |",
  "|---|---|",
  `| Minibus stops | ${gmbStops.length} |`,
  `| Route variants \`(routeId, routeSeq)\` in the stop index | ${variants.length} |`,
  `| GMB rows in the route catalogue | ${catalogue.length} |`,
  `| Directions published by the operator | ${published.size} |`,
  `| Route ids in the operator's catalogue | ${publishedRouteIds.size} (${twoWayRoutes.length} two-way, ${oneWayRoutes.length} one-way) |`,
  "",
  "## 1. Shipped vs published",
  "",
  "| check | result |",
  "|---|---|",
  `| Published directions missing from the stop index | ${missing.length} |`,
  `| Variants whose id the operator's current list does not carry | ${unknown.length} (${rekeyed.length} re-registered, ${withdrawn.length} withdrawn) |`,
  `| Route number differs from published | ${codeMismatch.length} |`,
  `| Termini — identical to the operator | ${terminus.exact} fields |`,
  `| Termini — ours adds a service descriptor | ${terminus.descriptor} fields |`,
  `| Termini — genuinely different wording | ${terminus.different} fields (${pct(terminus.different, terminus.exact + terminus.descriptor + terminus.different)}) |`,
  "",
  ...(missing.length > 0
    ? ["Directions the app cannot show at all:", "", missingLines, "", "_Showing up to 12._", ""]
    : []),
  "## 2. Directions that cannot be opened",
  "",
  "A two-way minibus route is published as two `route_seq` values that carry the *same*",
  "termini, so the build has to work out which one is the return trip from the stop sequence.",
  "When it cannot, de-duplication folds the return direction into the outbound one and that",
  "journey cannot be opened anywhere in the app — the same failure that once hid KMB's",
  "special departures.",
  "",
  `| Minibus catalogue rows, Outbound / Inbound | ${catalogueDirections.O} / ${catalogueDirections.I} |`,
  `| Two-way routes with both directions openable | ${twoWayRoutes.length - twoWayIncomplete.length} of ${twoWayRoutes.length} |`,
  "",
  "| folded away | count |",
  "|---|---|",
  `| **Return direction of a route** (the other end of a journey we ship) | **${reverseFolded.length}** |`,
  `| Same journey, second registration (a genuine duplicate) | ${sameFolded.length} |`,
  `| Variant with no sibling in the catalogue | ${otherFolded.length} |`,
  "",
  ...(reverseFolded.length > 0
    ? ["Return directions a rider cannot reach:", "", reverseLines, "", `_Showing up to 12 of ${reverseFolded.length}._`, ""]
    : []),
  ...(staleVariants.length > 0 ? ["Route ids the operator has moved on from:", "", staleLines, ""] : []),
  ...(terminusDifferent.length > 0
    ? ["Termini that disagree (the operator's own names include typos like \"Hosptil\"):", "", terminusLines, ""]
    : []),
  "## 3. Stop integrity",
  "",
  "| check | result |",
  "|---|---|",
  `| Stops | ${gmbStops.length} |`,
  `| 8-digit ids | ${badIds.length === 0 ? "all" : `${gmbStops.length - badIds.length} of ${gmbStops.length}`} |`,
  `| Duplicate ids | ${duplicateStopIds.length} |`,
  `| Missing English or Chinese name | ${missingNames.length} |`,
  `| Coordinates outside Hong Kong | ${outsideHk.length} |`,
  `| Zero coordinates | ${zeroCoords.length} |`,
  `| Same name within 5 m (the same kerb twice) | ${coincident.length} |`,
  "",
  "## 4. Live arrivals resolve",
  "",
  `Sampled ${etaRuns.length} minibus stops across the territory and asked \`eta/stop/{id}\` — the`,
  "endpoint the stop screen uses — whether every arriving `(routeId, routeSeq)` maps back to a",
  "route number.",
  "",
  ...(etaUnavailable
    ? [`**Skipped.** ${etaUnavailable}`]
    : ["| stop | arrivals | unresolved |", "|---|---|---|", etaLines]),
  "",
  "## 5. Route stop lists",
  "",
  `Sampled ${sequenceRuns.length} variants and asked \`route-stop/{routeId}/{routeSeq}\` — what the route`,
  "screen renders — whether the stop ids are ones the directory knows.",
  "",
  "| route | stops | unknown stop ids |",
  "|---|---|---|",
  sequenceRuns
    .map((r) => `| ${r.variant.code} ${r.variant.routeId}/${r.variant.routeSeq} | ${r.stops} | ${r.unknown} |`)
    .join("\n"),
  "",
  "## 6. Fares",
  "",
  ...fareLines,
  "",
  "## Notes for whoever fixes this",
  "",
  problems.length === 0 ? `${fixNote}

Nothing is blocking.` : fixNote,
  "",
].join("\n");

mkdirSync(dirname(REPORT), { recursive: true });
writeFileSync(REPORT, md);

console.log(`GMB stops ${gmbStops.length}, variants ${variants.length}, catalogue rows ${catalogue.length}`);
console.log(`published directions ${published.size} across ${publishedRouteIds.size} route ids`);
console.log(
  `missing ${missing.length}, unknown ${unknown.length} (${rekeyed.length} re-keyed), code mismatch ${codeMismatch.length}, ` +
    `termini exact ${terminus.exact} / descriptor ${terminus.descriptor} / different ${terminus.different}`,
);
console.log(`folded: reverse ${reverseFolded.length}, same journey ${sameFolded.length}, other ${otherFolded.length}`);
console.log(`stops: bad ids ${badIds.length}, dupes ${duplicateStopIds.length}, outside HK ${outsideHk.length}, coincident ${coincident.length}`);
console.log(`eta sample: ${etaRuns.map((r) => `${r.stop.id} ${r.rows - r.unresolved}/${r.rows}`).join(", ")}`);
const fareSummary = JSON.parse(readFileSync(FARES_FILE, "utf8"));
const stopFareSummary = existsSync(GMB_STOP_FARES_FILE)
  ? JSON.parse(readFileSync(GMB_STOP_FARES_FILE, "utf8"))
  : { fares: {} };
console.log(
  `fares: ${Object.keys(fareSummary.flat ?? {}).length} flat per-stop, ` +
    `${Object.keys(stopFareSummary.fares ?? {}).length} mapped sectional routes`,
);
console.log(`report: ${REPORT}`);
if (problems.length > 0) {
  console.log(`\nPROBLEMS:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exitCode = 1;
}
