#!/usr/bin/env node
/**
 * Per-stop fares — what boarding *here* costs, not just the end-to-end price.
 *
 * `build-fares.mts` keeps one number per route variant. That number is the fare at the
 * first stop: KMB's stop list falls from $8.2 to $5.8 along 1A, so a rider boarding two
 * stops before Star Ferry pays $5.8 and the app had no way to say so. Both operators publish
 * the whole table, so this reads it and joins it to the stop ids the app actually uses.
 *
 * KMB/LWB   `action=getstops` gives an ordered stop list with `AirFare` per stop, but no
 *           operator stop id. Its `EName` ("SAU ON HOUSE, SAU MAU PING ESTATE (KT390)")
 *           matches the KMB stop directory's `name_en` character for character, and
 *           `route-stop` gives the ordered ids — so the join is by name at the same
 *           position, and a row is only accepted when the two lists agree.
 *
 * Citybus   The route page still decides *which patterns exist* — the retired site is the
 *           only place a Citybus variant is described ("Monday to Friday only, Morning Peak
 *           only") — but it no longer sets a single price: it still calls route 101 $9.8
 *           where KMB, running the same bus, says $12.9. Prices come from
 *           `data/ctb-fares.json` (see `scripts/build-ctb-fares.mts`), which carries the
 *           current table on Citybus's own stop ids, so the join is by id and the pattern's
 *           stop order is kept.
 *
 * Output: `data/fare-stops.json` — per catalogue row, the fares in stop order plus the stop
 * ids they belong to. See `scripts/build-stop-index.mts` for how it is folded in.
 *
 *   tsx scripts/build-fare-stops.mts              # everything (cached)
 *   tsx scripts/build-fare-stops.mts --kmb-only
 *   tsx scripts/build-fare-stops.mts --ctb-only
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FareStopsFile, FareTable } from "./lib/data-types.mts";
import { fetchCachedSourceText } from "./lib/cached-source.mts";
import {
  ctbPageFetchPolicy,
  ctbPageRequestHeaders,
  ctbPatternPages,
} from "./lib/ctb-pattern-pages.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES_FILE = join(ROOT, "data", "routes.index.json");
const STOPS_FILE = join(ROOT, "data", "stops.index.json");
const FARES_FILE = join(ROOT, "data", "fares.json");
const OUT_FILE = join(ROOT, "data", "fare-stops.json");
const CACHE = join(ROOT, ".cache", "fares");
mkdirSync(CACHE, { recursive: true });

const refresh = process.argv.includes("--refresh") || process.env.FARE_STOPS_REFRESH === "true";
// The scheduled refresh runs daily/weekly but reuses complete pages for 14 days; the CLI's
// --refresh remains an explicit bypass for an operator who needs fresh pages immediately.
const forceRefresh = process.argv.includes("--refresh");
const staleSourceWarnings = [];
const onlyKmb = process.argv.includes("--kmb-only");
const onlyCtb = process.argv.includes("--ctb-only");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KMB_EP = "https://search.kmb.hk/KMBWebSite/Function/FunctionRequest.ashx";
const ETABUS = "https://data.etabus.gov.hk/v1/transport/kmb";
const CTB_INFO = "https://www.citybus.com.hk/routes/routeinfo.aspx";
const CTB_FARES_FILE = join(ROOT, "data", "ctb-fares.json");

const cacheFile = (key) => join(CACHE, `${key.replace(/[^a-z0-9]+/gi, "_").slice(0, 180)}.txt`);

async function fetchText(url, key = url, tries = 4, staleIfTransientError = false) {
  const result = await fetchCachedSourceText(url, {
    cachePath: cacheFile(key),
    refresh,
    // Reuse complete source pages within the allowed 14-day freshness window; refresh older/missing pages.
    maxCacheAgeMs: forceRefresh ? 0 : 14 * 24 * 60 * 60 * 1000,
    // If no complete fresh/cache response exists after the host-specific retry policy, fail closed.
    ...ctbPageFetchPolicy(url, tries),
    staleIfTransientError,
    maxStaleAgeMs: 45 * 24 * 60 * 60 * 1000,
    headers: {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      ...ctbPageRequestHeaders(url),
    },
  });
  if (result.source === "stale-fallback") {
    const warning = {
      sourceUrl: url,
      action: "using cached page",
      staleAgeHours: Math.round((result.staleAgeMs ?? 0) / 3_600_000),
      reason: result.error ?? "transient source failure",
    };
    staleSourceWarnings.push(warning);
    console.warn(
      `Citybus source temporarily unavailable; using cached page (${warning.staleAgeHours}h old): ${url}`,
    );
  }
  return result.text;
}

async function pool(items, limit, worker) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        await worker(items[index], index);
      }
    }),
  );
}

/** Collapse "8.2,8.2,8.2,7.9" into the runs it really is, for reporting and sanity. */
const sections = (fares) => {
  const out = [];
  for (const fare of fares) {
    if (out.length === 0 || out[out.length - 1] !== fare) out.push(fare);
  }
  return out;
};

/* ------------------------------------------------------------------ KMB / LWB -- */

/**
 * One variant's per-stop fares, aligned to the stop ids the app uses.
 *
 * The two lists are the same run described by two systems, and they do not always have the
 * same length: KMB's website lists the terminating stop *and* an "ALIGHTING STOP" row for it,
 * and for 78 it lists the Sha Tau Kok terminus twice where the open data lists it once. A
 * strict position-by-position join therefore fails whole routes — 45 inbound, 78 outbound and
 * 241X outbound had no fares at all because of one extra row.
 *
 * So the walk is monotone instead of positional: every stop id from the open data claims the
 * next site row whose name is that stop, and site rows nobody claims are skipped (at most two
 * in a row — more than that and the lists are describing different runs). The name rule is the
 * strict one, plus one evidenced exception: two rows whose names differ only in the platform
 * code in brackets, and whose coordinates agree to 60 m, are the same stop listed under two
 * generations of platform code (SS468 and SS469 at Kwong Cheung Street are at 22.338442,
 * 114.151193 to six decimals).
 */
const PLATFORM_CODE = /\s*\(([A-Z]{2}\d{3})\)\s*$/;

const normName = (value) =>
  String(value ?? "")
    .trim()
    .toUpperCase();

/** Same stop name, allowing the endpoint's 50-character truncation. */
function sameName(apiName, siteName) {
  if (!apiName || !siteName) return false;
  if (apiName === siteName) return true;
  return siteName.length >= 40 && apiName.startsWith(siteName);
}

/**
 * The same stop under a different platform code.
 *
 * KMB names a stop by its text plus the platform code in brackets, and the two systems do not
 * always carry the same code: the website lists Kwong Cheung Street as `(SS469)` where the open
 * data lists `(SS468)`, and Kowloon City Ferry as `(KC951)` where the ferry terminus is
 * `(KC945)`. The text is the operator's own identification of the place; the code tells two
 * kerbs of it apart. So a row whose text is identical and where at least one side carries a
 * code is that stop, and the fare is the operator's fare for that name — not a guess about a
 * different place, and counted separately so the build says how often it happened.
 *
 * The website's X/Y here are Hong Kong 1980 grid metres, not latitude and longitude, so there
 * is no coordinate to corroborate with; the name is the corroboration.
 */
function sameStopLabel(apiName, siteName) {
  if (!apiName || !siteName) return false;
  const apiCode = PLATFORM_CODE.exec(apiName);
  const siteCode = PLATFORM_CODE.exec(siteName);
  if (!apiCode && !siteCode) return false;
  const apiBase = apiName.replace(PLATFORM_CODE, "").trim();
  const siteBase = siteName.replace(PLATFORM_CODE, "").trim();
  return Boolean(apiBase) && apiBase === siteBase;
}

/** How many site rows may be passed over before the next open-data stop: alighting/duplicate rows. */
const MAX_SKIPS = 2;

async function kmbVariant(row, stopNames) {
  const serviceType = String(row.st ?? 1).padStart(2, "0");
  const siteUrl = `${KMB_EP}?action=getstops&route=${encodeURIComponent(row.code)}&bound=${
    row.dir === "O" ? 1 : 2
  }&serviceType=${serviceType}`;
  const siteBody = await fetchText(siteUrl);
  if (!siteBody) return { ok: false, reason: "no-stop-list" };

  let siteStops;
  try {
    siteStops = JSON.parse(siteBody)?.data?.routeStops;
  } catch {
    return { ok: false, reason: "bad-stop-list" };
  }
  if (!Array.isArray(siteStops) || siteStops.length === 0) return { ok: false, reason: "empty" };

  const apiUrl = `${ETABUS}/route-stop/${encodeURIComponent(row.code)}/${
    row.dir === "O" ? "outbound" : "inbound"
  }/${row.st ?? 1}`;
  const apiBody = await fetchText(apiUrl);
  if (!apiBody) return { ok: false, reason: "no-route-stop" };

  let apiStops;
  try {
    apiStops = JSON.parse(apiBody)?.data;
  } catch {
    return { ok: false, reason: "bad-route-stop" };
  }
  if (!Array.isArray(apiStops) || apiStops.length === 0)
    return { ok: false, reason: "no-route-stop" };
  if (apiStops.length > siteStops.length) {
    // The open data lists a stop the operator's own list does not: there is no fare to give it.
    return { ok: false, reason: "api-longer", api: apiStops.length, site: siteStops.length };
  }

  const ids = [];
  const fares = [];
  let cursor = 0;
  let skipped = 0;
  let loose = 0;
  for (let j = 0; j < apiStops.length; j += 1) {
    const apiStop = apiStops[j];
    const id = apiStop.stop;
    let apiName = normName(stopNames.get(id));
    if (!apiName) {
      // A newly introduced terminal can be absent from the last stop-directory refresh while
      // both route feeds already list it. Only the two published endpoint positions are safe
      // to corroborate this way: the site uses Seq 0 for the origin and 999 for the alighting
      // terminus, and equal list lengths leave no skipped row to make the positions ambiguous.
      // The id still comes from the official route-stop feed; the site only supplies the name
      // needed to read the fare that belongs to that same published position.
      const siteRow = siteStops[cursor];
      const siteSeq = Number(siteRow?.Seq);
      const publishedEndpoint =
        apiStops.length === siteStops.length &&
        ((j === 0 && siteSeq === 0) || (j === apiStops.length - 1 && siteSeq === 999));
      if (!publishedEndpoint) return { ok: false, reason: "unknown-stop", at: j, id };
      apiName = normName(siteRow?.EName);
    }
    if (!apiName) return { ok: false, reason: "unknown-stop", at: j, id };

    let match = -1;
    let platformOnly = false;
    // An exact name anywhere in the window wins over a same-label row earlier in it: the
    // strong match is never passed over for the weak one.
    for (let k = cursor; k <= Math.min(siteStops.length - 1, cursor + MAX_SKIPS); k += 1) {
      if (sameName(apiName, normName(siteStops[k].EName))) {
        match = k;
        break;
      }
    }
    if (match < 0) {
      for (let k = cursor; k <= Math.min(siteStops.length - 1, cursor + MAX_SKIPS); k += 1) {
        if (sameStopLabel(apiName, normName(siteStops[k].EName))) {
          match = k;
          platformOnly = true;
          break;
        }
      }
    }
    if (match < 0) {
      return {
        ok: false,
        reason: "name-mismatch",
        at: j,
        apiName,
        siteName: normName(siteStops[cursor]?.EName),
      };
    }
    skipped += match - cursor;
    if (platformOnly) loose += 1;
    cursor = match + 1;
    ids.push(id);
    const fare = Number(siteStops[match].AirFare);
    fares.push(Number.isFinite(fare) ? Math.round(fare * 10) / 10 : null);
  }
  return { ok: true, ids, fares, skipped, loose };
}

async function buildKmb(rows, stopNames) {
  console.log(`KMB/LWB: ${rows.length} variants to align stop by stop`);
  const out = {};
  const reasons = {};
  let skipped = 0;
  let loose = 0;
  let done = 0;
  await pool(rows, 4, async (row) => {
    const key = `${row.code}|${row.dir}|${row.st ?? 1}`;
    const result = await kmbVariant(row, stopNames);
    if (result.ok) {
      out[key] = { ids: result.ids, f: result.fares };
      skipped += result.skipped ?? 0;
      loose += result.loose ?? 0;
    } else reasons[result.reason] = (reasons[result.reason] ?? 0) + 1;
    done += 1;
    if (done % 200 === 0) console.log(`  ${done}/${rows.length}`);
    await sleep(60);
  });
  console.log(
    `  aligned ${Object.keys(out).length}/${rows.length}` +
      (skipped ? `, ${skipped} extra operator rows passed over` : "") +
      (loose ? `, ${loose} matched across a platform-code change` : "") +
      (Object.keys(reasons).length ? ` (${JSON.stringify(reasons)})` : ""),
  );
  return out;
}

/* --------------------------------------------------------------------- Citybus -- */

const stripTags = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The stop table of one Citybus route page, split into its `From …` sections.
 *
 * Each stop row carries the adult fare and, in the photo link, the Citybus stop id. A row's
 * cells nest a second table, so the amounts are read per row rather than by column index;
 * the adult fare is the first `$` amount in the row and the id is the first six-digit code.
 */
function ctbSectionsFromPage(html) {
  const out = [];
  const headings = [...html.matchAll(/From\s+([^<&]{2,90}?)\s*(?:&nbsp;)?\s*<\//gi)].map((m) => ({
    at: m.index,
    from: stripTags(m[1]),
  }));
  const tables = [...html.matchAll(/<b>\s*Adult\s*<\/b>/gi)].map((m) => m.index);
  if (tables.length === 0) return out;

  for (let i = 0; i < tables.length; i += 1) {
    const start = tables[i];
    const stop = tables[i + 1] ?? html.length;
    const remarkAt = html.slice(start, stop).search(/Fare Remark/i);
    const table = html.slice(start, remarkAt > 0 ? start + remarkAt : stop);
    const heading = headings.filter((h) => h.at < start).pop();

    // Each stop row nests a second table (the stop-photo link), so a row cannot be matched
    // as a run of `<td>`s. Instead the row starts are taken from the photo links — which
    // carry the Citybus stop id — and each row's cells are read up to the next start.
    const marks = [...table.matchAll(/js_stopsupp\('([0-9A-Z]{6})'/gi)];
    const ids = [];
    const fares = [];
    for (let j = 0; j < marks.length; j += 1) {
      const rowStart = marks[j].index;
      const rowEnd = marks[j + 1]?.index ?? table.length;
      const row = table.slice(rowStart, rowEnd);
      const amounts = [...row.matchAll(/\$([0-9]+(?:\.[0-9]+)?)/g)].map((m) => Number(m[1]));
      if (amounts.length === 0) continue;
      ids.push(marks[j][1].toUpperCase());
      // Adult is the first amount in the row; child and senior follow at half price.
      fares.push(amounts[0]);
    }
    if (ids.length > 0) out.push({ from: heading?.from ?? "", ids, fares });
  }
  return out;
}

/**
 * Every (routetype, company) page the operator has for one number.
 *
 * This is the discovery half of the pattern problem and it used to be the weakest link: the
 * pages tried were the ones `data/fares.json` recorded plus four guesses (`D|5`, `D|7`, `M|5`,
 * `P|5`, `S|5`), so a number whose extra tables sit under `M|7`, `P|7` or `T|7` was never asked
 * for them — and 187 of the 378 numbers have no routetype recorded at all, because their fare
 * entry came from the detail page rather than the results list. Guessing also stops being a
 * guess once you can look: the operator's own number search lists a row per page, so it is
 * asked, cached, and its (routetype, company) pairs are what get fetched.
 */
/** The stop ids Citybus lists for one direction of a number, in order. */
async function ctbRouteStopIds(code, dir) {
  const body = await fetchText(
    `https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB/${encodeURIComponent(code)}/${
      dir === "O" ? "outbound" : "inbound"
    }`,
    `ctb-route-stop-${code}-${dir}`,
  );
  if (!body) return [];
  try {
    return (JSON.parse(body)?.data ?? []).map((row) => String(row.stop).toUpperCase());
  } catch {
    return [];
  }
}

/**
 * Which direction does a `From …` section belong to?
 *
 * Its heading names the origin, which is what a rider reads, but the two feeds do not spell
 * the same places the same way ("Central (Star Ferry)" against "Central Ferry - Star Ferry").
 * The stop ids do agree, so a section is assigned to the direction whose published stop list
 * it reproduces: at least four fifths of its stops have to appear there, and the better of
 * the two directions wins. Anything less is left unassigned rather than guessed.
 */
function assignDirection(section, perDirection) {
  let best = null;
  for (const [dir, ids] of perDirection) {
    if (ids.length === 0) continue;
    const set = new Set(ids);
    const hits = section.ids.filter((id) => set.has(id)).length;
    const score = hits / section.ids.length;
    if (!best || score > best.score) best = { dir, score, hits };
  }
  return best && best.score >= 0.8 && best.hits >= 4 ? best : null;
}

/**
 * Which direction of the number a published stop table belongs to, and how sure we are.
 *
 * This used to be one test — 80% of the table's stops had to appear in one of the feed's two
 * stop lists — which did two jobs badly. Filing a table under a direction is a question about
 * *where the table starts and ends*; whether its stops look like the feed's is a question about
 * how much the pattern differs. Using the second to answer the first threw away exactly the
 * tables that differ most: an express or peak-only run legitimately shares 25% of its stops
 * with the all-day service, so it was refused as "not this direction" and silently discarded,
 * taking its fares and its variant row with it. Measured on the 42 multi-page numbers: 18 of
 * 50 absent tables were refused this way (H1's "The Peninsula" at 8%).
 *
 * So the order is now evidence-then-similarity:
 *   1. The operator's own heading — `From X` matching an origin, or a destination (which means
 *      the other direction) — settles it outright.
 *   2. Otherwise the stops decide, but only when one direction genuinely fits better: a
 *      majority of the table, or a clear margin over the other direction.
 *   3. Anything still ambiguous is refused by `null` and named in the build log, because a
 *      table nobody can place is not the same thing as a table that is not there.
 */
function attributeDirection(section, wanted, perDirection) {
  const byOrigin = wanted.find((row) => samePlace(row.orig?.[0], section.from));
  if (byOrigin) return { dir: byOrigin.dir, why: "heading matches the origin", score: 1 };

  const byDest = wanted.find((row) => samePlace(row.dest?.[0], section.from));
  if (byDest) {
    const dir = byDest.dir === "O" ? "I" : "O";
    return { dir, why: "heading matches the destination", score: 1 };
  }

  const ranked = [...perDirection]
    .filter(([, ids]) => ids.length > 0)
    .map(([dir, ids]) => {
      const set = new Set(ids);
      const hits = section.ids.filter((id) => set.has(id)).length;
      return { dir, hits, score: hits / section.ids.length };
    })
    .sort((a, b) => b.score - a.score || b.hits - a.hits);

  const [best, next] = ranked;
  if (!best || best.hits < 4) return null;
  const lead = best.score - (next?.score ?? 0);
  if (best.score >= 0.5 || (best.score >= 0.25 && lead >= 0.2)) {
    return {
      dir: best.dir,
      why: `${(best.score * 100).toFixed(0)}% of its stops are on this direction`,
      score: best.score,
    };
  }
  return null;
}

function loadCtbFares() {
  if (!existsSync(CTB_FARES_FILE)) {
    console.log("Citybus: data/ctb-fares.json missing — run scripts/build-ctb-fares.mts");
    return null;
  }
  return JSON.parse(readFileSync(CTB_FARES_FILE, "utf8"));
}

/**
 * Which published fare table belongs to which direction of the feed, and what it says.
 *
 * A table names its own origin and destination, but the sources spell places differently and
 * a circular run ("OI") serves both directions from one list, so the stop ids decide: a table
 * belongs to a direction when at least four fifths of its stops appear in that direction's
 * published list. The closest table wins; the others only fill stops it does not price.
 */
function ctbPricesFor(code, published, perDirection) {
  const byDir = new Map();
  const tables = published?.tables?.[code] ?? [];
  const scored = [];
  for (const table of tables) {
    const priced = table.f.some((fare) => Number.isFinite(fare) && fare > 0);
    if (!priced) continue;
    for (const dir of table.dir === "OI" ? ["O", "I"] : [table.dir]) {
      const ids = perDirection.get(dir);
      if (!ids) continue;
      const set = new Set(ids);
      const hits = table.ids.filter((id) => set.has(id)).length;
      const score = hits / Math.max(1, table.ids.length);
      if (score >= 0.8 && hits >= 4) scored.push({ dir, score, table });
    }
  }
  scored.sort((a, b) => b.score - a.score || b.table.ids.length - a.table.ids.length);
  for (const { dir, table } of scored) {
    const prices = byDir.get(dir) ?? new Map();
    table.ids.forEach((id, i) => {
      const fare = table.f[i];
      if (!Number.isFinite(fare) || fare <= 0) return;
      if (!prices.has(id)) prices.set(id, fare);
    });
    byDir.set(dir, prices);
  }
  return byDir;
}

async function buildCtb(codes, rowsByCode) {
  const published = loadCtbFares();
  console.log(
    `Citybus: ${codes.length} numbers, patterns from the operator's pages, ` +
      `prices from ${published?.source?.name ?? "an unbuilt fare list"}`,
  );
  const out = {};
  const sectionsOut = {};
  /** Tables that could not be placed in a direction, named rather than dropped in silence. */
  const refused = [];
  let done = 0;
  await pool(codes, 3, async ({ code, patterns }) => {
    const wanted = rowsByCode.get(code) ?? [];
    if (wanted.length === 0) return;
    const perDirection = new Map();
    for (const dir of ["O", "I"]) {
      const ids = await ctbRouteStopIds(code, dir);
      if (ids.length > 0) perDirection.set(dir, ids);
    }

    const prices = ctbPricesFor(code, published, perDirection);

    /** dir -> [section], best score first, one entry per distinct stop list. */
    const found = new Map();
    const pageCandidates = await ctbPatternPages(code, patterns, fetchText, (warning) => {
      staleSourceWarnings.push({ ...warning, staleAgeHours: null });
      console.warn(
        `Citybus route search failed; using enumerated route types for ${code}: ${warning.reason}`,
      );
    });
    for (const { routetype, company } of pageCandidates) {
      const url = `${CTB_INFO}?intLangID=1&searchtype=1&routenumber=${encodeURIComponent(
        code,
      )}&route=${encodeURIComponent(code)}&routetype=${routetype}&company=${company}`;
      const body = await fetchText(url, url, 4, true);
      if (!body || body.length < 20000) continue;
      for (const section of ctbSectionsFromPage(body)) {
        // A section is one direction of the number; see `attributeDirection` for how it is
        // placed, and note that a refusal is recorded rather than swallowed.
        const placed = attributeDirection(section, wanted, perDirection);
        if (!placed) {
          refused.push({
            code,
            page: `${routetype}|${company}`,
            from: section.from,
            stops: section.ids.length,
          });
          continue;
        }
        const list = found.get(placed.dir) ?? [];
        const signature = section.ids.join(",");
        if (!list.some((entry) => entry.signature === signature)) {
          list.push({ score: placed.score, section, signature, why: placed.why });
        }
        found.set(placed.dir, list);
      }
      // Pace the legacy Citybus page requests; a too-fast burst can turn transient resets into
      // a failed full-source refresh before KV publication.
      await sleep(500);
    }

    for (const [dir, list] of found) {
      // Best match to the feed's own stop list is the row the app already had; the others
      // are the patterns that run a different set of stops from the same origin.
      list.sort((a, b) => b.score - a.score);
      const [best] = list;
      const priced = prices.get(dir);
      // A stop the current list does not price keeps a zero, which the catalogue reads as
      // "nothing to show" — the page's own figure is never used to fill the hole.
      const price = (ids) => ids.map((id) => priced?.get(id) ?? 0);
      const feedIds = perDirection.get(dir);
      const primaryIds = feedIds && feedIds.length > 0 ? feedIds : best.section.ids;
      out[`${code}|${dir}`] = { ids: primaryIds, f: price(primaryIds) };
      if (list.length > 1) {
        sectionsOut[`${code}|${dir}`] = list.map((entry) => ({
          from: entry.section.from,
          ids: entry.section.ids,
          f: price(entry.section.ids),
        }));
      }
    }

    // A number whose pages render no section (the site never listed it, or renders nothing
    // for it) still has a current price, and the stop it belongs to should show it.
    for (const [dir, priced] of prices) {
      if (found.has(dir)) continue;
      const feedIds = perDirection.get(dir) ?? [];
      if (feedIds.length === 0) continue;
      out[`${code}|${dir}`] = { ids: feedIds, f: feedIds.map((id) => priced.get(id) ?? 0) };
    }
    done += 1;
    if (done % 100 === 0) console.log(`  ${done}/${codes.length}`);
  });
  console.log(
    `  stop tables for ${Object.keys(out).length} Citybus directions, ` +
      `${Object.keys(sectionsOut).length} of them running more than one pattern`,
  );
  if (refused.length > 0) {
    console.log(
      `  refused ${refused.length} stop tables that could not be placed in a direction: ` +
        refused
          .slice(0, 8)
          .map((entry) => `${entry.code} "${entry.from}" (${entry.stops})`)
          .join(", ") +
        (refused.length > 8 ? ", …" : ""),
    );
  }
  return { out, sectionsOut };
}

function samePlace(a, b) {
  const norm = (v) =>
    String(v ?? "")
      .toLowerCase()
      .replace(/\(circular\)/g, "")
      .replace(/[^a-z0-9]+/g, "");
  return norm(a) !== "" && norm(a) === norm(b);
}

/* ------------------------------------------------------------------------ main -- */

const catalogue = JSON.parse(readFileSync(ROUTES_FILE, "utf8")).routes;
const stopIndex = JSON.parse(readFileSync(STOPS_FILE, "utf8"));
const fares = existsSync(FARES_FILE)
  ? JSON.parse(readFileSync(FARES_FILE, "utf8"))
  : { kmb: {}, ctb: {} };

const stopNames = new Map(
  stopIndex.stops.filter((s) => s.o === "KMB").map((s) => [s.id, s.n?.[0] ?? s.name ?? ""]),
);

const kmbRows = catalogue.filter((r) => r.o === "KMB");
const ctbRows = catalogue.filter((r) => r.o === "CTB");
const rowsByCode = new Map();
for (const row of ctbRows) {
  const list = rowsByCode.get(row.code) ?? [];
  list.push(row);
  rowsByCode.set(row.code, list);
}
const ctbCodes = [...rowsByCode.entries()].map(([code, rows]) => ({
  code,
  patterns: fares.ctb?.[code]?.patterns ?? [],
  rows,
}));

const kmb = onlyCtb ? {} : await buildKmb(kmbRows, stopNames);
const ctbBuild = onlyKmb ? { out: {}, sectionsOut: {} } : await buildCtb(ctbCodes, rowsByCode);
const ctb = ctbBuild.out;

// Keep the last successful alignment for any route this run could not read. KMB's special and
// seasonal routes can disappear from both the route list and route-stop feed together, and a
// transient name mismatch must not erase a previously verified native stop/fare sequence. New
// alignments always win; the stale copy is only the fallback for a missing one.
const previous: FareStopsFile = existsSync(OUT_FILE)
  ? (JSON.parse(readFileSync(OUT_FILE, "utf8")) as FareStopsFile)
  : {};

const out = {
  version: 1,
  generatedAt: new Date().toISOString(),
  note:
    "Per-stop boarding fares, in stop order, aligned to operator stop ids. " +
    "KMB/LWB from search.kmb.hk's stop list joined by name+position to data.etabus.gov.hk's " +
    "route-stop; Citybus from citybus.com.hk's route page.",
  sourceWarnings: staleSourceWarnings,
  kmb: onlyCtb ? (previous.kmb ?? {}) : { ...(previous.kmb ?? {}), ...kmb },
  ctb: onlyKmb ? (previous.ctb ?? {}) : ctb,
  /**
   * Citybus only: every distinct stop list the operator publishes for a number and
   * direction, best match to the feed first. A second entry means this number really does
   * run two different journeys — the closest thing it has to KMB's `service_type`.
   */
  ctbSections: onlyKmb ? (previous.ctbSections ?? {}) : ctbBuild.sectionsOut,
};
writeFileSync(OUT_FILE, JSON.stringify(out));

const entries: FareTable[] = [
  ...Object.values(out.kmb as Record<string, FareTable>),
  ...Object.values(out.ctb as Record<string, FareTable>),
];
const stops = entries.reduce((n, e) => n + e.ids.length, 0);
const discountable = entries.filter((e) => new Set(e.f).size > 1).length;
console.log(
  `✔ ${Object.keys(kmb).length} KMB/LWB variants + ${Object.keys(ctb).length} Citybus directions, ` +
    `${stops} priced stops, ${discountable} with a sectional fare — ${(JSON.stringify(out).length / 1024).toFixed(0)} kB`,
);
