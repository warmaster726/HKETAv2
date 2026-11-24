#!/usr/bin/env node
/**
 * How many Citybus patterns are we missing?
 *
 * The catalogue carries a second row for a number only when the operator publishes a second
 * *stop table* — not when it merely runs the same stops at different hours. That makes the
 * count of "variants" small, and this script answers the question that follows: small compared
 * to what? It opens every route page the fare scrape advertised for every multi-page number,
 * parses the stop tables out of them the same way `build-fare-stops.mts` does, and reports the
 * ones the catalogue does not carry — split by whether they would clear the 80%-overlap rule
 * the build uses to decide which direction a table belongs to.
 *
 * Usage:
 *   tsx scripts/audit-ctb-patterns.mts            (≈ 90 requests, about two minutes)
 *
 * The operator rate-limits: run it twice before believing a low number, because a throttled
 * page renders empty and an empty page looks exactly like a route with nothing to report.
 *   tsx scripts/audit-ctb-patterns.mts --json     machine-readable
 *
 * It writes nothing. The point is the number at the end.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FareStopsFile } from "./lib/data-types.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INFO = "https://www.citybus.com.hk/routes/routeinfo.aspx";
const FEED = "https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB";
const UA = { "user-agent": "Mozilla/5.0 (compatible; hketa-audit/1.0)" };
const asJson = process.argv.includes("--json");

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const stripTags = (value: string): string =>
  value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

const get = async (url: string, attempts = 2): Promise<string> => {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25_000) });
      if (response.ok) return await response.text();
    } catch {
      /* retry */
    }
    await sleep(400);
  }
  return "";
};

/** Stop tables on one route page, parsed exactly as the build parses them. */
interface PageSection { from: string; ids: string[] }
interface FarePatternRef { routetype?: string; company?: string }
interface MissingPattern {
  code: string;
  page: string;
  from: string;
  stops: number;
  dir: "O" | "I";
  best: number;
  gate: boolean;
  signature: string;
}

function sections(html: string): PageSection[] {
  const out: PageSection[] = [];
  const headings = [...html.matchAll(/From\s+([^<&]{2,90}?)\s*(?:&nbsp;)?\s*<\//gi)].map((m) => ({
    at: m.index,
    from: stripTags(m[1]),
  }));
  const tables = [...html.matchAll(/<b>\s*Adult\s*<\/b>/gi)].map((m) => m.index);
  for (let i = 0; i < tables.length; i += 1) {
    const start = tables[i];
    const stop = tables[i + 1] ?? html.length;
    const remarkAt = html.slice(start, stop).search(/Fare Remark/i);
    const table = html.slice(start, remarkAt > 0 ? start + remarkAt : stop);
    const heading = headings.filter((h) => h.at < start).pop();
    const marks = [...table.matchAll(/js_stopsupp\('([0-9A-Z]{6})'/gi)];
    const ids = [];
    for (let j = 0; j < marks.length; j += 1) {
      // A row with no fare is a drop-off-only stop; the build skips it too.
      const row = table.slice(marks[j].index, marks[j + 1]?.index ?? table.length);
      if ([...row.matchAll(/\$([0-9]+(?:\.[0-9]+)?)/g)].length === 0) continue;
      ids.push(marks[j][1].toUpperCase());
    }
    if (ids.length > 0) out.push({ from: heading?.from ?? "", ids });
  }
  return out;
}

const fares = (JSON.parse(readFileSync(join(ROOT, "data", "fares.json"), "utf8")) as {
  ctb?: Record<string, { patterns?: FarePatternRef[] }>;
}).ctb ?? {};
const raw = JSON.parse(readFileSync(join(ROOT, "data", "fare-stops.json"), "utf8")) as FareStopsFile;

/**
 * Every stop table the catalogue already holds, keyed `code|dir`.
 *
 * Both sources matter: `raw.ctb` carries the table the app actually uses per direction (which
 * is the feed's own stop list, priced from hkbus), and `raw.ctbSections` carries the extra
 * patterns. A page table counts as present when it *is* one of those — compared as a set with
 * a tolerance, because the build drops rows with no fare (a drop-off-only stop) and a table
 * differing by one kerb is still the same journey.
 */
const held = new Map<string, Set<string>[]>();
const remember = (code: string, dir: string, ids: string[]) => {
  const key = `${code}|${dir}`;
  held.set(key, [...(held.get(key) ?? []), new Set(ids)]);
};
for (const [key, table] of Object.entries(raw.ctb ?? {})) {
  const [code, dir] = key.split("|");
  remember(code, dir, table.ids);
}
for (const [key, list] of Object.entries(raw.ctbSections ?? {})) {
  const [code, dir] = key.split("|");
  for (const section of list) remember(code, dir, section.ids);
}

/** The same shape the build uses: is this table already one of the ones we hold? */
function alreadyHeld(code: string, dir: string, ids: string[]): boolean {
  const tables = held.get(`${code}|${dir}`) ?? [];
  return tables.some((table) => {
    const shared = ids.filter((id) => table.has(id)).length;
    return shared / Math.max(ids.length, table.size) >= 0.8;
  });
}

const multiPage: { code: string; pages: FarePatternRef[] }[] = Object.entries(fares)
  .map(([code, entry]) => {
    const pages = new Map();
    for (const pattern of entry.patterns ?? []) {
      if (!pattern.routetype) continue;
      pages.set(`${pattern.routetype}|${pattern.company}`, pattern);
    }
    return { code, pages: [...pages.values()] };
  })
  .filter((entry) => entry.pages.length > 1);
const totalPages = multiPage.reduce((total, entry) => total + entry.pages.length, 0);
const feedExpected = new Set(multiPage.map((entry) => entry.code)).size * 2;

/** The feed's own stop lists for every audited number — what the build matches a table against. */
const feedLists = new Map<string, Set<string>>();
let feedUnread = 0;
let feedRead = 0;
async function feedList(code: string, direction: "O" | "I"): Promise<Set<string>> {
  const key = `${code}|${direction}`;
  if (feedLists.has(key)) return feedLists.get(key)!;
  const body = await get(`${FEED}/${encodeURIComponent(code)}/${direction === "O" ? "outbound" : "inbound"}`);
  let ids: string[] = [];
  let valid = false;
  try {
    const payload = JSON.parse(body) as { data?: unknown };
    const isStopRow = (row: unknown): row is { stop: string } =>
      typeof row === "object" && row !== null && !Array.isArray(row) &&
      typeof (row as { stop?: unknown }).stop === "string" &&
      (row as { stop: string }).stop.trim().length > 0;
    if (Array.isArray(payload.data) && payload.data.length > 0 && payload.data.every(isStopRow)) {
      ids = payload.data.map((row) => row.stop.toUpperCase());
      valid = ids.length > 0;
    }
  } catch {
    ids = [];
  }
  if (valid) feedRead += 1;
  else feedUnread += 1;
  const set = new Set(ids);
  feedLists.set(key, set);
  return set;
}

const missing: MissingPattern[] = [];
const queue = [...multiPage];
let done = 0;
/** Pages the operator would not serve. A zero with these in it is not a zero. */
let unread = 0;
let read = 0;

async function worker() {
  while (queue.length > 0) {
    const { code, pages } = queue.shift();
    // A complete audit covers both feed directions for every advertised multi-page route,
    // including routes whose page tables already all appear in the catalogue.
    await Promise.all([feedList(code, "O"), feedList(code, "I")]);
    for (const { routetype, company } of pages) {
      const html = await get(
        `${INFO}?intLangID=1&searchtype=1&routenumber=${encodeURIComponent(code)}&route=${encodeURIComponent(code)}&routetype=${routetype}&company=${company}`,
      );
      const pageSections = html && html.length >= 20_000 ? sections(html) : [];
      if (pageSections.length === 0) {
        unread += 1;
        continue;
      }
      read += 1;
      for (const section of pageSections) {
        const signature = [...section.ids].sort().join(",");
        if (missing.some((entry) => entry.code === code && entry.signature === signature)) continue;
        const [o, i] = await Promise.all([feedList(code, "O"), feedList(code, "I")]);
        const overlapO = section.ids.filter((id) => o.has(id)).length / section.ids.length;
        const overlapI = section.ids.filter((id) => i.has(id)).length / section.ids.length;
        const dir = overlapO >= overlapI ? "O" : "I";
        if (alreadyHeld(code, dir, section.ids)) continue;
        missing.push({
          code,
          page: `${routetype}|${company}`,
          from: section.from,
          stops: section.ids.length,
          dir,
          best: Math.max(overlapO, overlapI),
          gate: Math.max(overlapO, overlapI) >= 0.5,
          signature,
        });
      }
      await sleep(600);
    }
    done += 1;
    if (!asJson && done % 10 === 0) process.stderr.write(`  ${done}/${multiPage.length}\n`);
  }
}

await Promise.all([worker(), worker()]);

const blocked = missing.filter((entry) => !entry.gate);
const rest = missing.filter((entry) => entry.gate);

const throttled = read + unread > 0 && unread / (read + unread) >= 0.25;

if (asJson) {
  console.log(
    JSON.stringify({ multiPage: multiPage.length, totalPages, read, unread, feedExpected, feedRead, feedUnread, missing, blocked: blocked.length, throttled }, null, 1),
  );
} else {
  console.log(`numbers advertising more than one route page: ${multiPage.length}`);
  console.log(`stop tables on those pages the catalogue does not carry: ${missing.length}`);
  console.log(`  at least half their stops on the direction they were filed under: ${rest.length}`);
  console.log(`  little or no overlap with either direction: ${blocked.length}`);
  if (unread > 0) {
    console.log(`\n${unread} page(s) could not be read (${read} read).`);
    if (throttled) {
      console.log(
        "The operator is refusing most requests right now, so the counts above are a lower\n" +
          "bound: an unread page reports nothing, which is indistinguishable from a page with\n" +
          "nothing to report. Wait and run it again before believing a number.",
      );
    }
  }
  if (blocked.length > 0) {
    console.log("\ntables with little overlap against either direction:");
    for (const entry of blocked.sort((a, b) => a.best - b.best)) {
      console.log(
        `  ${entry.code.padEnd(6)} ${entry.page.padEnd(5)} "${entry.from}" ${entry.stops} stops, ${(entry.best * 100).toFixed(0)}%`,
      );
    }
  }
}

process.exit(throttled ? 2 : 0);
