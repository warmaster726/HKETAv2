#!/usr/bin/env node
/**
 * Fetch the operator's own variant list for Citybus numbers, into `.cache/ctb-mobile/`.
 *
 * The endpoints and their token format are documented in `docs/citybus-mobile-api.md`. This
 * script only fetches and stores: what to do with the result is `plan-ctb-variants.mts`'s
 * question, so the two can be argued about separately.
 *
 * Sequential on purpose. The route search is stored in the session, so `lid` means "row N of
 * the last search this session ran" — running workers against one cookie silently returns
 * another number's variants, which is how a first census under-reported by a third.
 *
 *   tsx scripts/fetch-ctb-mobile-variants.mts 6 12 796X     # named numbers
 *   tsx scripts/fetch-ctb-mobile-variants.mts --all          # every Citybus number we carry
 *   tsx scripts/fetch-ctb-mobile-variants.mts --all --refresh
 *   tsx scripts/fetch-ctb-mobile-variants.mts --all --names  # the operator's English names only
 *
 * Resumable: numbers already in the cache are skipped unless `--refresh` is given.
 *
 * `--names` is the cheap pass. The operator publishes each journey's own name in `getvariance`,
 * in Chinese at `l=0` and in English at `l=1` ("Departure via Chi Fu Fa Yuen"), and that name is
 * the only description of a pattern the operator actually writes. Fetching it costs one search
 * plus one variant call per number — no stop lists — so it can be refreshed on its own, and the
 * journeys already in the cache keep everything else they hold.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import type { RouteIndexFile } from "./lib/data-types.mts";
import {
  ctbMobileCensusRefreshMode,
  ctbMobileCensusTargets,
  ctbMobileNameTargets,
  ctbMobileNamesRefreshMode,
} from "./lib/ctb-mobile-cache-policy.mts";

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");
const CACHE = join(ROOT, ".cache", "ctb-mobile", "variants.json");
const BASE = "https://mobile.citybus.com.hk/nwp3/";
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) " +
  "Version/17.0 Mobile/15E148 Safari/604.1";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    all: { type: "boolean", default: false },
    refresh: { type: "boolean", default: false },
    names: { type: "boolean", default: false },
    "refresh-if-stale": { type: "boolean", default: false },
    "require-complete": { type: "boolean", default: false },
    delay: { type: "string", default: "300" },
  },
});
const DELAY_MS = Number(values.delay);

interface CachedStop {
  id: string;
  seq: number;
  adult: number | null;
  child: number | null;
  elderly: number | null;
}
interface CachedJourney {
  key: string;
  name: string;
  nameEn: string | null;
  dir: string;
  token?: string;
  stops: CachedStop[];
}
type NumberCache = Record<string, CachedJourney[] | { error: string }>;
interface CacheFile {
  fetchedAt?: string;
  namesAt?: string;
  /** Bounds resumable retries; a persistent failure still triggers a full 14-day refresh. */
  refreshProgressAt?: string;
  namesProgressAt?: string;
  requests?: number;
  numbers: NumberCache;
  refreshErrors?: Record<string, string>;
  nameErrors?: Record<string, string>;
}

let cookie = "";
let requests = 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(path) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    requests += 1;
    try {
      const res = await fetch(BASE + path, {
        signal: AbortSignal.timeout(20_000),
        headers: {
          "user-agent": UA,
          accept: "*/*",
          "x-requested-with": "XMLHttpRequest",
          referer: `${BASE}index.php?mp=i5`,
          ...(cookie ? { cookie } : {}),
        },
      });
      for (const raw of res.headers.getSetCookie?.() ?? []) {
        const pair = raw.split(";")[0];
        const name = pair.split("=")[0];
        cookie = cookie
          .split("; ")
          .filter((p) => p && p.split("=")[0] !== name)
          .concat(pair)
          .join("; ");
      }
      if (!res.ok) {
        const error = new Error(`HTTP ${res.status} for ${path}`);
        if (res.status !== 429 && res.status < 500) throw error;
        lastError = error;
      } else {
        const text = await res.text();
        await sleep(DELAY_MS);
        return text;
      }
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (/^HTTP (?!429|5\d\d)/.test(message)) throw error;
    }
    if (attempt < 3) await sleep(500 * 2 ** (attempt - 1));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Rows of the search result whose own number is exactly `code` — the search is a prefix match.
 *
 * `l` is the response language: 0 Chinese, 1 English, 2 simplified Chinese. The row's number is
 * the same in all three, which is why the same `lid` indexes the same direction either way.
 */
async function directions(code, l = 0) {
  const html = await get(
    `routesearch.php?rtype=&skey=${encodeURIComponent(code)}&l=${l}&savecookie=`,
  );
  const lids = [];
  for (const chunk of html.split('id="stopname_').slice(1)) {
    const lid = chunk.split('"')[0];
    if (/color: black;">([^<]+)</.exec(chunk)?.[1]?.trim() === code) lids.push(lid);
  }
  return [...new Set(lids)];
}

async function variantsOf(lid, code, l = 0) {
  const html = await get(`getvariance.php?lid=${lid}&l=${l}&cur=0&rdv=&bound=`);
  const seen = new Map();
  for (const match of html.matchAll(/showroute1\('([^']+)'/g)) {
    const fields = match[1].split("||");
    const key = fields[2] ?? "";
    if (key.split("-")[0] !== code || seen.has(key)) continue;
    const meta = (fields[4] ?? "").split("***");
    seen.set(key, {
      key,
      name: fields[3] ?? "",
      dir: meta[meta.length - 1] ?? "",
      token: match[1],
    });
  }
  return [...seen.values()];
}

/**
 * The stops of one variant, with what each costs to board there.
 *
 * Every row carries its fares in its title: 「1-赤柱監獄, 東頭灣道成人 11.4 小童 5.7 長者 5.7」.
 * They arrive with the stop list, so a variant's price is not a second request — which is the
 * whole reason fares are worth thinking about here at all.
 */
async function stopsOf(token) {
  const html = await get(`getstopinroute.php?l=0&info=${encodeURIComponent(token)}&cur=0`);
  const rows = [];
  for (const match of html.matchAll(/<tr id="slist(\d{6})-(\d+)" title="([^"]*)"/g)) {
    const title = match[3];
    const tariff = (label) => {
      const value = Number(new RegExp(`${label}\\s*([\\d.]+)`).exec(title)?.[1] ?? NaN);
      return Number.isFinite(value) ? value : null;
    };
    rows.push({
      id: match[1],
      seq: Number(match[2]),
      adult: tariff("成人"),
      child: tariff("小童"),
      elderly: tariff("長者"),
    });
  }
  return rows;
}

/**
 * The operator's English name for each journey of one number-direction.
 *
 * Same call as the Chinese list, one language over. Kept as a separate lookup rather than a
 * second cache because the key is identical either way — `7-CEF-3` is `7-CEF-3` in both — so the
 * two languages can be joined later without guessing which variant a name belongs to.
 */
async function englishNames(lid, code) {
  const names = new Map();
  for (const variant of await variantsOf(lid, code, 1)) names.set(variant.key, variant.name);
  return names;
}

async function fetchNumber(code) {
  const rows = [];
  for (const lid of await directions(code)) {
    const english = await englishNames(lid, code);
    for (const variant of await variantsOf(lid, code)) {
      rows.push({
        key: variant.key,
        name: variant.name,
        nameEn: english.get(variant.key) ?? null,
        dir: variant.dir,
        stops: await stopsOf(variant.token),
      });
    }
  }
  return rows;
}

/**
 * Attach the English names to journeys already in the cache, fetching nothing else.
 *
 * A journey the English list does not mention keeps a null rather than its Chinese name in the
 * English slot: the app prints the operator's own sentence or nothing, and a Chinese name
 * repeated into an English field is how a mixed-language label got shipped last time.
 */
async function attachEnglishNames(
  numbers: NumberCache,
  codes: string[],
  onProgress?: (code: string, error: string | undefined) => void,
): Promise<{ named: number; unnamed: number; errors: Record<string, string> }> {
  let named = 0;
  let unnamed = 0;
  const errors: Record<string, string> = {};
  for (const code of codes) {
    const rows = numbers[code];
    if (!Array.isArray(rows)) continue;
    try {
      const english = new Map();
      for (const lid of await directions(code, 1)) {
        for (const [key, name] of await englishNames(lid, code)) english.set(key, name);
      }
      for (const row of rows) {
        const name = english.get(row.key);
        if (typeof name === "string" && name.trim()) {
          row.nameEn = name.trim();
          named += 1;
        } else {
          row.nameEn = null;
          unnamed += 1;
        }
      }
    } catch (error) {
      // Keep the previous names for this number; the checkpoint records that they are stale.
      errors[code] = error instanceof Error ? error.message : String(error);
      console.error(`\n  ${code} names: ${errors[code]}`);
    }
    onProgress?.(code, errors[code]);
  }
  return { named, unnamed, errors };
}

/**
 * Every Citybus number we know of, from every list we keep.
 *
 * `data/fares.json` alone was the source, and it holds only the numbers with a current price
 * — 378 of the 410 in the catalogue, the rest being the 42 the operator no longer sells or
 * prices where we cannot read. A number with no fare can still run two patterns, so the
 * census has to start from the union: the price list, the catalogue, and the operator's own
 * fare scrape.
 */
function allCitybusNumbers() {
  const codes = new Set<string>();
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const code of list)
      if (typeof code === "string" || typeof code === "number") codes.add(String(code));
  };
  const read = (name: string): Record<string, unknown> | null => {
    const file = join(ROOT, "data", name);
    if (!existsSync(file)) return null;
    try {
      const value: unknown = JSON.parse(readFileSync(file, "utf8"));
      return value !== null && typeof value === "object"
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  const fareBook = read("fares.json");
  const ctbFareBook = fareBook?.ctb;
  add(Object.keys(ctbFareBook !== null && typeof ctbFareBook === "object" ? ctbFareBook : {}));
  const ctbFares = read("ctb-fares.json");
  add(Object.keys(ctbFares ?? {}));
  const routeIndex = read("routes.index.json") as RouteIndexFile | null;
  add((routeIndex?.routes ?? []).filter((row) => row.o === "CTB").map((row) => row.code));
  return [...codes].sort((a, b) => {
    const na = Number.parseInt(a, 10);
    const nb = Number.parseInt(b, 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

const codes = values.all ? allCitybusNumbers() : positionals.filter((arg) => !arg.startsWith("--"));
if (codes.length === 0) {
  console.error("usage: tsx scripts/fetch-ctb-mobile-variants.mts <number>... | --all [--refresh]");
  process.exit(2);
}

const previous: CacheFile = existsSync(CACHE)
  ? (JSON.parse(readFileSync(CACHE, "utf8")) as CacheFile)
  : { numbers: {} };
// The build owns its own bounded freshness policy. A complete cache inside the 14-day window is
// reused, a recent partial cache resumes only its failed/missing work, and stale or persistently
// failing work is refreshed completely. Keeping that decision here leaves the publishing workflow
// as a plain source-build pipeline rather than a second cache-policy implementation.
if (values["refresh-if-stale"]) {
  const mode = values.names
    ? ctbMobileNamesRefreshMode(previous, Date.now(), undefined, codes)
    : ctbMobileCensusRefreshMode(previous, Date.now(), undefined, codes);
  if (mode === "reuse") {
    console.error("Reusing the complete Citybus mobile cache (inside the 14-day window).");
    process.exit(0);
  }
  if (mode === "refresh") values.refresh = true;
  else console.error("Resuming only failed or missing Citybus mobile cache work.");
}
// A refresh updates entries in place. Unprocessed numbers therefore keep their last complete
// response if the runner is interrupted, instead of turning the cache into a partial census.
const numbers: NumberCache = { ...previous.numbers };
const refreshErrors: Record<string, string> = { ...previous.refreshErrors };
const nameErrors: Record<string, string> = { ...previous.nameErrors };
if (values.all) {
  // The cache describes the current catalogue universe. Routes retired from every source list
  // must not survive forever as stale variants or permanent refresh errors.
  const current = new Set(codes);
  for (const code of Object.keys(numbers)) if (!current.has(code)) delete numbers[code];
  for (const code of Object.keys(refreshErrors)) if (!current.has(code)) delete refreshErrors[code];
  for (const code of Object.keys(nameErrors)) if (!current.has(code)) delete nameErrors[code];
}
for (const code of codes) {
  if (!Array.isArray(numbers[code])) {
    refreshErrors[code] ??= "missing from the previous mobile census";
  }
}

let refreshProgressAt = previous.refreshProgressAt;
let namesProgressAt = previous.namesProgressAt;
const writeCheckpoint = (
  fetchedAt: string | undefined,
  namesAt: string | undefined,
  errors: Record<string, string>,
  englishErrors: Record<string, string>,
) => {
  mkdirSync(dirname(CACHE), { recursive: true });
  const temporary = `${CACHE}.tmp`;
  writeFileSync(
    temporary,
    JSON.stringify(
      {
        fetchedAt,
        namesAt,
        refreshProgressAt,
        namesProgressAt,
        requests,
        numbers,
        refreshErrors: errors,
        nameErrors: englishErrors,
      },
      null,
      1,
    ),
  );
  renameSync(temporary, CACHE);
};

// A full refresh is only complete when every route has been re-read in this run. Mark the whole
// census pending before the first request, so an interrupted runner cannot leave unprocessed
// routes looking fresh and a later run cannot mistake them for a complete 14-day snapshot.
// `--refresh` means the same thing for a names-only pass, so it must not dirty the route census.
if (values.refresh && !values.names) {
  refreshProgressAt = new Date().toISOString();
  for (const code of codes) refreshErrors[code] = "pending full census refresh";
  writeCheckpoint(previous.fetchedAt, previous.namesAt, refreshErrors, nameErrors);
}

if (values.names) {
  // Without errors this is a full pass. With errors it is a resume: only the failed/pending
  // numbers are fetched, while completed names remain untouched in the checkpoint. A number
  // absent from the census cannot be named here; record it so --require-complete fails rather
  // than letting a partial cache look like a complete English-name snapshot.
  for (const code of codes) {
    if (!Array.isArray(numbers[code])) {
      nameErrors[code] = "missing from the mobile census";
    }
  }
  const forceNames = values.refresh || Object.keys(nameErrors).length === 0;
  if (forceNames) namesProgressAt = new Date().toISOString();
  const targets = ctbMobileNameTargets(numbers, nameErrors, codes, forceNames);
  console.error(
    `${targets.length} number(s) in the cache to name${forceNames ? "" : " (resuming failed names)"}`,
  );
  for (const code of targets) nameErrors[code] = "pending English name refresh";
  writeCheckpoint(previous.fetchedAt, previous.namesAt, refreshErrors, nameErrors);
  let namedProgress = 0;
  const { named, unnamed, errors } = await attachEnglishNames(numbers, targets, (code, error) => {
    if (error) nameErrors[code] = error;
    else delete nameErrors[code];
    namedProgress += 1;
    if (namedProgress % 5 === 0 || namedProgress === targets.length) {
      // Keep completed English lookups; a rerun must not repeat every name after one bad page.
      writeCheckpoint(previous.fetchedAt, previous.namesAt, refreshErrors, nameErrors);
    }
  });
  for (const code of targets) {
    if (errors[code]) nameErrors[code] = errors[code];
    else delete nameErrors[code];
  }
  const namesComplete = Object.keys(nameErrors).length === 0;
  const namesAt = namesComplete ? new Date().toISOString() : previous.namesAt;
  if (namesComplete) namesProgressAt = namesAt;
  writeCheckpoint(previous.fetchedAt, namesAt, refreshErrors, nameErrors);
  console.error(
    `wrote ${CACHE}: ${named} journey(s) named in English, ${unnamed} without a name, ${requests} requests`,
  );
  if (values["require-complete"] && Object.keys(nameErrors).length > 0) {
    console.error(
      `English journey-name refresh incomplete for: ${Object.keys(nameErrors).join(" ")}`,
    );
    process.exit(1);
  }
  process.exit(0);
}

const todo = ctbMobileCensusTargets(numbers, refreshErrors, codes, values.refresh);

console.error(
  `${codes.length} number(s), ${todo.length} to fetch${values.refresh ? " (refresh)" : ""}`,
);
let done = 0;
for (const code of todo) {
  try {
    numbers[code] = await fetchNumber(code);
    delete refreshErrors[code];
    delete nameErrors[code];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`\n  ${code}: ${message}`);
    if (!Array.isArray(numbers[code])) numbers[code] = { error: message };
    refreshErrors[code] = message;
  }
  done += 1;
  if (done % 5 === 0 || done === todo.length) {
    // Persist small batches so an interrupted runner can resume without repeating completed routes.
    writeCheckpoint(previous.fetchedAt, previous.namesAt, refreshErrors, nameErrors);
    console.error(`  ${done}/${todo.length} (${requests} requests)`);
  }
}
const failed = codes.filter((code) => !Array.isArray(numbers[code]) || refreshErrors[code]).length;
const completedAt =
  failed === 0 && (todo.length > 0 || !previous.fetchedAt)
    ? new Date().toISOString()
    : previous.fetchedAt;
const namesAt =
  failed === 0 && (todo.length > 0 || !previous.namesAt) ? completedAt : previous.namesAt;
writeCheckpoint(completedAt, namesAt, refreshErrors, nameErrors);
console.error(
  `wrote ${CACHE}: ${Object.keys(numbers).length} numbers, ${requests} requests, ${failed} failed`,
);
if (values["require-complete"] && failed > 0) {
  console.error(
    `Citybus mobile census incomplete for: ${codes
      .filter((code) => !Array.isArray(numbers[code]) || refreshErrors[code])
      .join(" ")}`,
  );
  process.exit(1);
}
