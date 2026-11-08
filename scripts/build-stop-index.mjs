#!/usr/bin/env node
/**
 * Build the local stop index.
 *
 * "Nearby stops" is not an API in Hong Kong — you must hold the full stop
 * directory locally and query it spatially. This script produces ONE compact file
 * that the browser (and later the Tauri widget / native widget) can load once and
 * cache in IndexedDB.
 *
 * Sources, and why each one is handled differently:
 *
 *   KMB/LWB  data.etabus.gov.hk/v1/transport/kmb/stop
 *            Bulk, CORS-enabled, 1.2 MB, ~6.8k stops. Easy path.
 *
 *   GMB      static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json
 *            20 MB GeoJSON, one Point feature PER ROUTE-STOP (13k features). It is
 *            gold: stop ids match the GMB ETA API exactly, and it also gives us the
 *            (routeId, routeSeq) -> route code + destination catalogue that the
 *            GMB ETA feed omits. Two gotchas: it starts with a UTF-8 BOM, and each
 *            stop repeats once per route, so it must be deduped.
 *
 *   CTB      NO bulk stop endpoint (GET /stop returns HTTP 422). The only way is to
 *            enumerate every route x direction, collect stop ids, then fetch each
 *            stop. ~1k + ~2.5k requests => slow, so it is opt-in (--include-ctb)
 *            and resumable via the on-disk cache. NOTE: the stop ids in TD's
 *            JSON_BUS.json are a DIFFERENT id space and must NOT be used to query
 *            the Citybus ETA API.
 *
 * The route catalogue (for searching by bus number) comes from two cheap calls —
 * KMB's route list and Citybus's route list — plus the GMB variants already parsed out
 * of the GeoJSON, so `--routes-only` refreshes it in seconds without touching stops.
 *
 * Usage:
 *   node scripts/build-stop-index.mjs
 *   node scripts/build-stop-index.mjs --include-ctb
 *   node scripts/build-stop-index.mjs --include-ctb --ctb-limit=50   (smoke test)
 *   node scripts/build-stop-index.mjs --routes-only                  (catalogue refresh)
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readJourneyLabels, readRunnings } from "./lib/ctb-census.mjs";
import {
  citybusRemark,
  refineEnglishLabel,
  refineMinibusDescription,
  tidyChineseLabel,
} from "./lib/journey-labels.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_DIR = join(ROOT, ".cache", "td");
const OUT_FILE = join(ROOT, "data", "stops.index.json");
/**
 * The route catalogue lives in its own file.
 *
 * It is only needed for search, not for the first screen, and it is ~0.4 MB against the
 * directory's 3.2 MB — so the app loads it in the background after the stops render.
 */
const ROUTES_FILE = join(ROOT, "data", "routes.index.json");

const TD_GMB = "https://static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json";
/** When TD's minibus routes-and-fares file was last read, for the catalogue's provenance. */
let tdBuiltAt = null;
const GMB_BASE = "https://data.etagmb.gov.hk";
const KMB_STOP = "https://data.etabus.gov.hk/v1/transport/kmb/stop";
const KMB_ROUTES = "https://data.etabus.gov.hk/v1/transport/kmb/route/";
const CTB_BASE = "https://rt.data.gov.hk/v2/transport/citybus";
const NLB_BASE = "https://rt.data.gov.hk/v2/transport/nlb";

const opts = {
  includeCtb: process.argv.includes("--include-ctb"),
  routesOnly: process.argv.includes("--routes-only"),
  gmbOnly: process.argv.includes("--gmb-only"),
  ctbLimit: Number(argValue("--ctb-limit") ?? Infinity),
  concurrency: Number(argValue("--concurrency") ?? 3),
};

function argValue(flag) {
  const hit = process.argv.find((a) => a.startsWith(`${flag}=`));
  return hit ? hit.slice(flag.length + 1) : undefined;
}

/* ------------------------------------------------------------------ helpers -- */

async function fetchJson(url, { retries = 3, timeoutMs = 20000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1" },
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      // 403 is NOT "no such stop" — it means we got blocked (CloudFront WAF) for
      // hammering the endpoint. Failing loudly beats silently dropping stops.
      if (res.status === 403) {
        throw new Error(
          "HTTP 403 from upstream — you have been rate limited / blocked. " +
            "Stop, wait (hours), and re-run with lower --concurrency. " +
            "Cached responses under .cache/ctb-http are reused, so progress is kept.",
        );
      }
      if (!res.ok) return null; // 404/422 => "no such route/stop", not an error
      // Strip the optional UTF-8 BOM: TD files ship one and JSON.parse chokes.
      const text = (await res.text()).replace(/^\uFEFF/, "");
      return JSON.parse(text);
    } catch (err) {
      if (attempt >= retries) throw new Error(`${url} failed: ${err.message}`);
      await new Promise((r) => setTimeout(r, 400 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Download once, reuse forever. TD's 20 MB file should not be refetched often. */
async function cachedDownload(url) {
  await mkdir(CACHE_DIR, { recursive: true });
  const name = url.split("/").pop();
  const file = join(CACHE_DIR, name);
  if (existsSync(file)) {
    const ageDays = (Date.now() - (await import("node:fs")).statSync(file).mtimeMs) / 86_400_000;
    if (ageDays < 30) return JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  }
  console.log(`  downloading ${url} …`);
  const res = await fetch(url, { headers: { "user-agent": "hkbus-eta-widget/0.1" } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const text = (await res.text()).replace(/^\uFEFF/, "");
  await writeFile(file, text);
  return JSON.parse(text);
}

/**
 * Per-request disk cache, so an interrupted Citybus sweep resumes where it stopped
 * instead of re-hitting ~3,400 endpoints. Keyed by sanitized URL.
 */
const CTB_HTTP_DIR = join(ROOT, ".cache", "ctb-http");
const ctbMemo = new Map();

/**
 * Politeness delay. The Citybus endpoints sit behind CloudFront and will start
 * returning 403 to a whole IP if you sweep thousands of requests too fast — which
 * is exactly what happened once during development. Default to a gentle pace.
 */
const PACING_MS = Number(argValue("--pacing-ms") ?? 120);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One HTTP GET, kept on disk between runs.
 *
 * `usable` is what makes the cache safe to keep: an answer that is empty is not a slow answer
 * worth trusting, it is usually the wrong endpoint, and writing it to disk would make every
 * later run agree with the mistake. Such a payload is neither read back nor stored.
 */
async function fetchCached(url, usable = () => true) {
  if (ctbMemo.has(url)) return ctbMemo.get(url);
  await mkdir(CTB_HTTP_DIR, { recursive: true });
  const file = join(CTB_HTTP_DIR, url.replace(/[^a-zA-Z0-9._-]/g, "_") + ".json");
  if (existsSync(file)) {
    const cached = JSON.parse(await readFile(file, "utf8"));
    if (usable(cached)) {
      ctbMemo.set(url, cached);
      return cached;
    }
  }
  await sleep(PACING_MS + Math.random() * PACING_MS);
  const payload = await fetchJson(url, { retries: 4 });
  if (payload !== null && usable(payload)) await writeFile(file, JSON.stringify(payload));
  ctbMemo.set(url, payload);
  return payload;
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

const compactNames = (en, tc, sc) => [en ?? "", tc ?? "", sc ?? ""];

/* ------------------------------------------------------------------ sources -- */

async function buildKmb() {
  console.log("KMB: bulk stop directory");
  const payload = await fetchJson(KMB_STOP);
  const stops = payload.data.map((s) => ({
    o: "KMB",
    id: s.stop,
    n: compactNames(s.name_en, s.name_tc, s.name_sc),
    lat: Number(s.lat),
    lng: Number(s.long),
  }));
  console.log(`  ${stops.length} stops`);
  return { stops, routes: [] };
}

/**
 * Minibus terminus names sometimes carry an operator remark mid-string
 * ("Wong Chuk Hang Station Please inquire with the operator about …"). The remark is
 * shown as a remark elsewhere; in a one-line destination it is noise.
 *
 * TD does not always put a space before the sentence, which is how "Pok Fu Lam Gardens
 * Special Departure**Please** inquire …" ended up as a destination in the app. The
 * separator is therefore optional, and a duplicated "CIRCULAR" left behind by the same
 * concatenation is collapsed.
 */
function stripTerminusRemark(value) {
  return value
    .replace(/\s*Please (inquire|contact|call)[\s\S]*$/i, "")
    .replace(/\)?\s*CIRCULAR\s*$/i, (match) => (match.startsWith(")") ? ")" : ""))
    .replace(/\s{2,}/g, " ")
    .trim();
}

const terminusNames = (en, tc, sc) => {
  const tuple = compactNames(en, tc, sc);
  return [stripTerminusRemark(tuple[0]), stripTerminusRemark(tuple[1]), stripTerminusRemark(tuple[2])];
};

/** Metres between two {lat,lng} points — only used to recognise a return journey. */
function metresBetween(a, b) {
  const meanLat = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const dy = (a.lat - b.lat) * 111_320;
  const dx = (a.lng - b.lng) * 111_320 * Math.cos(meanLat);
  return Math.hypot(dy, dx);
}

/**
 * Is `b` the same journey as `a`, run the other way?
 *
 * Minibus routes are published twice — `route_seq` 1 one way, 2 back — but both rows carry
 * the *same* route-level termini, so the two directions are indistinguishable from the
 * names alone. The stop sequence is not: the return trip starts where the outbound one
 * ends. The tolerance is loose because the two kerbs of a terminus can be a few hundred
 * metres apart on a loop, and only the two ends are compared, so nothing in between is
 * allowed to shift the answer.
 */
function isReturnJourney(outbound, inbound) {
  if (outbound.length < 2 || inbound.length < 2) return false;
  return (
    metresBetween(outbound[0], inbound[inbound.length - 1]) <= 800 &&
    metresBetween(outbound[outbound.length - 1], inbound[0]) <= 800
  );
}

/**
 * New Lantao Bus.
 *
 * NLB's data is shaped differently from the other three in one way that decides everything
 * else: **a direction is a separate `routeId`, not a property of a route**. "11" is four
 * journeys (Tai O → Tung Chung, Tai O from Shui Hau → Tung Chung, Tung Chung → Tai O, Tai O
 * from Sha Tsui → Tung Chung), and "3M" is three. Its real-time feed therefore publishes no
 * bound at all — `dir` is null on every row — and its stop ids are shared between the two
 * directions of one number (98 of its 332 stops are called at by both).
 *
 * So the build does two things the runtime cannot: it turns each routeId into a bound, by
 * comparing that journey's own termini with the number's first journey, and it records which
 * journeys call at which stop, so a pole knows what it can be asked for.
 *
 * Fares arrive per stop with the stop list (`fare`, and a dearer `fareHoliday` on the routes
 * that charge one), which is richer than anything the other three publish — see
 * `buildNlbFares`. They are recorded here and priced in the routes catalogue.
 */
async function buildNlb() {
  console.log("NLB: route list, then one stop list per journey");
  const list = await fetchJson(`${NLB_BASE}/route.php?action=list`);
  const routes = list.routes ?? [];

  /** The endpoints each number publishes, so a bound can be derived from them. */
  const ends = new Map();
  for (const route of routes) {
    const [orig, dest] = String(route.routeName_e ?? "").split(" > ");
    ends.set(route.routeId, { orig: (orig ?? "").trim(), dest: (dest ?? "").trim() });
  }
  const firstOf = new Map();
  for (const route of [...routes].sort((a, b) => a.routeId - b.routeId)) {
    if (!firstOf.has(route.routeNo)) firstOf.set(route.routeNo, route.routeId);
  }
  /**
   * Which way a journey runs.
   *
   * The number's lowest routeId sets the orientation, and every other journey is outbound if
   * it ends where that one ends, inbound if it ends where that one starts. A short-working of
   * the same direction ("Tong Fuk (from Shui Hau) > Mui Wo Ferry Pier") ends at the same
   * terminus, so it lands on the same bound — which is what a rider would say.
   */
  const boundOf = (route) => {
    const first = ends.get(firstOf.get(route.routeNo));
    const mine = ends.get(route.routeId);
    if (!first || !mine) return "O";
    if (mine.dest === first.dest) return "O";
    if (mine.dest === first.orig) return "I";
    if (mine.orig === first.dest) return "I";
    return "O";
  };

  const stops = new Map();
  const journeys = [];
  const stopRoutes = new Map();
  /** Keyed `NLB:number:bound` — the key the app's fare table asks for. */
  const fareBook = new Map();
  let unpaired = 0;

  const lists = await pool(routes, opts.concurrency, async (route) => {
    const url = `${NLB_BASE}/stop.php?action=list&routeId=${route.routeId}`;
    const payload = await fetchCached(url, (body) => Array.isArray(body?.stops) && body.stops.length > 0);
    const rows = payload?.stops ?? [];
    // Every published NLB journey runs: a stop list that comes back empty is a broken answer,
    // not a route with no stops. Refuse it rather than writing a route whose screen draws
    // nothing — this is how v1's `stop.php` going quiet showed up.
    if (rows.length === 0) {
      throw new Error(`NLB answered no stops for routeId ${route.routeId} (${route.routeNo}) — ${url}`);
    }
    return { route, rows };
  });

  for (const { route, rows } of lists) {
    const [origEn, destEn] = [ends.get(route.routeId)?.orig ?? "", ends.get(route.routeId)?.dest ?? ""];
    const [origTc, destTc] = String(route.routeName_c ?? "")
      .split(" > ")
      .map((part) => part.trim());
    const [origSc, destSc] = String(route.routeName_s ?? "")
      .split(" > ")
      .map((part) => part.trim());
    const bound = boundOf(route);
    // A journey whose destination is neither end of the number's first journey: a one-way
    // working (36M, 36X) that ends somewhere the number's other journeys never do. It keeps the
    // outbound letter it was derived with, and is counted so the log says how many there are.
    if (bound === "O" && ends.get(firstOf.get(route.routeNo))?.dest !== destEn) unpaired += 1;

    /*
     * Where this journey starts and ends.
     *
     * NLB's feed publishes no sequence, so the only way to know that a bus *finishes* at a pole
     * — and therefore that its row there is not one you can board — is the stop list itself.
     * The pair also keeps circulars honest: a loop whose first and last stop are the same place
     * both starts and ends there, and its row is a departure.
     */
    const firstStopId = rows.length > 0 ? String(rows[0].stopId) : null;
    const lastStopId = rows.length > 0 ? String(rows[rows.length - 1].stopId) : null;

    journeys.push({
      routeId: route.routeId,
      code: route.routeNo,
      dir: bound,
      orig: compactNames(origEn, origTc, origSc),
      dest: compactNames(destEn, destTc, destSc),
      ...(firstStopId ? { first: firstStopId } : {}),
      ...(lastStopId ? { last: lastStopId } : {}),
      ...(route.overnightRoute ? { night: 1 } : {}),
      ...(route.specialRoute ? { special: 1 } : {}),
    });

    const table = { full: 0, cheap: {}, noboard: [] };
    rows.forEach((row, index) => {
      const id = String(row.stopId);
      if (!stops.has(id)) {
        stops.set(id, {
          o: "NLB",
          id,
          n: compactNames(
            String(row.stopName_e ?? "").trim(),
            String(row.stopName_c ?? "").trim(),
            String(row.stopName_s ?? "").trim(),
          ),
          lat: Number(row.latitude),
          lng: Number(row.longitude),
        });
      }
      const list = stopRoutes.get(id) ?? [];
      if (!list.includes(route.routeId)) list.push(route.routeId);
      stopRoutes.set(id, list);

      const fare = Number(row.fare);
      const holiday = Number(row.fareHoliday);
      if (Number.isFinite(fare) && fare > 0) {
        table.cheap[id] = fare;
        table.holiday ??= {};
        if (Number.isFinite(holiday) && holiday > 0) table.holiday[id] = holiday;
      } else if (index === rows.length - 1) {
        // The last stop sells nothing — the bus sets down and goes back out of service. A zero
        // anywhere *else* is a gap in the price list, not a closed kerb: several journeys have
        // no weekday fare at their own origin and a perfectly good holiday one.
        table.noboard.push(id);
      }
    });
    const key = `NLB:${route.routeNo}:${bound}`;
    const merged = fareBook.get(key) ?? { full: 0, cheap: {}, holiday: {}, noboard: [], closed: new Set() };
    for (const [id, fare] of Object.entries(table.cheap)) {
      if (merged.cheap[id] === undefined || fare < merged.cheap[id]) merged.cheap[id] = fare;
      const holiday = table.holiday?.[id];
      if (Number.isFinite(holiday) && holiday > 0 && merged.holiday[id] === undefined) merged.holiday[id] = holiday;
    }
    for (const id of table.noboard) merged.closed.add(id);
    merged.full = Math.max(merged.full, ...Object.values(table.cheap).filter((n) => n > 0), 0);
    fareBook.set(key, merged);
  }

  const stopList = [...stops.values()].filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  console.log(
    `  ${journeys.length} journeys (${new Set(journeys.map((j) => j.code)).size} numbers), ` +
      `${stopList.length} stops, ${stopRoutes.size} of them with journeys, ${unpaired} bound(s) left outbound by default`,
  );
  /*
   * The table the app reads.
   *
   * One table per (number, bound), because that is the key the fare lookup asks for — the four
   * journey ids of "11" collapse into the two bounds a rider can be waiting for. A stop keeps
   * the cheapest boarding fare any journey of that bound charges there, and a stop only counts
   * as closed to boarding when **every** journey says so; one journey pricing a kerb is proof
   * that a ticket can be bought at it.
   */
  const stopFares = {};
  let unpricedJourneys = 0;
  for (const [key, table] of fareBook) {
    // A bound with no weekday fare anywhere is a journey the operator has not priced yet
    // (1R's Hung Hom stops publish a holiday fare only). Writing a table with `full: 0` would
    // tell the app that boarding costs nothing; leaving it out says "no price known".
    if (!(table.full > 0)) {
      unpricedJourneys += 1;
      continue;
    }
    const noboard = [...table.closed].filter((id) => table.cheap[id] === undefined);
    // A fare equal to the full fare is not a discount. Two journeys of one bound can charge
    // different full fares — the inbound "11" is priced from Tai O on one run and from Tung
    // Chung on another — so the merge takes the highest, and every stop now worth that highest
    // must stop being listed as cheaper than it.
    const cheap = Object.fromEntries(
      Object.entries(table.cheap).filter(([, fare]) => fare < table.full),
    );
    stopFares[key] = {
      full: table.full,
      ...(Object.keys(cheap).length ? { cheap } : {}),
      ...(Object.keys(table.holiday).length ? { holiday: table.holiday } : {}),
      ...(noboard.length ? { noboard } : {}),
    };
  }

  if (unpricedJourneys > 0) {
    console.log(`  ${unpricedJourneys} bound(s) carry no weekday fare at all and were left unpriced`);
  }

  return {
    stops: stopList,
    journeys,
    // A key of its own: Citybus's `stopRoutes` is a different map (stop -> {route, dir} pairs)
    // and the two must not be merged, which is exactly what a shared name would do.
    nlbStopRoutes: Object.fromEntries(stopRoutes),
    nlbStopFares: stopFares,
  };
}

async function buildGmb() {
  console.log("GMB: TD routes-fares GeoJSON (one Point per route-stop)");
  const geo = await cachedDownload(TD_GMB);
  /* The publication this run read: the file's own `lastUpdateDate` is per row, so the
     dataset's freshness is its download time plus the newest row. */
  tdBuiltAt = new Date().toISOString();
  const seen = new Map();
  const routes = new Map();
  /** Ordered stops per variant, kept only to work out which way each variant runs. */
  const sequences = new Map();

  for (const feature of geo.features) {
    const p = feature.properties;
    const coords = feature.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const [lng, lat] = coords;
    const id = String(p.stopId);

    if (!seen.has(id)) {
      seen.set(id, {
        o: "GMB",
        id,
        n: compactNames(p.stopNameE, p.stopNameC, p.stopNameS),
        lat,
        lng,
      });
    }

    // The ETA feed only knows (routeId, routeSeq) — this catalogue is how the UI
    // turns those numbers back into "1" / "中環".
    const key = `${p.routeId}:${p.routeSeq}`;
    if (!routes.has(key)) {
      routes.set(key, {
        routeId: p.routeId,
        routeSeq: p.routeSeq,
        region: p.district,
        code: p.routeNameE,
        // Both termini: the ETA feed knows only (routeId, routeSeq), so this catalogue is
        // the only place a minibus route can get a "from … to …" label.
        orig: terminusNames(p.locStartNameE, p.locStartNameC, p.locStartNameS),
        dest: terminusNames(p.locEndNameE, p.locEndNameC, p.locEndNameS),
        // The published full fare. TD is the only source that carries it, and this file is
        // already downloaded for the stops, so it costs nothing to keep. (No equivalent
        // exists for the franchised buses: their feeds publish no fare and the TD fare
        // files for them are not served.)
        ...(Number.isFinite(Number(p.fullFare)) && Number(p.fullFare) > 0
          ? { fare: Number(p.fullFare) }
          : {}),
      });
    }
    const sequence = sequences.get(key) ?? [];
    sequence.push({ seq: Number(p.stopSeq) || 0, lat, lng });
    sequences.set(key, sequence);
  }

  /*
   * Which way does each variant run?
   *
   * `route_seq` is not a service variant — it is the direction: 1 runs one way, 2 runs back,
   * and both rows are labelled with the same termini, because TD names the *route*, not the
   * bound. Left at that, the build marked everything "O" and the de-duplication step then
   * folded each route's return trip into its outbound trip, so half of every two-way minibus
   * route could not be opened at all.
   *
   * The stop sequence settles it: compare the ends. A variant that runs the same journey
   * backwards is direction "I" and gets its termini the right way round; anything else (a
   * genuinely different service under the same number) keeps its own names.
   */
  const byRoute = new Map();
  for (const route of routes.values()) {
    const list = byRoute.get(route.routeId) ?? [];
    list.push(route);
    byRoute.set(route.routeId, list);
  }

  let returnDirections = 0;
  for (const list of byRoute.values()) {
    if (list.length < 2) {
      list[0].dir = "O";
      continue;
    }
    // Oldest sequence first: it is the one whose termini are already the right way round.
    list.sort((a, b) => a.routeSeq - b.routeSeq);
    const outbound = [...(sequences.get(`${list[0].routeId}:${list[0].routeSeq}`) ?? [])].sort(
      (a, b) => a.seq - b.seq,
    );
    for (const route of list) {
      const stops = [...(sequences.get(`${route.routeId}:${route.routeSeq}`) ?? [])].sort(
        (a, b) => a.seq - b.seq,
      );
      if (route !== list[0] && isReturnJourney(outbound, stops)) {
        route.dir = "I";
        const orig = route.orig;
        route.orig = route.dest;
        route.dest = orig;
        returnDirections += 1;
      } else {
        route.dir = "O";
      }
    }
  }

  console.log(
    `  ${seen.size} unique stops, ${routes.size} route variants (${returnDirections} return directions)`,
  );

  await applyGmbOperatorNames(routes);

  return { stops: [...seen.values()], routes: [...routes.values()] };
}

/**
 * Replace TD's terminus names with the operator's own.
 *
 * TD's minibus GeoJSON glues three things into one string: the terminus, the variant
 * description, and sometimes a fare notice — "Queen Mary Hospital (Circular) Busy
 * HourPlease inquire with the operator about the payment arrangement…". 160 of the ~2,300
 * catalogue name strings therefore read as places when they are a place plus a note, and the
 * app printed them as destinations ("54 to Queen Mary Hospital (Circular) Busy Hour").
 *
 * The operator's own route record splits them properly: each direction has an `orig_en` and
 * `dest_en`, and the route has a `description_en` ("Busy Hour", "Normal Route", "Special
 * Service (Omit Yat Chee Villas)"). One request per (region, code) — 573 of them, cached on
 * disk — answers every variant of that code, both directions included.
 *
 * A variant the operator does not list keeps TD's name rather than losing one.
 */
async function applyGmbOperatorNames(routes) {
  const codes = new Map();
  for (const route of routes.values()) {
    codes.set(`${route.region}|${route.code}`, { region: route.region, code: route.code });
  }
  console.log(`  operator route records: ${codes.size} (region, code) pairs`);

  /** route_id -> the operator's record for it. */
  const byRouteId = new Map();
  let failed = 0;
  let blocked = 0;
  await pool([...codes.values()], opts.concurrency, async ({ region, code }) => {
    // CloudFront starts answering 403 to this IP after a few hundred requests. That is a
    // reason to stop asking, not a reason to fail a build: the codes already cached keep
    // their operator names, the rest keep TD's, and re-running later picks up where this
    // stopped because every answer is cached on disk.
    if (blocked > 5) return;
    let payload;
    try {
      payload = await fetchCached(`${GMB_BASE}/route/${region}/${encodeURIComponent(code)}`);
    } catch (error) {
      if (/HTTP 403/.test(String(error.message))) {
        blocked += 1;
        return;
      }
      throw error;
    }
    if (!payload) {
      failed += 1;
      return;
    }
    for (const record of payload.data ?? []) {
      byRouteId.set(Number(record.route_id), record);
    }
  });
  if (blocked > 0) {
    console.log(
      `  ${blocked} code(s) refused with HTTP 403 — cached answers were used, the rest keep TD names. ` +
        `Re-run later to finish them.`,
    );
  }

  let renamed = 0;
  let described = 0;
  let unmatched = 0;
  for (const route of routes.values()) {
    const record = byRouteId.get(route.routeId);
    if (!record) {
      unmatched += 1;
      continue;
    }
    const direction = (record.directions ?? []).find(
      (d) => Number(d.route_seq) === Number(route.routeSeq),
    );
    if (direction && (direction.orig_en || direction.orig_tc)) {
      route.orig = terminusNames(direction.orig_en, direction.orig_tc, direction.orig_sc);
      route.dest = terminusNames(direction.dest_en, direction.dest_tc, direction.dest_sc);
      renamed += 1;
    }
    const description = terminusNames(
      record.description_en,
      record.description_tc,
      record.description_sc,
    );
    if (description[0] || description[1]) {
      route.desc = description;
      described += 1;
    }
  }
  console.log(
    `  names from the operator: ${renamed}/${routes.size} variants, ` +
      `${described} with a description, ${unmatched} unmatched ids, ${failed} failed batches`,
  );
}

/**
 * Citybus: enumerate routes x directions, dedupe stop ids, fetch each stop.
 * Expensive but a one-off; the output is what makes CTB usable in a "nearby" UI.
 */
async function buildCtb() {
  console.log("CTB: enumerating routes (no bulk stop endpoint exists)");
  const routePayload = await fetchCached(`${CTB_BASE}/route/CTB`);
  const routeCodes = routePayload.data
    .map((r) => r.route)
    .filter((r, i, all) => all.indexOf(r) === i)
    .slice(0, opts.ctbLimit);

  // One entry per route code: the terminus names shown on the line row.
  const routes = routePayload.data.map((r) => ({
    code: r.route,
    orig: [r.orig_en ?? "", r.orig_tc ?? "", r.orig_sc ?? ""],
    dest: [r.dest_en ?? "", r.dest_tc ?? "", r.dest_sc ?? ""],
  }));
  console.log(`  ${routeCodes.length} route codes`);

  const combos = routeCodes.flatMap((route) =>
    ["inbound", "outbound"].map((dir) => ({ route, dir })),
  );

  const stopIds = new Set();
  // Citybus has no "all routes at this stop" call, so the app needs a reverse
  // index to know which (route, direction) pairs to fan out for a nearby stop.
  const stopRoutes = new Map();
  let done = 0;
  await pool(combos, opts.concurrency, async ({ route, dir }) => {
    const payload = await fetchCached(`${CTB_BASE}/route-stop/CTB/${route}/${dir}`);
    for (const row of payload?.data ?? []) {
      stopIds.add(row.stop);
      const list = stopRoutes.get(row.stop) ?? [];
      // Use the payload's own direction letter, not the one we requested.
      if (!list.some((r) => r.route === row.route && r.dir === row.dir)) {
        list.push({ route: row.route, dir: row.dir });
      }
      stopRoutes.set(row.stop, list);
    }
    if (++done % 100 === 0) console.log(`  ${done}/${combos.length} route-directions`);
  });

  const ids = [...stopIds];
  console.log(`  ${ids.length} unique stops; fetching details…`);

  let fetched = 0;
  const stops = [];
  await pool(ids, opts.concurrency, async (id) => {
    const payload = await fetchCached(`${CTB_BASE}/stop/${id}`);
    const d = payload?.data;
    // Unknown ids come back as `data: {}` with HTTP 200 — guard against that.
    if (d?.stop) {
      stops.push({
        o: "CTB",
        id: d.stop,
        n: compactNames(d.name_en, d.name_tc, d.name_sc),
        lat: Number(d.lat),
        lng: Number(d.long),
      });
    }
    if (++fetched % 200 === 0) console.log(`  ${fetched}/${ids.length} stops`);
  });

  console.log(`  ${stops.length} stops resolved, ${stopRoutes.size} with route relations`);
  return { stops, routes, ctbRoutes: routes, stopRoutes: Object.fromEntries(stopRoutes) };
}

/* ------------------------------------------------------- route catalogue ----- */

/**
 * One flat catalogue entry per (operator, route code, direction).
 *
 * The stop index answers "where am I?"; this answers "where does 5C go and where does
 * it stop?". Codes are not globally unique — KMB, Citybus and the minibuses reuse "1",
 * "5C", "69" — so the operator and direction are part of every entry.
 */
/**
 * Which bounds a Citybus code actually publishes.
 *
 * Citybus's route list gives one row per code, so the catalogue used to manufacture the
 * reverse direction by swapping the termini. That is right for the 293 codes that run both
 * ways and wrong for the 105 that do not: a circular (12A, 388, S1) and a one-way working
 * (1P, 23X, 101R) publish a single bound, and `route-stop/…/inbound` answers with an empty
 * list. The row was real in the catalogue and unreachable on the screen — a direction switch
 * that opens an empty route. Citybus publishes no "this is circular" field, but its
 * route-stop rows carry the bound they belong to (`dir`), so the reverse index built from
 * them is the evidence: a bound with no stop row is a bound that does not exist.
 */
function publishedCtbDirs(stopRoutes) {
  const out = new Map();
  for (const pairs of Object.values(stopRoutes ?? {})) {
    for (const pair of pairs) {
      if (!pair?.route || !pair.dir) continue;
      const set = out.get(pair.route) ?? new Set();
      set.add(pair.dir);
      out.set(pair.route, set);
    }
  }
  return out;
}

async function buildRouteCatalogue(stopRoutes) {
  console.log("Routes: KMB + Citybus route lists");
  const [kmb, ctb] = await Promise.all([
    fetchJson(KMB_ROUTES),
    fetchJson(`${CTB_BASE}/route/CTB`),
  ]);

  const kmbRoutes = kmb.data.map((r) => ({
    o: "KMB",
    code: r.route,
    dir: r.bound === "I" ? "I" : "O",
    st: Number(r.service_type) || 1,
    orig: compactNames(r.orig_en, r.orig_tc, r.orig_sc),
    dest: compactNames(r.dest_en, r.dest_tc, r.dest_sc),
  }));

  // Citybus publishes one row per code with a single orig/dest pair, and the reverse
  // direction is that pair swapped — but only where the operator actually runs it. A bound
  // it does not publish gets no row: see `publishedCtbDirs`.
  const bounds = publishedCtbDirs(stopRoutes);
  const unpublished = [];
  const ctbRoutes = ctb.data.flatMap((r) => {
    const dirs = [...(bounds.get(r.route) ?? [])].sort();
    if (dirs.length === 0) {
      unpublished.push(r.route);
      return [];
    }
    return dirs.map((dir) => {
      const forward = dir !== "I";
      return {
        o: "CTB",
        code: r.route,
        dir,
        orig: compactNames(
          ...(forward ? [r.orig_en, r.orig_tc, r.orig_sc] : [r.dest_en, r.dest_tc, r.dest_sc]),
        ),
        dest: compactNames(
          ...(forward ? [r.dest_en, r.dest_tc, r.dest_sc] : [r.orig_en, r.orig_tc, r.orig_sc]),
        ),
      };
    });
  });
  if (unpublished.length > 0) {
    console.log(
      `  ${unpublished.length} Citybus codes publish no stop list and were left out: ${unpublished.join(", ")}`,
    );
  }

  console.log(`  ${kmbRoutes.length} KMB, ${ctbRoutes.length} Citybus entries`);
  return [...kmbRoutes, ...ctbRoutes];
}

/**
 * Collapse variants that would read identically in a search result.
 *
 * KMB splits some numbers by `service_type` (1 = ordinary, 2+ = short-workings and special
 * departures) and publishes the special ones with the same terminus. Those are *not*
 * duplicates: the app labels them and lets a rider pick between them, and each has its own
 * stop sequence, so every service type is kept. What is still collapsed is a genuine
 * repeat of the same service: the minibus feed lists one code under several routeSeq
 * values whose names are identical, and those stay one row (the lowest routeSeq wins).
 */
/**
 * The catalogue rows of the NLB journeys.
 *
 * One row per (number, bound, termini): the four journey ids of "11" are three outbound runs
 * and one inbound, and two of the outbound ones share termini, so `dedupeRoutes` folds them.
 * The variant that is left over is a short-working, which is a journey rather than a line: it
 * reaches the screen through its routeId, not through a catalogue row of its own.
 */
function nlbRouteRows(journeys) {
  return journeys.map((j) => ({
    o: "NLB",
    code: j.code,
    dir: j.dir,
    // The journey id, because NLB's stop list is published per journey and its API accepts
    // nothing else. `dedupeRoutes` keeps whichever row it kept, and every one of them names a
    // real stop list for that bound. (`rid` is the catalogue's field name for `routeId`, the
    // same one the minibuses use.)
    rid: j.routeId,
    orig: j.orig,
    dest: j.dest,
  }));
}

function dedupeRoutes(routes) {
  const seen = new Map();
  for (const r of routes) {
    // Minibus routes are identified by (routeId, routeSeq): several services can share a
    // number, a terminus pair and now even a direction, and folding them away made whole
    // journeys unreachable. For everyone else the number, bound, service type and
    // destination still identify a row.
    const identity = r.rid ? `${r.rid}:${r.rseq ?? ""}` : "";
    const key = [r.o, r.code, r.dir, r.st ?? "", r.v ?? "", r.dest[0] ?? "", identity].join(
      "\u0000",
    );
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, r);
      continue;
    }
    const rank = (x) => (x.st ?? 1) * 1000 + (x.rseq ?? 1);
    if (rank(r) < rank(prev)) seen.set(key, r);
  }
  return [...seen.values()];
}

/**
 * Green minibus catalogue.
 *
 * `routeSeq` is the direction (`buildGmb` works out which way each variant runs from its
 * stop sequence), so a two-way minibus route is two rows that can be told apart. `rid`/`rseq`
 * are kept because a route's stop sequence can only be fetched with them.
 */
/**
 * "Normal Route" / "Normal Schedule" are the operator's words for *not* being a variant.
 * Two runs of 54 end at the same place; labelling one of them "Normal Route" tells a rider
 * nothing, and on a phone the label costs a line of the terminus. Dropped once, here, so
 * every consumer of the index agrees.
 */
function withoutNormalDescriptions(routes) {
  return routes.map((r) => (r.desc && /^normal/i.test(r.desc[0]) ? { ...r, desc: undefined } : r));
}

function gmbCatalogue(gmbRoutes) {
  return gmbRoutes.map((r) => ({
    o: "GMB",
    code: r.code,
    dir: r.dir ?? "O",
    rid: r.routeId,
    rseq: r.routeSeq,
    orig: r.orig ?? ["", "", ""],
    dest: r.dest,
    ...(r.fare ? { fare: r.fare } : {}),
    // The operator's own word for this variant ("Busy Hour", "Special Service"), put into one
    // vocabulary: the feed says 短程班次 four different ways in English and 額外班次 three
    // different ways in Chinese, and a rider comparing two minibus rows is comparing labels.
    // Normal runs are left without one, because "Normal Route" adds nothing to a destination.
    ...(r.desc && !/^normal/i.test(r.desc[0]) ? { desc: refineMinibusDescription(r.desc) } : {}),
  }));
}

/* ------------------------------------------------- Citybus variants (operator) -- */

const CTB_VARIANTS_FILE = join(ROOT, "data", "ctb-variants.json");

/**
 * The operator's own list of journeys, from `data/ctb-variants.json`.
 *
 * The desktop route pages gave us variant tables one page at a time, and this file is what the
 * operator's mobile site says directly: every journey of every number, its stops in order, and
 * the fare to board at each. It is a build input rather than a scrape, so a rebuild is
 * reproducible without hitting the network — refresh it with `npm run variants:ctb -- --all`.
 *
 * What it is used for is narrow on purpose: the extra journeys of a number the catalogue
 * already knows, returned in the same `{ ids, f }` shape `ctbSections` uses, so the rows and
 * the fares below take them without a second code path.
 *
 * Three things are deliberately dropped on the way in:
 *
 *   the journey named 正常路線   the ordinary run is the row the catalogue already has; a
 *                               second copy of it, labelled "Alternate", is noise
 *   臨時交通安排 diversions       a temporary diversion expires faster than a build, and the
 *                               device keeps the catalogue until the next one
 *   an exact copy               the same stop sequence we already hold, from either source.
 *                               Comparisons are by sequence, not by overlap: a run that skips
 *                               one kerb in twelve is a journey a rider needs told about, and
 *                               measuring how much road two journeys share would delete it.
 */
function operatorVariantSections(sections, feed = {}) {
  if (!existsSync(CTB_VARIANTS_FILE)) return sections;

  const census = JSON.parse(readFileSync(CTB_VARIANTS_FILE, "utf8"));
  const added = new Map();
  let dropped = { normal: 0, temporary: 0, duplicate: 0, unconfirmed: 0 };
  const temporary = /臨時|改路|改道/;

  /**
   * The same journey, or a different one?
   *
   * Exact sequence, not overlap. An earlier version of this compared stop *sets* at 80% and
   * threw away almost everything the operator publishes: a morning run that skips one kerb on
   * a twelve-stop route is 92% the same and is exactly the thing a rider needs told about.
   * Overlap answers "is this the same road", never "is this the same journey".
   */
  const sameJourney = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

  for (const [code, journeys] of Object.entries(census.numbers ?? {})) {
    if (!Array.isArray(journeys)) continue;
    for (const journey of journeys) {
      if (journey.dir !== "I" && journey.dir !== "O") continue;
      const ids = journey.stops.map((stop) => stop[0]);
      const f = journey.stops.map((stop) => (Number.isFinite(stop[1]) ? stop[1] : 0));
      if (ids.length < 2) continue;
      if (/正常/.test(journey.name)) {
        dropped.normal += 1;
        continue;
      }
      if (temporary.test(journey.name)) {
        dropped.temporary += 1;
        continue;
      }
      const key = `${code}|${journey.dir}`;
      const feedList = feed[key]?.ids;
      const existing = [
        ...(sections[key] ?? []),
        ...(added.get(key) ?? []),
        ...(feedList ? [{ ids: feedList }] : []),
      ];
      if (existing.some((section) => sameJourney(section.ids, ids))) {
        dropped.duplicate += 1;
        continue;
      }
      const list = added.get(key) ?? [];
      list.push({
        ids,
        f,
        // The operator's own name for this journey, in both languages — 「經鶴咀班次」 and
        // "Via Cape D'Aguilar". The English arrives in timetable shorthand ("Sun & PH
        // Routeing (omit Chater Rd)") and the Chinese with a half-width bracket, so both are
        // put into the words a rider reads; see scripts/lib/journey-labels.mjs. Nothing about
        // the journey changes — only how the operator's own sentence is punctuated.
        name: tidyChineseLabel(journey.name),
        nameEn: refineEnglishLabel(journey.nameEn),
        key: journey.key,
      });
      added.set(key, list);
    }
  }

  const merged = { ...sections };
  for (const [key, list] of added) {
    // Deterministic order, so a rebuild numbers the variants the same way.
    list.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    merged[key] = [...(merged[key] ?? []), ...list];
  }

  /*
   * Retire the tables the operator no longer lists.
   *
   * `data/fare-stops.json` holds stop tables scraped from Citybus's desktop route page, which
   * was retired years ago. Its tables are real journeys — the stop ids resolve — but some of
   * them are journeys the operator has since stopped running, and there was no way to tell
   * which: 65 rows shipped with no name at all, because the operator's current list has no
   * entry with that stop sequence, so nothing could be printed beside them but "Alternate 3".
   * A rider choosing between two identical-looking rows, one of which is a journey the
   * operator withdrew, is the listing error CTB 9 was the visible half of.
   *
   * So the operator's current list decides. Where it names the number and direction at all,
   * a page table that is not one of its journeys is dropped; where it says nothing about the
   * number (six rows), the table is kept, because dropping it would be this build's opinion
   * rather than the operator's. `npm run audit:routes` prints both sets.
   */
  const covered = new Set();
  for (const [code, journeys] of Object.entries(census.numbers ?? {})) {
    if (!Array.isArray(journeys)) continue;
    for (const journey of journeys) {
      if (journey.dir === "O" || journey.dir === "I") covered.add(`${code}|${journey.dir}`);
    }
  }
  for (const [key, list] of Object.entries(merged)) {
    if (!covered.has(key)) continue;
    const kept = list.filter((section) => Boolean(section.key));
    dropped.unconfirmed += list.length - kept.length;
    merged[key] = kept;
  }

  /*
   * Give the sections that came from the operator's page the name the operator uses for them.
   *
   * `data/fare-stops.json` keeps the desktop page's stop tables, which say which stops a
   * pattern calls at and nothing about what to call it. Half of those tables are the same
   * journeys the mobile list names, so they are matched here by their exact stop sequence —
   * the one comparison that means "this is that journey" — and take its name in both
   * languages. A table with no twin keeps no name rather than one this build made up.
   */
  const labels = readJourneyLabels(CTB_VARIANTS_FILE);
  for (const [key, list] of Object.entries(merged)) {
    merged[key] = list.map((section) => {
      if (section.name || section.nameEn) return section;
      const label = labels.get(`${key}|${section.ids.join()}`);
      return label
        ? { ...section, name: label.name, nameEn: label.nameEn, ordinary: label.ordinary }
        : section;
    });
  }
  const rows = [...added.values()].reduce((sum, list) => sum + list.length, 0);
  console.log(
    `Operator variants: +${rows} journeys across ${added.size} number-directions ` +
      `(dropped ${dropped.normal} ordinary, ${dropped.temporary} temporary, ` +
      `${dropped.duplicate} already held, ${dropped.unconfirmed} no longer listed)`,
  );
  return merged;
}

/* -------------------------------------- the operator's ordinary journeys -- */

/**
 * The ordinary run of each number, exactly as the operator publishes it.
 *
 * The stop list the app shows for a Citybus standard route comes from `rt.data.gov.hk`, and
 * checked against the operator's own site it is a *superset*: for 112 number-directions the
 * government list holds 0 stops the operator's does not, and 45 of them hold stops the
 * operator's ordinary run never calls at — 41A outbound lists 45 where the operator lists 35,
 * 690 inbound 38 against 28. Those extra kerbs belong to some other pattern of the number, so
 * a rider reading the standard row is shown stops the standard bus does not serve. Three
 * directions (12 inbound, 48 inbound, 15C outbound) are published by the operator and absent
 * from the feed entirely, so those rows had no stop list at all.
 *
 * Where the census has the 正常路線 journey for a number and direction, that journey's stops
 * are therefore written onto the ordinary row, and its per-stop adult fares into the fare
 * book, so the standard route follows the operator. Numbers without a census row keep the
 * feed's list: nothing is invented for them.
 *
 * Refresh with `npm run variants:ctb -- --all`; `npm run audit:ctb-standard` is the check.
 */
function operatorStandardTables() {
  const out = new Map();
  if (!existsSync(CTB_VARIANTS_FILE)) return out;
  const census = JSON.parse(readFileSync(CTB_VARIANTS_FILE, "utf8"));
  for (const [code, journeys] of Object.entries(census.numbers ?? {})) {
    if (!Array.isArray(journeys)) continue;
    for (const journey of journeys) {
      if (journey.dir !== "I" && journey.dir !== "O") continue;
      if (!/正常/.test(journey.name ?? "")) continue;
      const ids = journey.stops.map((stop) => stop[0]);
      if (new Set(ids).size < 2) continue;
      out.set(`${code}|${journey.dir}`, {
        ids,
        f: journey.stops.map((stop) => (Number.isFinite(stop[1]) ? stop[1] : 0)),
      });
    }
  }
  return out;
}

/* --------------------------------------------------------- Citybus variants -- */

const FARE_STOPS_FILE_FOR_VARIANTS = join(ROOT, "data", "fare-stops.json");

/**
 * A Citybus number that runs two different journeys.
 *
 * KMB says so in the feed: `service_type` gets its own route row, its own stop sequence and
 * its own arrivals. Citybus says nothing at all — one code is one route — so the only record
 * of a second journey is the operator's route page, which prints one stop table per pattern.
 * `scripts/build-fare-stops.mjs` keeps those tables, and this turns every second and later
 * one into a catalogue row of its own, with its stop sequence baked in.
 *
 * What it does not do is invent arrivals: the ETA feed carries no variant field, so a
 * variant row shows the same departures as its number. The line screen's switch changes the
 * stops, which is what a rider reads it for.
 */
function citybusVariantRows(rows) {
  if (!existsSync(FARE_STOPS_FILE_FOR_VARIANTS)) {
    console.log("Citybus variants: data/fare-stops.json missing");
    return [];
  }
  const raw = JSON.parse(readFileSync(FARE_STOPS_FILE_FOR_VARIANTS, "utf8"));
  const sections = operatorVariantSections(raw.ctbSections ?? {});
  if (Object.keys(sections).length === 0) return [];

  // Stop names come from the directory, so a baked sequence can be titled the way the rest
  // of the app titles stops.
  const stopName = new Map();
  const stopFile = join(ROOT, "data", "stops.index.json");
  if (existsSync(stopFile)) {
    for (const stop of JSON.parse(readFileSync(stopFile, "utf8")).stops) {
      stopName.set(`${stop.o}:${stop.id}`, stop.n);
    }
  }
  const nameOf = (id) => stopName.get(`CTB:${id}`) ?? ["", "", ""];

  /*
   * The note on a pattern row is the operator's own sentence for it.
   *
   * It used to be this build's account of the difference from the ordinary run — "via Chi Fu
   * Close, Block 1- 7 Chi Fu Fa Yuen and Chi Fu Landmark, plus 1 more stop" — which is a
   * description of a diff, not of a journey: it changes when a stop moves, it has to count,
   * and no rider has ever seen it on a timetable. The operator names every journey it runs
   * (「繞經置富花園班次」, "Departure via Chi Fu Fa Yuen"), so that name is what the row
   * carries, and a pattern the operator has not named carries nothing at all.
   */

  const primaryByKey = new Map();
  for (const row of rows) {
    if (row.o !== "CTB") continue;
    primaryByKey.set(`${row.code}|${row.dir}`, row);
  }

  const feedTables = raw.ctb ?? {};
  const standards = operatorStandardTables();

  /*
   * Attach the operator's ordinary journey before anything else, and not only for the
   * directions that have variants: a number with no alternate at all — 15C outbound — has no
   * entry in `sections` either, and reading the census only from there left exactly those
   * rows without the stop list the operator publishes for them.
   */
  for (const [key, table] of standards) {
    const primary = primaryByKey.get(key);
    if (primary && !(Array.isArray(primary.stops) && primary.stops.length > 0)) {
      primary.stops = table.ids;
    }
  }

  /*
   * Where the operator publishes no 正常路線, the first running it publishes is the normal.
   *
   * Citybus names one journey per direction 正常路線 for 607 of the 655 number-directions it
   * lists; for 48 it names none. 9 is the one a rider notices: four conditional runnings —
   * 經鶴咀班次, 經鶴咀及大浪灣班次, and two Sunday-and-holiday routeings that skip 鶴咀 — and
   * no ordinary run behind them. The stop list the government feed publishes for such a
   * direction is the *union* of the runnings (20 kerbs for 9, including 鶴咀 and 大浪灣, which
   * no Sunday bus calls at), so taking the feed at its word showed a row no bus runs and then
   * labelled it "Normal departure".
   *
   * The operator's own order settles it: the first running it lists is the one the row is, and
   * it is the normal — the rest become the alternates, exactly as they do for a number that
   * names its ordinary run. So the row takes that running's stop list and that running's name,
   * which is why 9 outbound opens on 經鶴咀班次 (19 kerbs) rather than on a 20-kerb list that is
   * four journeys at once. A number published with a single running is the same case with
   * nothing left over: 388's 指定日子提供服務 is the row, name and all.
   */
  const runnings = readRunnings(CTB_VARIANTS_FILE);
  for (const [key, primary] of primaryByKey) {
    const info = runnings.get(key);
    if (!info?.first || info.ordinary) continue;
    primary.stops = [...info.first.ids];
    const name = tidyChineseLabel(info.first.name);
    const nameEn = refineEnglishLabel(info.first.nameEn);
    if (name || nameEn) primary.desc = [nameEn, name, ""];
  }

  const extra = [];
  for (const [key, list] of Object.entries(sections)) {
    const primary = primaryByKey.get(key);
    if (!primary || list.length === 0) continue;
    const [code, dir] = key.split("|");
    /*
     * The ordinary run is the feed's own stop list, not whichever table happens to sit first
     * in this array. A direction that only the operator's census describes has no page-derived
     * table at all, and reading `list[0]` as "the ordinary one" then silently deleted the very
     * journey the census was fetched for.
     */
    const standard = standards.get(key);
    /*
     * The row's own stop list comes first, because it is now the authority on which journey is
     * the normal: the ordinary run where the operator names one, and its first running where it
     * does not. Reading the feed's list here instead is what put 9's first running back into the
     * list as an "alternate" beside the very row that already was it — two rows, one journey.
     */
    const primaryIds =
      primary.stops?.length ? primary.stops : (standard?.ids ?? feedTables[key]?.ids ?? list[0].ids);

    /*
     * The kerbs that belong to exactly one of this number's patterns.
     *
     * Not "stops the ordinary service skips": 6's two outbound patterns add the same seven
     * stops around Stanley Gap Road and differ in what they leave out, so against the ordinary
     * service they look identical. Against each other — and against every other published
     * pattern of the number — each has kerbs the others do not call at, and one of those is
     * proof of which journey a bus seen there is running.
     */
    /*
     * The ordinary run counts too, and it is counted once even when it is also one of the
     * tables here: a kerb the ordinary bus calls at is not evidence of any variant, and
     * leaving the standard list out of this tally would mark such a kerb as belonging to
     * whichever pattern happened to list it.
     */
    const everyPublished = [primaryIds, ...list.map((section) => section.ids)];
    const patterns = new Map();
    for (const ids of everyPublished) patterns.set(ids.join(), ids);
    const callers = new Map();
    for (const ids of patterns.values()) {
      for (const id of new Set(ids)) callers.set(id, (callers.get(id) ?? 0) + 1);
    }

    const primarySet = new Set(primaryIds);
    const sameSet = (ids) => ids.length === primarySet.size && ids.every((id) => primarySet.has(id));
    const seenLists = [primaryIds.join()];
    let number = 0;
    for (const section of list) {
      const first = section.ids[0];
      const last = section.ids[section.ids.length - 1];
      if (!first || !last) continue;
      /*
       * A row has to be worth a rider's tap. Three things disqualify one:
       *
       *  - fewer than two distinct stops, or fewer than three when the table came from the
       *    desktop scrape rather than the operator's own list: the page prints 88R's race-day
       *    table as one pole and again as two, and neither is a journey anyone can ride. The
       *    operator does publish genuine two-pole trips (B3A's Lingnan University school-day
       *    run), so the stricter floor applies only to the page;
       *  - the same *set* of stops as the ordinary run: the routeing differs but the rider
       *    boards the same kerbs, so there is nothing to say and nothing to choose between;
       *  - a stop we have no name for: the difference could not be described, and a pill
       *    labelled "Alternate 2" that leads to a stop list we cannot name is a guess.
       */
      if (new Set(section.ids).size < (section.key ? 2 : 3)) continue;
      if (sameSet(section.ids)) continue;
      if (section.ids.some((id) => !nameOf(id)[0])) continue;
      // The page sometimes prints the same table twice, and the census repeats a journey the
      // feed already carries. Two rows with one stop list are one journey, and a pill that
      // leads nowhere is worse than no pill.
      const signature = section.ids.join();
      if (seenLists.includes(signature)) continue;
      seenLists.push(signature);
      number += 1;
      const fares = section.f.filter((fare) => Number.isFinite(fare) && fare > 0);
      /*
       * The operator's own sentence for the pattern, when the operator wrote one.
       *
       * The note used to be this build's account of the difference — "via Chi Fu Close, Block
       * 1- 7 Chi Fu Fa Yuen and Chi Fu Landmark, plus 1 more stop" — which is a description of
       * what changed, not of what the journey is. The operator publishes the latter, in
       * English, on the variant list: 7's outbound second pattern is 「繞經置富花園班次」,
       * "Departure via Chi Fu Fa Yuen". That is the sentence a rider recognises from the
       * timetable, it never needs counting, and it cannot drift from the operator's own naming
       * the way a derived sentence can.
       *
       * Two exceptions, both deliberate:
       *
       *   no published name         a variant that came from a source which does not name its
       *                             patterns keeps the derived note: something true beats blank
       *                             here, because the note is a stop difference the rider can
       *                             check against the list below it.
       *   "Normal Routeing"         the operator's way of saying this journey *is* the plain
       *                             one. Printing it under a violet "Alternate" pill would
       *                             argue with the pill, so nothing is printed.
       */
      const official = typeof section.nameEn === "string" ? section.nameEn.trim() : "";
      const officialZh = typeof section.name === "string" ? section.name.trim() : "";
      // Nothing is printed for a journey the operator calls "Normal Routeing": the row is
      // marked "Alternate" because its stops differ, and the operator's word for the run
      // argues with the marker rather than explaining it.
      const ordinary = section.ordinary === true || /^normal/i.test(official) || /^正常/.test(officialZh);
      // Both languages or nothing: the note is the operator's own name for the journey, and a
      // Chinese-mode row that printed the English one would be the untranslated row this
      // round is fixing. Where the operator published only one of the two — it does, on the
      // desktop page's tables — the one it published is used and the other slot stays empty
      // rather than being filled with a translation this build invented.
      const note =
        ordinary || (!official && !officialZh) ? null : [official, officialZh, ""];
      const onlyStops = section.ids.filter((id) => callers.get(id) === 1);
      extra.push({
        o: "CTB",
        code,
        dir,
        // The variant's own endpoints: a short-working ends where it ends, not where the
        // ordinary service does.
        orig: nameOf(first),
        dest: nameOf(last),
        v: number,
        stops: section.ids,
        // The kerbs that make this a different journey, kept as evidence rather than as
        // something to display: a departure answering for one of them is on this pattern.
        ...(onlyStops.length > 0 ? { onlyStops } : {}),
        ...(note ? { desc: note } : {}),
        ...(fares.length > 0 ? { fare: Math.max(...fares) } : {}),
      });
    }
  }
  if (process.env.DEBUG_VARIANTS) {
    // Which numbers gained rows, and how many: the census is a big file and a silent merge is
    // how the last round's "no variants appear" happened. `DEBUG_VARIANTS=1` says so out loud.
    const byNumber = new Map();
    for (const row of extra) {
      const key = `${row.code}|${row.dir}`;
      byNumber.set(key, (byNumber.get(key) ?? 0) + 1);
    }
    const widest = [...byNumber].sort((a, b) => b[1] - a[1]).slice(0, 12);
    console.log(
      `  debug: ${byNumber.size} number-directions carry alternates; widest ${widest
        .map(([key, count]) => `${key}×${count}`)
        .join(", ")}`,
    );
  }
  return extra;
}

/* --------------------------------------------------------------------- fares -- */

const FARES_FILE = join(ROOT, "data", "fares.json");

/**
 * Fares, and Citybus's service patterns.
 *
 * Neither feed carries a fare: KMB's and Citybus's open data stop at route, stop and ETA.
 * `scripts/build-fares.mjs` reads them from the operators' own published pages (KMB's route
 * search endpoint carries `AirFare` per stop; Citybus's route pages carry the adult fare and
 * — the part the feed has no field for — a remark such as "Monday to Friday only, Morning
 * Peak only" per service pattern). This folds those answers into the catalogue rows, and
 * leaves a row without a `fare` when the operator publishes nothing, which is what most of
 * Citybus's newest numbers do.
 */
function placeKey(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/\(circular\)/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

function applyFares(routes) {
  if (!existsSync(FARES_FILE)) {
    console.log("Fares: data/fares.json missing — run scripts/build-fares.mjs first");
    return routes;
  }
  const fares = JSON.parse(readFileSync(FARES_FILE, "utf8"));
  const stats = { kmb: 0, ctb: 0, patterns: 0, unmatched: 0 };

  const out = routes.map((r) => {
    if (r.o === "KMB") {
      const fare = fares.kmb?.[`${r.code}|${r.dir}|${r.st ?? 1}`];
      if (!Number.isFinite(fare)) return r;
      stats.kmb += 1;
      return { ...r, fare };
    }
    if (r.o !== "CTB") return r;
    const entry = fares.ctb?.[r.code];
    if (!entry) return r;

    // Which published pattern is this direction? Terminus names are the only handle: the
    // feed's origin/destination pair against the operator's own "from - to" text.
    //
    // The direction matters. 1P is published twice — Wong Nai Chung Road to Central in the
    // morning, Central to Happy Valley in the evening — and matching a row against the
    // *reversed* pattern labelled the inbound run with the outbound run's hours. Reversal is
    // only allowed for a number with one published pattern, where the return trip really is
    // the same service run backwards.
    const origin = placeKey(r.orig?.[0]);
    const destination = placeKey(r.dest?.[0]);
    const published = entry.patterns ?? [];
    const strict = published.filter(
      (p) => placeKey(p.from) === origin && placeKey(p.to) === destination,
    );
    const mine =
      strict.length > 0 || published.length !== 1
        ? strict
        : published.filter(
            (p) => placeKey(p.from) === destination && placeKey(p.to) === origin,
          );

    // A note that only names the brand ("Cityflyer") says nothing about when the bus runs.
    //
    // The remarks come from the operator's retired desktop page, in English, and they are the
    // only wording it ever published for "this bus runs when". They are built from a closed
    // vocabulary of days and periods, so `citybusRemark` renders the same statement in
    // Chinese and leaves the Chinese slot empty for anything outside that vocabulary — a
    // remark half in Chinese would be worse than the operator's own English.
    const patterns = mine
      .filter((p) => p.note && !/^(cityflyer|cityflyer,? ?)$/i.test(p.note))
      .map((p) => {
        const remark = citybusRemark(p.note);
        if (!remark) return null;
        return {
          note: remark.en,
          ...(remark.tc ? { noteTc: remark.tc } : {}),
          ...(Number.isFinite(p.fare) ? { fare: p.fare } : {}),
        };
      })
      .filter((pattern) => pattern !== null);
    const fare = mine.find((p) => Number.isFinite(p.fare))?.fare ?? entry.fare;

    if (!Number.isFinite(fare) && patterns.length === 0) {
      stats.unmatched += 1;
      return r;
    }
    if (Number.isFinite(fare)) stats.ctb += 1;
    stats.patterns += patterns.length;
    return {
      ...r,
      ...(Number.isFinite(fare) ? { fare } : {}),
      ...(patterns.length > 0 ? { patterns } : {}),
    };
  });

  console.log(
    `Fares: ${stats.kmb}/${routes.filter((r) => r.o === "KMB").length} KMB/LWB rows, ` +
      `${stats.ctb}/${routes.filter((r) => r.o === "CTB").length} Citybus rows, ` +
      `${stats.patterns} Citybus pattern notes, ${stats.unmatched} Citybus rows without either`,
  );
  return out;
}

/* ------------------------------------------------------------- minibus fares -- */

const GMB_FARES_FILE = join(ROOT, "data", "gmb-fares.json");

/**
 * Green minibus fares, as `scripts/build-gmb-fares.mts` read them off the department's pages.
 *
 * Carried in the catalogue rather than fetched separately: it is 28 kB, the route screen
 * already needs the catalogue, and a second request for a fare table would delay the one
 * screen whose whole job is to price a stop.
 *
 *   flat    `routeId|routeSeq` -> one fare for every stop of the route (the table is flat)
 *   lowest  `routeId|routeSeq` -> the cheapest fare on a sectioned route, for "from $3.5"
 *   full    `routeId|routeSeq` -> what the whole route costs, for the header and for the
 *             special departures TD's route file leaves unpriced
 *
 * A route in neither `flat` nor `lowest` has no per-stop fare: its price depends on where the
 * rider gets off, and the operator never says which stop each section starts at.
 */
function buildGmbFares() {
  if (!existsSync(GMB_FARES_FILE)) {
    console.log("Minibus fares: data/gmb-fares.json missing — run `npm run fares:gmb`");
    return {};
  }
  const raw = JSON.parse(readFileSync(GMB_FARES_FILE, "utf8"));
  return {
    flat: raw.flat ?? {},
    lowest: raw.lowest ?? {},
    full: raw.full ?? {},
    generatedAt: raw.generatedAt,
  };
}

/* ---------------------------------------------------------------- stop fares -- */

const FARE_STOPS_FILE = join(ROOT, "data", "fare-stops.json");

/**
 * Fold the per-stop fare tables into the catalogue.
 *
 * `scripts/build-fare-stops.mjs` reads them from the operators' pages; this turns them into
 * one table per (operator, code, direction) — not per catalogue row — because KMB's service
 * types of one route run the same stops at the same fares, and a copy per variant would
 * quadruple the payload for no information.
 *
 * Only stops that cost *less* than the full fare are kept. Measured November 2026: 30,903
 * KMB stop entries, of which 43% are sectional; writing the other 17,000 down as one
 * repeated number cost 206 kB gzipped against 92 kB for this shape.
 */
function buildStopFares(routes) {
  if (!existsSync(FARE_STOPS_FILE)) {
    console.log("Stop fares: data/fare-stops.json missing — run scripts/build-fare-stops.mjs");
    return {};
  }
  const raw = JSON.parse(readFileSync(FARE_STOPS_FILE, "utf8"));
  const rowByKey = new Map();
  for (const row of routes) {
    if (row.o === "KMB") rowByKey.set(`${row.code}|${row.dir}|${row.st ?? 1}`, row);
    else if (row.o === "CTB") rowByKey.set(`${row.code}|${row.dir}`, row);
  }

  /** `${operator}:${code}:${dir}` -> Map(stopId -> fare) */
  const union = new Map();
  /**
   * `${operator}:${code}:${dir}` -> Set(stopId) the operator lists but does not price.
   *
   * Citybus route pages print a row for every stop, and the ones nobody boards at — the
   * drop-off-only tail of a route, a stop that only exists for alighting — carry no fare.
   * Left out of the table they read as "costs the full fare", which is the one thing they
   * are not, so they are written down separately and the app shows no price there.
   */
  const unpriced = new Map();
  let conflicts = 0;

  // Every stop list Citybus publishes for a number and direction, not just the one the feed
  // matches: a variant runs stops the ordinary service skips, and those need fares too.
  const sections = operatorVariantSections(raw.ctbSections ?? {});

  // The operator's ordinary journeys join the fare tables under the same keys, where they
  // replace the feed's list for that direction: the prices a rider sees belong to the stops
  // the row shows, and both now come from the operator.
  const ctbTables = { ...(raw.ctb ?? {}) };
  for (const [key, table] of operatorStandardTables()) ctbTables[key] = table;

  for (const source of [raw.kmb ?? {}, ctbTables]) {
    for (const [key, table] of Object.entries(source)) {
      const row = rowByKey.get(key);
      if (!row) continue;
      const tableKey = `${row.o}:${row.code}:${row.dir}`;
      const stops = union.get(tableKey) ?? new Map();
      table.ids.forEach((id, i) => {
        const fare = table.f[i];
        /*
         * A zero is a stop the operator sells no ticket at.
         *
         * KMB prices the first stop of every run — verified across all 1,604 aligned variants,
         * not one trades a zero at position 0 — so a zero anywhere else is the operator saying
         * nobody boards here: a bus-bus interchange kerb inside Shing Mun Tunnels, or the
         * terminating stop where the run ends. Dropping the row was not enough, because the
         * lookup then fell through to the full fare, so the app quoted $14.30 at a tunnel
         * interchange and at the last stop of the line. It is written down as unpriced
         * instead; the filter below still keeps any stop that another variant of the same
         * number does price.
         */
        if (!Number.isFinite(fare) || fare <= 0) {
          const zeroes = unpriced.get(tableKey) ?? new Set();
          zeroes.add(id);
          unpriced.set(tableKey, zeroes);
          return;
        }
        const previous = stops.get(id);
        if (previous === undefined) stops.set(id, fare);
        else if (previous !== fare) conflicts += 1;
        // First answer wins, which is the lowest service type — the ordinary service.
      });
      union.set(tableKey, stops);
      if (row.o === "CTB") noteDropOff(tableKey, table);
    }
  }

  for (const [key, list] of Object.entries(sections)) {
    const [code, dir] = key.split("|");
    const tableKey = `CTB:${code}:${dir}`;
    const stops = union.get(tableKey) ?? new Map();
    for (const section of list) {
      noteDropOff(tableKey, section);
      section.ids.forEach((id, i) => {
        const fare = section.f[i];
        if (!Number.isFinite(fare) || fare <= 0) return;
        const previous = stops.get(id);
        if (previous === undefined) stops.set(id, fare);
        else if (previous !== fare) conflicts += 1;
      });
    }
    union.set(tableKey, stops);
  }

  /**
   * Record the stops at the end of a run that carry no fare.
   *
   * Citybus prints a row for every stop of a run and prices the ones you can board at, so
   * the unpriced stop at the end is the drop-off-only tail: the terminus, sometimes the last
   * few stops. Only that trailing run counts. A gap at the *start* of the list means the
   * price list is incomplete, not that the route refuses passengers there — 702 inbound had
   * eight unpriced stops at its origin — and hiding those would replace a real fare with
   * nothing, which is the mistake being fixed here.
   */
  function noteDropOff(tableKey, list) {
    let end = list.ids.length - 1;
    while (end >= 0 && !(Number.isFinite(list.f[end]) && list.f[end] > 0)) end -= 1;
    if (end >= list.ids.length - 1) return;
    const zeroes = unpriced.get(tableKey) ?? new Set();
    for (let i = Math.max(end + 1, 1); i < list.ids.length; i += 1) {
      if (list.f[i] === 0) zeroes.add(list.ids[i]);
    }
    if (zeroes.size > 0) unpriced.set(tableKey, zeroes);
  }

  const out = {};
  let cheap = 0;
  let entries = 0;
  let noboarded = 0;
  for (const [key, stops] of union) {
    if (stops.size === 0) continue;
    const fares = [...stops.values()];
    const full = Math.max(...fares);
    const discounted = {};
    for (const [id, fare] of stops) {
      if (fare !== full) discounted[id] = fare;
    }
    entries += stops.size;
    cheap += Object.keys(discounted).length;
    // Only the stops that ended up with no price at all: one that another pattern of the
    // same number does price has a real fare and keeps it.
    const noboard = [...(unpriced.get(key) ?? [])].filter((id) => !stops.has(id)).sort();
    if (noboard.length > 0) noboarded += noboard.length;
    out[key] = {
      full,
      ...(Object.keys(discounted).length > 0 ? { cheap: discounted } : {}),
      ...(noboard.length > 0 ? { noboard } : {}),
    };
  }
  console.log(
    `Stop fares: ${Object.keys(out).length} route directions, ${entries} stops, ` +
      `${cheap} below the full fare, ${noboarded} where nobody boards, ` +
      `${conflicts} disagreements between service types`,
  );
  return out;
}

/* --------------------------------------------------------------------- main -- */

const only = argValue("--only")?.split(",");

async function main() {
  if (opts.routesOnly) {
    console.log("Refreshing the route catalogue only (stops untouched)");
    const existing = JSON.parse(await readFile(OUT_FILE, "utf8"));
    const all = [
      ...(await buildRouteCatalogue(existing.ctbStopRoutes)),
      ...gmbCatalogue(existing.gmbRoutes ?? []),
    ];
    const routes = applyFares(dedupeRoutes([...all, ...citybusVariantRows(all)]));
    const stopFares = buildStopFares(routes);
    const body = JSON.stringify({
      version: 1,
      generatedAt: new Date().toISOString(),
      stopFares,
      gmbFares: buildGmbFares(),
      routes,
    });
    await writeFile(ROUTES_FILE, body);
    console.log(`\n✔ ${routes.length} route entries (${(body.length / 1024).toFixed(0)} kB)`);
    return;
  }

  // Minibus-only refresh: KMB and Citybus stops are preserved from the existing file
  // (a full Citybus rebuild means thousands of per-stop requests), while the GMB stop
  // list and route variants are rebuilt from scratch.
  if (opts.gmbOnly) {
    console.log("Refreshing Green minibus data only (KMB/Citybus preserved)");
    const existing = JSON.parse(await readFile(OUT_FILE, "utf8"));
    const gmb = await buildGmb();
    const stops = [...existing.stops.filter((s) => s.o !== "GMB"), ...gmb.stops];
    const gmbRoutes = withoutNormalDescriptions(gmb.routes);
    const counts = stops.reduce((acc, s) => ({ ...acc, [s.o]: (acc[s.o] ?? 0) + 1 }), {});
    const out = {
      ...existing,
      version: 6,
      generatedAt: new Date().toISOString(),
      ...(tdBuiltAt ? { tdBuiltAt } : {}),
      counts,
      gmbRoutes,
      stops,
    };
    const body = JSON.stringify(out);
    await writeFile(OUT_FILE, body);

    // KMB and Citybus rows are kept as they are: only the minibus half of the catalogue
    // changed, and re-fetching two route lists to throw them away again is both slower and
    // another way for the build to fail.
    const existingRoutes = JSON.parse(await readFile(ROUTES_FILE, "utf8")).routes;
    const kept = [...existingRoutes.filter((r) => r.o !== "GMB"), ...gmbCatalogue(gmbRoutes)];
    const routes = applyFares(
      dedupeRoutes([...kept.filter((r) => r.v === undefined), ...citybusVariantRows(kept)]),
    );
    const routesBody = JSON.stringify({
      version: 1,
      generatedAt: new Date().toISOString(),
      stopFares: buildStopFares(routes),
      gmbFares: buildGmbFares(),
      routes,
    });
    await writeFile(ROUTES_FILE, routesBody);

    console.log(`\n✔ ${stops.length} stops (${JSON.stringify(counts)})`);
    console.log(`  ${gmbRoutes.length} GMB variants, ${routes.length} route entries`);
    console.log(`  ${(body.length / 1024 / 1024).toFixed(2)} MB -> ${OUT_FILE}`);
    return;
  }

  console.log(`Building stop index (ctb=${opts.includeCtb ? "yes" : "skipped"})`);
  const sources = [];

  if (!only || only.includes("kmb")) sources.push(await buildKmb());
  if (!only || only.includes("gmb")) sources.push(await buildGmb());
  if (!only || only.includes("nlb")) sources.push(await buildNlb());
  if (opts.includeCtb) sources.push(await buildCtb());

  const stops = sources.flatMap((s) => s.stops);
  const gmbRoutes = withoutNormalDescriptions(sources.flatMap((s) => s.routes ?? []));
  const ctbRoutes = sources.flatMap((s) => s.ctbRoutes ?? []);
  const nlbJourneys = sources.flatMap((s) => s.journeys ?? []);
  const nlbStopRoutes = Object.assign({}, ...sources.map((s) => s.nlbStopRoutes ?? {}));
  const nlbStopFares = Object.assign({}, ...sources.map((s) => s.nlbStopFares ?? {}));
  const ctbStopRoutes = Object.assign({}, ...sources.map((s) => s.stopRoutes ?? {}));
  const counts = stops.reduce((acc, s) => ({ ...acc, [s.o]: (acc[s.o] ?? 0) + 1 }), {});
  const base = [...(await buildRouteCatalogue(ctbStopRoutes)), ...gmbCatalogue(gmbRoutes)];
  const routes = applyFares(
    dedupeRoutes([...base, ...citybusVariantRows(base), ...nlbRouteRows(nlbJourneys)]),
  );
  const routesBody = JSON.stringify({
    version: 1,
    generatedAt: new Date().toISOString(),
    stopFares: { ...buildStopFares(routes), ...nlbStopFares },
    gmbFares: buildGmbFares(),
    routes,
  });
  await writeFile(ROUTES_FILE, routesBody);

  const out = {
    version: 6,
    generatedAt: new Date().toISOString(),
    counts,
    note: "Generated by scripts/build-stop-index.mjs. Stop ids are operator-native.",
    gmbRoutes,
    /** NLB only: stop id -> the journey ids that call there (both directions often share one). */
    nlbStopRoutes,
    /** NLB journey catalogue: routeId -> number, derived bound, both termini. */
    nlbJourneys,
    /** Citybus only: stopId -> [{route, dir}], because its ETA API is per route. */
    ctbStopRoutes,
    /** Citybus route catalogue: terminus names, so lines list even with no ETA. */
    ctbRoutes,
    stops,
  };

  const body = JSON.stringify(out);
  await mkdir(dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, body);

  console.log(`\n✔ ${stops.length} stops (${JSON.stringify(counts)})`);
  console.log(`  ${gmbRoutes.length} GMB route variants, ${Object.keys(ctbStopRoutes).length} CTB stops with routes, ${ctbRoutes.length} CTB routes`);
  console.log(`  ${nlbJourneys.length} NLB journeys over ${Object.keys(nlbStopRoutes).length} stops`);
  console.log(`  ${(body.length / 1024 / 1024).toFixed(2)} MB -> ${OUT_FILE}`);
  console.log(`  ${routes.length} route entries (${(routesBody.length / 1024).toFixed(0)} kB) -> ${ROUTES_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
