#!/usr/bin/env node
/**
 * What the operator's own mobile site says the variants of a Citybus number are.
 *
 * `mobile.citybus.com.hk` is a server-rendered PHP app (`/nwp3/`) whose screens are loaded as
 * HTML fragments over XHR. Three of those fragments are exactly the data this repo has been
 * reconstructing from the desktop route pages:
 *
 *   1. routesearch.php?skey=<code>       every route whose number starts with <code>, one row
 *                                        per direction; each row calls showvariance1(<lid>)
 *   2. getvariance.php?lid=<lid>         the variants of that route and direction, each with a
 *                                        name and a token:
 *                                        1||G||6-EXS-2||赤柱監獄開出||CTB***6-EXS-2***1***44***10237***I||
 *   3. getstopinroute.php?info=<token>   that variant's stops in order — stop id, name, and the
 *                                        adult/child/elderly fare from each stop
 *
 * The captcha on this site guards the ETA call only (`checkCall.php?type=eta`), so the three
 * above need no captcha — just the session cookie that `/nwp3/` hands out on first contact.
 *
 * This script is a probe, not a build step: it prints what is there. It writes nothing and is
 * safe to run against a handful of numbers.
 *
 *   tsx scripts/probe-ctb-mobile.mts 6 12 796X
 *   tsx scripts/probe-ctb-mobile.mts 6 --stops      # also fetch each variant's stop list
 */
import { parseArgs } from "node:util";

const BASE = "https://mobile.citybus.com.hk/nwp3/";
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) " +
  "Version/17.0 Mobile/15E148 Safari/604.1";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    stops: { type: "boolean", default: false },
    delay: { type: "string", default: "250" },
  },
});
const codes = positionals.filter((arg) => arg !== "--stops");
if (codes.length === 0) {
  console.error("usage: tsx scripts/probe-ctb-mobile.mts <route number>... [--stops]");
  process.exit(2);
}
const DELAY_MS = Number(values.delay);

/** The site is session-based: keep the cookies it sets, send them back. */
let cookie = "";
async function get(path) {
  const res = await fetch(BASE + path, {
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
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
  return res.text();
}

/**
 * The rows whose number is exactly `code`, as `lid` handles.
 *
 * The search is a prefix match — searching "6" returns 6, 6A, 6X, 61R, 63, 601…, 75 rows in
 * all — so each row's own text is read to keep only the number that was asked for. Without
 * this the probe would ask for a variant list 73 times too many.
 */
async function directions(code) {
  const html = await get(`routesearch.php?rtype=&skey=${encodeURIComponent(code)}&l=0&savecookie=`);
  const lids = [];
  for (const [at, rest] of html
    .split('id="stopname_')
    .slice(1)
    .map((chunk) => [chunk.split('"')[0], chunk])) {
    const shown = /color: black;">([^<]+)</.exec(rest)?.[1]?.trim();
    if (shown !== code) continue;
    const to = /往:\s*([^<]+)/.exec(rest)?.[1]?.trim() ?? "";
    lids.push({ lid: at, to });
  }
  return lids;
}

/**
 * The variants of one direction.
 *
 * The search is a prefix match, so the rows include siblings (searching "6" also returns 6A,
 * 6X, 63…). A variant's key starts with its number, which is how they are told apart.
 */
async function variants(lid, code) {
  const html = await get(`getvariance.php?lid=${lid}&l=0&cur=0&rdv=&bound=`);
  const seen = new Map();
  for (const match of html.matchAll(/showroute1\('([^']+)'/g)) {
    const fields = match[1].split("||");
    const key = fields[2] ?? "";
    if (key.split("-")[0] !== code) continue;
    if (!seen.has(key)) {
      const meta = (fields[4] ?? "").split("***");
      seen.set(key, {
        key,
        name: fields[3] ?? "",
        direction: meta[meta.length - 1] ?? "",
        token: match[1],
      });
    }
  }
  return [...seen.values()];
}

/** A variant's stops, in order: `stopclick1('<id>'` marks each row. */
async function stops(token) {
  const html = await get(`getstopinroute.php?l=0&info=${encodeURIComponent(token)}&cur=0`);
  const ids = [...html.matchAll(/stopclick1\('(\d{6})'/g)].map((m) => m[1]);
  return ids.filter((id, i) => i === 0 || id !== ids[i - 1]);
}

let requests = 0;
const count = (n) => (requests += n);

for (const code of codes) {
  count(1);
  const lids = await directions(code);
  const rows = [];
  for (const { lid, to } of lids) {
    count(1);
    for (const variant of await variants(lid, code)) rows.push({ ...variant, to });
  }
  console.log(`\n${code}: ${lids.length} direction(s), ${rows.length} variant(s)`);
  for (const variant of rows) {
    const where = values.stops ? await stops(variant.token).then((ids) => (count(1), ids)) : null;
    const tail = where ? `  ${where.length} stops, first ${where[0]}, last ${where.at(-1)}` : "";
    console.log(`  ${variant.direction}  ${variant.key.padEnd(12)} ${variant.name}${tail}`);
  }
}
console.log(`\n${requests} requests`);
