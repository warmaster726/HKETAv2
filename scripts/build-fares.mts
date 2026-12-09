#!/usr/bin/env node
/**
 * Fares, and Citybus service variants.
 *
 * Neither of the two open-data feeds carries a fare, and Citybus's feed carries no service
 * types at all, so both have to come from the operators' own published pages:
 *
 *   KMB / LWB   https://search.kmb.hk/KMBWebSite/Function/FunctionRequest.ashx
 *                 ?action=getstops&route=<CODE>&bound=<1|2>&serviceType=<NN>
 *               Every stop row carries `AirFare`, the fare paid by boarding *there* — so the
 *               first stop's value is the full fare and the rest is a sectional table.
 *               LWB rides the same endpoint (A41 answers here).
 *
 *   Citybus     The operator's site only contributes the *remarks* now — one row per service
 *               pattern carrying the variant description the open data omits ("Monday to
 *               Friday only, Morning Peak only"). Its fares are not used: that page is a
 *               snapshot of a site retired years ago and still prices route 101 at $9.8 where
 *               KMB, on the same bus, says $12.9. Prices come from `data/ctb-fares.json`,
 *               written by `scripts/build-ctb-fares.mts` from a list that is maintained.
 *
 * Writes `data/fares.json`, which `scripts/build-stop-index.mts` folds into the route
 * catalogue. Everything is cached under `.cache/fares`, so a re-run costs only what changed
 * and a 403 or a dropped socket is a retry rather than a verdict.
 *
 *   tsx scripts/build-fares.mts                 # everything (cached)
 *   tsx scripts/build-fares.mts --kmb-only
 *   tsx scripts/build-fares.mts --ctb-only
 *   tsx scripts/build-fares.mts --refresh       # ignore the cache
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CtbFarePattern,
  FareNumberEntry,
  RouteIndexFile,
  RouteRow,
} from "./lib/data-types.mts";
import { fetchCachedSourceText } from "./lib/cached-source.mts";
import { ctbPageFetchPolicy, ctbPageRequestHeaders } from "./lib/ctb-pattern-pages.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES_FILE = join(ROOT, "data", "routes.index.json");
const OUT_FILE = join(ROOT, "data", "fares.json");
const CACHE = join(ROOT, ".cache", "fares");
const CTB_FARES_FILE = join(ROOT, "data", "ctb-fares.json");
const refresh = process.argv.includes("--refresh");
const onlyKmb = process.argv.includes("--kmb-only");
const onlyCtb = process.argv.includes("--ctb-only");

mkdirSync(CACHE, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Cached GET. Complete pages are reusable for 14 days; a transient failure may use a page up
 * to 45 days old. Permanent refusals and a cold cache still fail closed.
 */
async function fetchText(url, { cacheKey = url, tries = 4 } = {}) {
  const file = join(CACHE, `${cacheKey.replace(/[^a-z0-9]+/gi, "_").slice(0, 180)}.txt`);
  const result = await fetchCachedSourceText(url, {
    cachePath: file,
    refresh,
    // The CLI's --refresh bypasses the freshness window; ordinary runs reuse 14-day pages.
    maxCacheAgeMs: refresh ? 0 : 14 * 24 * 60 * 60 * 1000,
    staleIfTransientError: true,
    maxStaleAgeMs: 45 * 24 * 60 * 60 * 1000,
    ...ctbPageFetchPolicy(url, tries),
    headers: {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      "accept-language": "en,zh-HK;q=0.8",
      ...ctbPageRequestHeaders(url),
    },
  });
  return result.text;
}

async function pool(items, limit, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

/* ------------------------------------------------------------------ KMB / LWB -- */

const KMB_EP = "https://search.kmb.hk/KMBWebSite/Function/FunctionRequest.ashx";

/**
 * Full fare and the sectional table for one route / direction / service type.
 *
 * `AirFare` is the fare paid by boarding at that stop, which is why it falls along the
 * route: 1A is $8.2 at the origin and $5.8 two stops from Star Ferry. Only the full fare is
 * kept for now — one number per variant is what the route screen shows.
 */
async function kmbFare(code, bound, serviceType) {
  const url = `${KMB_EP}?action=getstops&route=${encodeURIComponent(code)}&bound=${bound}&serviceType=${String(
    serviceType,
  ).padStart(2, "0")}`;
  const body = await fetchText(url);
  if (!body) return null;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const stops = parsed?.data?.routeStops;
  if (!Array.isArray(stops) || stops.length === 0) return null;
  const fares = stops.map((s) => Number(s.AirFare)).filter((n) => Number.isFinite(n) && n > 0);
  if (fares.length === 0) return null;
  return {
    // The first stop's fare is the end-to-end fare; anything above it would be a data error.
    fare: Math.max(...fares),
    count: stops.length,
  };
}

async function buildKmbFares() {
  const rows = JSON.parse(readFileSync(ROUTES_FILE, "utf8")).routes.filter(
    (r) => r.o === "KMB" || r.o === "LWB",
  );
  console.log(`KMB/LWB: ${rows.length} route variants to price`);
  const out = {};
  let done = 0;
  let missing = 0;
  await pool(rows, 5, async (row) => {
    const bound = row.dir === "O" ? 1 : 2;
    const serviceType = row.st ?? 1;
    const result = await kmbFare(row.code, bound, serviceType);
    if (result) out[`${row.code}|${row.dir}|${serviceType}`] = result.fare;
    else missing += 1;
    done += 1;
    if (done % 200 === 0) console.log(`  ${done}/${rows.length}`);
    await sleep(90);
  });
  console.log(`  priced ${Object.keys(out).length}, no fare published for ${missing}`);
  return out;
}

/* --------------------------------------------------------------------- Citybus -- */

const CTB_EP = "https://www.citybus.com.hk/routes/routesearch.aspx";

const stripTags = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Every service pattern Citybus publishes under one number.
 *
 * The number search has two shapes, and which one you get is itself information:
 *
 *   results list   several numbers match the query (typing `1` offers 1, 1P, 10, 101 …), so
 *                  the page lists rows of Route No. | Route Details | Adult Fare | Operator |
 *                  Remarks. Filtering to the exact number leaves one row per *service
 *                  pattern* — this is where a remark such as "Monday to Friday only, Morning
 *                  Peak only" lives, and why 1P appears twice.
 *
 *   inline detail  exactly one number matches, so the site skips the list and renders the
 *                  route page in place: a per-stop Adult/Child/Senior table. There are no
 *                  remarks here because there is only one pattern to remark on. The full
 *                  fare is the highest adult fare in the table.
 *
 * Both layouts are parsed; a code that answers neither has nothing published.
 */
function splitRouteContent(text) {
  // "Felix Villas-- Happy Valley (Upper)", "A-> B", and a bare "A - B" all occur.
  const parts = text
    .split(/\s*(?:--|→|->|–)\s*|\s+-\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 2) return [parts[0], parts.slice(1).join(" - ")];
  return [text.trim(), ""];
}

function ctbFromResultsList(body, code) {
  const rows = [];
  for (const match of body.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [...match.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (cells.length < 4) continue;
    const link =
      /routeinfo\.aspx\?[^'"]*?route=([^&'"]+)[^'"]*?routetype=([^&'"]+)[^'"]*?company=([^&'"]+)/i.exec(
        cells[0] ?? "",
      );
    if (!link) continue;
    if (stripTags(cells[0]).toUpperCase() !== code.toUpperCase()) continue;
    const fare = Number(stripTags(cells[2] ?? "").replace(/[^0-9.]/g, ""));
    const [from, to] = splitRouteContent(stripTags(cells[1] ?? ""));
    rows.push({
      routetype: link[2],
      company: link[3],
      from,
      to,
      fare: Number.isFinite(fare) && fare > 0 ? fare : null,
      note: stripTags(cells[4] ?? ""),
    });
  }
  return rows;
}

/** The route page: one section per pattern, each headed `From <origin>` above a stop table. */
function ctbFromDetail(body) {
  const number = /class=["']route_no["'][^>]*>([^<]+)</i.exec(body)?.[1]?.trim() ?? "";
  const adultHeaders = [...body.matchAll(/<b>\s*Adult\s*<\/b>/gi)];
  if (adultHeaders.length === 0) return null;

  // Each stop table runs until the next section or the fare-remark block.
  const bounds = [...body.matchAll(/From\s+([^<&]{2,90}?)\s*(?:&nbsp;)?\s*<\//gi)]
    .map((m) => ({ at: m.index, from: stripTags(m[1]) }))
    .filter((m) => m.from.length > 1);

  const patterns = [];
  for (let i = 0; i < adultHeaders.length; i += 1) {
    const start = adultHeaders[i].index;
    const stop = adultHeaders[i + 1]?.index ?? body.length;
    const remarkAt = body.slice(start, stop).search(/Fare Remark/i);
    const table = body.slice(start, remarkAt > 0 ? start + remarkAt : stop);

    // The per-stop table quotes the fare for boarding at each stop, child and senior at half,
    // so the largest amount is the end-to-end adult fare. Cells nest a second table (the
    // stop-photo link), which is why the amounts are counted rather than unpicked.
    let fare = 0;
    for (const m of table.matchAll(/\$([0-9]+(?:\.[0-9]+)?)/g)) {
      const value = Number(m[1]);
      if (Number.isFinite(value)) fare = Math.max(fare, value);
    }
    if (!fare) continue;

    const heading = bounds.filter((b) => b.at < start).pop();
    const ends = [...body.slice(start, stop).matchAll(/<span\s+class=["']hd["']>([^<]+)<\/span>/gi)]
      .map((m) => stripTags(m[1]))
      .filter(Boolean);
    patterns.push({
      routetype: "",
      company: "",
      from: heading?.from ?? "",
      to: ends[0] ?? "",
      fare,
      note: "",
    });
  }
  if (patterns.length === 0) return null;
  return patterns.map((p) => ({ ...p, number }));
}

/**
 * The detail page for one number, tried directly.
 *
 * Roughly a third of the numbers in the open-data feed answer the number search with nothing
 * — the legacy site's own route list is behind the feed — but `routeinfo.aspx` still renders
 * the route page when handed the number, the route and a `routetype` (D = all day, M morning
 * peak, P evening peak, S special). So the search result is a shortcut, not the only door.
 */
async function ctbDetailDirect(code) {
  for (const routetype of ["D", "M", "P", "S", "N"]) {
    for (const company of ["5", "7"]) {
      const url = `${CTB_EP.replace("routesearch", "routeinfo")}?intLangID=1&searchtype=1&routenumber=${encodeURIComponent(
        code,
      )}&route=${encodeURIComponent(code)}&routetype=${routetype}&company=${company}`;
      const body = await fetchText(url);
      if (!body || body.length < 20000) continue;
      const parsed = ctbFromDetail(body);
      if (parsed) return parsed;
      await sleep(120);
    }
  }
  return null;
}

async function ctbPatterns(code: string): Promise<CtbFarePattern[] | null> {
  const url = `${CTB_EP}?intLangID=1&searchtype=1&routenumber=${encodeURIComponent(code)}`;
  const body = await fetchText(url);
  if (body) {
    const listed = ctbFromResultsList(body, code);
    if (listed.length > 0) return listed.map((r) => ({ ...r, number: code }));
    const inline = ctbFromDetail(body);
    if (inline) return inline;
  }
  return ctbDetailDirect(code);
}

/** The maintained fare list, if it has been built: it, not the retired site, sets the price. */
function readCtbPrices() {
  if (!existsSync(CTB_FARES_FILE)) {
    console.log("Citybus: data/ctb-fares.json missing — run scripts/build-ctb-fares.mts first");
    return null;
  }
  return (
    (JSON.parse(readFileSync(CTB_FARES_FILE, "utf8")) as { numbers?: Record<string, number> })
      .numbers ?? {}
  );
}

async function buildCtbFares(codes: string[]): Promise<Record<string, FareNumberEntry>> {
  const prices = readCtbPrices() ?? {};
  console.log(`Citybus: ${codes.length} route numbers to describe, prices from ctb-fares.json`);
  const out: Record<string, FareNumberEntry> = {};
  let done = 0;
  let missing = 0;
  await pool(codes, 3, async (code) => {
    const patterns = await ctbPatterns(code);
    if (patterns) {
      // The price is the current list's, and the pattern rows carry no price of their own:
      // a stale number left beside a fresh one is how the old figure survives a refresh.
      out[code] = {
        fare: Number.isFinite(prices[code]) && prices[code] > 0 ? prices[code] : null,
        patterns: patterns.map((pattern) => ({ ...pattern, fare: null })),
      };
    } else {
      missing += 1;
    }
    done += 1;
    if (done % 100 === 0) console.log(`  ${done}/${codes.length}`);
    await sleep(200);
  });
  // A number the retired site never listed — every route opened since it froze — still has a
  // price, and that price alone is worth a row.
  let priceOnly = 0;
  for (const code of codes) {
    if (out[code]) continue;
    const fare = prices[code];
    if (!Number.isFinite(fare) || fare <= 0) continue;
    out[code] = { fare, patterns: [] };
    priceOnly += 1;
  }
  if (priceOnly > 0) console.log(`  ${priceOnly} numbers priced without a pattern page`);

  const all = Object.values(out).flatMap((entry) => entry.patterns ?? []);
  console.log(
    `  priced ${Object.values(out).filter((e) => e.fare).length} numbers, ` +
      `${all.filter((r) => r.note).length} variant remarks, ${missing} unanswered`,
  );
  return out;
}

/* ------------------------------------------------------------------------ main -- */

const catalogue = (JSON.parse(readFileSync(ROUTES_FILE, "utf8")) as RouteIndexFile).routes;
const ctbCodes: string[] = [
  ...new Set(catalogue.filter((r: RouteRow) => r.o === "CTB").map((r: RouteRow) => r.code)),
];

const kmb = onlyCtb ? {} : await buildKmbFares();
const ctb = onlyKmb ? {} : await buildCtbFares(ctbCodes);

// A one-sided run keeps the other half of the previous file: the two sources fail for
// different reasons and re-fetching a settled side to throw it away is a way to lose it.
const previous = existsSync(OUT_FILE) && !refresh ? JSON.parse(readFileSync(OUT_FILE, "utf8")) : {};

const out = {
  version: 1,
  generatedAt: new Date().toISOString(),
  /**
   * Where each figure came from and when it was read. A fare is only as good as the page it
   * was copied from, and the operators change them without telling anyone: TD republished its
   * minibus file on 2026-11-02 with 126 routes priced lower than the copy taken that morning.
   */
  sources: {
    kmb: {
      endpoint: "search.kmb.hk getstops (AirFare per stop)",
      readAt: new Date().toISOString(),
    },
    ctb: {
      endpoint: "data/ctb-fares.json (hkbus.app route and fare list); remarks from citybus.com.hk",
      readAt: new Date().toISOString(),
    },
  },
  note:
    "KMB/LWB full fare per (code, direction, service_type) from search.kmb.hk's stop list; " +
    "Citybus service patterns with their remarks and adult fares from citybus.com.hk.",
  kmb: onlyCtb ? (previous.kmb ?? {}) : kmb,
  ctb: onlyKmb ? (previous.ctb ?? {}) : ctb,
};

writeFileSync(OUT_FILE, JSON.stringify(out));
console.log(
  `✔ ${Object.keys(out.kmb).length} KMB/LWB fares, ${Object.keys(out.ctb).length} Citybus numbers -> ${OUT_FILE}`,
);
