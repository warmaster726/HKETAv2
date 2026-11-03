#!/usr/bin/env node
/**
 * How many Citybus patterns are we missing?
 *
 * The catalogue carries a second row for a number only when the operator publishes a second
 * *stop table* — not when it merely runs the same stops at different hours. That makes the
 * count of "variants" small, and this script answers the question that follows: small compared
 * to what? It opens every route page the fare scrape advertised for every multi-page number,
 * parses the stop tables out of them the same way `build-fare-stops.mjs` does, and reports the
 * ones the catalogue does not carry — split by whether they would clear the 80%-overlap rule
 * the build uses to decide which direction a table belongs to.
 *
 * Usage:
 *   node scripts/audit-ctb-patterns.mjs            (≈ 90 requests, about a minute)
 *   node scripts/audit-ctb-patterns.mjs --json     machine-readable
 *
 * It writes nothing. The point is the number at the end.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INFO = "https://www.citybus.com.hk/routes/routeinfo.aspx";
const FEED = "https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB";
const UA = { "user-agent": "Mozilla/5.0 (compatible; hketa-audit/1.0)" };
const asJson = process.argv.includes("--json");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const stripTags = (value) =>
  value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

const get = async (url, attempts = 2) => {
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
function sections(html) {
  const out = [];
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

const fares = JSON.parse(readFileSync(join(ROOT, "data", "fares.json"), "utf8")).ctb ?? {};
const raw = JSON.parse(readFileSync(join(ROOT, "data", "fare-stops.json"), "utf8"));
const known = new Set();
for (const table of Object.values(raw.ctb ?? {})) {
  known.add([...table.ids].sort().join(","));
}
for (const list of Object.values(raw.ctbSections ?? {})) {
  for (const section of list) known.add([...section.ids].sort().join(","));
}

const multiPage = Object.entries(fares)
  .map(([code, entry]) => {
    const pages = new Map();
    for (const pattern of entry.patterns ?? []) {
      if (!pattern.routetype) continue;
      pages.set(`${pattern.routetype}|${pattern.company}`, pattern);
    }
    return { code, pages: [...pages.values()] };
  })
  .filter((entry) => entry.pages.length > 1);

/** The feed's own stop lists for a number — what the build matches a table against. */
const feedLists = new Map();
async function feedList(code, direction) {
  const key = `${code}|${direction}`;
  if (feedLists.has(key)) return feedLists.get(key);
  const body = await get(`${FEED}/${encodeURIComponent(code)}/${direction === "O" ? "outbound" : "inbound"}`);
  let ids = [];
  try {
    ids = (JSON.parse(body)?.data ?? []).map((row) => String(row.stop).toUpperCase());
  } catch {
    ids = [];
  }
  const set = new Set(ids);
  feedLists.set(key, set);
  return set;
}

const missing = [];
const queue = [...multiPage];
let done = 0;

async function worker() {
  while (queue.length > 0) {
    const { code, pages } = queue.shift();
    for (const { routetype, company } of pages) {
      const html = await get(
        `${INFO}?intLangID=1&searchtype=1&routenumber=${encodeURIComponent(code)}&route=${encodeURIComponent(code)}&routetype=${routetype}&company=${company}`,
      );
      if (!html || html.length < 20_000) continue;
      for (const section of sections(html)) {
        const signature = [...section.ids].sort().join(",");
        if (known.has(signature)) continue;
        if (missing.some((entry) => entry.code === code && entry.signature === signature)) continue;
        const [o, i] = await Promise.all([feedList(code, "O"), feedList(code, "I")]);
        const overlapO = section.ids.filter((id) => o.has(id)).length / section.ids.length;
        const overlapI = section.ids.filter((id) => i.has(id)).length / section.ids.length;
        missing.push({
          code,
          page: `${routetype}|${company}`,
          from: section.from,
          stops: section.ids.length,
          best: Math.max(overlapO, overlapI),
          gate: Math.max(overlapO, overlapI) >= 0.8 && section.ids.length >= 4,
          signature,
        });
      }
      await sleep(350);
    }
    done += 1;
    if (!asJson && done % 10 === 0) process.stderr.write(`  ${done}/${multiPage.length}\n`);
  }
}

await Promise.all([worker(), worker(), worker()]);

const blocked = missing.filter((entry) => !entry.gate);
const rest = missing.filter((entry) => entry.gate);

if (asJson) {
  console.log(JSON.stringify({ multiPage: multiPage.length, missing, blocked: blocked.length }, null, 1));
} else {
  console.log(`numbers advertising more than one route page: ${multiPage.length}`);
  console.log(`stop tables on those pages the catalogue does not carry: ${missing.length}`);
  console.log(`  rejected by the 80% direction rule: ${blocked.length}`);
  console.log(`  clear the rule, absent for another reason: ${rest.length}`);
  if (blocked.length > 0) {
    console.log("\nrejected tables (best overlap against either direction):");
    for (const entry of blocked.sort((a, b) => a.best - b.best)) {
      console.log(
        `  ${entry.code.padEnd(6)} ${entry.page.padEnd(5)} "${entry.from}" ${entry.stops} stops, ${(entry.best * 100).toFixed(0)}%`,
      );
    }
  }
}
