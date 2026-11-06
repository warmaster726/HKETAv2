#!/usr/bin/env node
/**
 * Green minibus fares, per stop, where the operator's own table proves there is one.
 *
 * `data/fares.json` has no minibus section for a reason that turned out to be wrong: TD's
 * `JSON_GMB.json` carries one number per route variant (`fullFare`), so the app has always
 * shown a minibus route's price as a single figure and left every stop's fare column blank.
 *
 * The department publishes more than that. Each route's page
 * (`h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php?route_id=…`) prints the
 * operator's fare *table*: fare sections down the diagonal, the fares between them in a
 * triangular matrix. About half of Hong Kong's 1,161 minibus variants are flat — every cell
 * holds the same number — and for those the fare does not depend on where the rider boards,
 * so every stop on the route costs that number. The other half are genuinely sectional
 * (69 charges $14.5 from Cyberport and $7.0 from Java Road for the same ride), and the page
 * never says which stop each section starts at: the sections are places like "Central" and
 * "After Aberdeen Tunnel". Anchoring those to stops would be a guess, so those routes are
 * left unpriced and the app keeps showing their published full fare above the stop list.
 *
 * Two TD publications must agree before a flat fare is shipped: the table, and the
 * `fullFare` on the route record. They disagree for a handful of routes (N51S: $5.6 against
 * $5.2), which is not a fare but a question — and a question is left unanswered.
 *
 * Reads   data/stops.index.json   (`gmbRoutes`: the catalogue the app ships, with `fare`)
 *         TD `JSON_GMB.json`      (via `.cache/td/`, for `routeNameE` when reporting)
 *         the route pages         (cached in `.cache/gmb-fares/`, one JSON per route id)
 * Writes  data/gmb-fares.json     (flat fares keyed `routeId|routeSeq`, plus counts)
 *
 *   npm run fares:gmb                # cached; re-reads only what is missing
 *   npm run fares:gmb -- --refresh   # re-read every page
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyGmbFares,
  gmbFareKey,
  parseGmbFareTable,
  type GmbFareKind,
  type GmbFlatFares,
} from "../packages/core/src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STOPS_FILE = join(ROOT, "data", "stops.index.json");
const OUT_FILE = join(ROOT, "data", "gmb-fares.json");
const CACHE = join(ROOT, ".cache", "gmb-fares");
mkdirSync(CACHE, { recursive: true });

const refresh = process.argv.includes("--refresh");
/** A page per route id, paced: the department's server is a public one. */
const PAUSE_MS = 120;

interface GmbRoute {
  routeId: number;
  routeSeq: number;
  code: string;
  region: string;
  fare?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const catalogue = JSON.parse(readFileSync(STOPS_FILE, "utf8")) as { gmbRoutes?: GmbRoute[] };
const routes = catalogue.gmbRoutes ?? [];
if (routes.length === 0) {
  console.error("data/stops.index.json has no gmbRoutes — run `npm run index:stops` first");
  process.exit(1);
}

const pagePath = (routeId: number) => join(CACHE, `${routeId}.html`);

async function readPage(routeId: number): Promise<string | null> {
  const file = pagePath(routeId);
  if (!refresh && existsSync(file)) return readFileSync(file, "utf8");

  const url = `https://h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php?lang=EN&route_id=${routeId}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          "user-agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
          accept: "text/html,*/*;q=0.8",
        },
      });
      if (res.ok) {
        const body = await res.text();
        writeFileSync(file, body);
        await sleep(PAUSE_MS);
        return body;
      }
      if (res.status !== 429 && res.status < 500) {
        // A page that is really gone: record the empty answer so a rerun does not re-ask.
        writeFileSync(file, "");
        await sleep(PAUSE_MS);
        return "";
      }
    } catch {
      /* dropped socket: retry */
    }
    await sleep(400 * (attempt + 1));
  }
  return null;
}

const flat: GmbFlatFares = {};
/** The cheapest fare on a route whose price depends on the journey — for the header's "from". */
const lowest: Record<string, number> = {};
const counts = { variants: routes.length, flat: 0, sectioned: 0, none: 0, disagrees: 0, unread: 0 };
const disagreements: Record<string, { table: number; published: number }> = {};
const unreadable: string[] = [];

for (const route of routes) {
  const key = gmbFareKey(route.routeId, route.routeSeq);
  const html = await readPage(route.routeId);
  if (html === null) {
    counts.unread += 1;
    unreadable.push(`${route.code} ${route.region} ${key}`);
    continue;
  }
  const kind: GmbFareKind = classifyGmbFares(parseGmbFareTable(html), route.fare ?? null);
  switch (kind.kind) {
    case "flat":
      flat[key] = kind.fare;
      counts.flat += 1;
      break;
    case "sectioned":
      counts.sectioned += 1;
      lowest[key] = kind.low;
      break;
    case "disagrees":
      counts.disagrees += 1;
      disagreements[key] = { table: kind.table, published: kind.published };
      break;
    case "none":
      counts.none += 1;
      break;
  }
}

const payload = {
  version: 1,
  generatedAt: new Date().toISOString(),
  sources: {
    table: "td.gov.hk GMB route page (h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php)",
    published: "data/stops.index.json gmbRoutes[].fare (TD JSON_GMB.json fullFare)",
    readAt: new Date().toISOString(),
  },
  note:
    "Flat minibus fares only: routes whose published fare table holds one number for every " +
    "origin and destination, so the fare does not depend on where the rider boards, and where " +
    "TD's route record agrees with the table. Sectional routes are not priced — their sections " +
    "are places, not stops — but their cheapest fare is kept for the route header's \"from\".",
  counts,
  /** Routes whose two TD publications disagree; recorded, never priced. */
  disagreements,
  flat,
  lowest,
};

writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`);

console.log(
  `GMB fares: ${counts.flat} flat / ${counts.sectioned} sectional / ${counts.disagrees} disagreeing / ` +
    `${counts.none} with no table / ${counts.unread} unread, of ${counts.variants} variants`,
);
if (unreadable.length > 0) {
  console.log(`unread: ${unreadable.slice(0, 10).join(", ")}${unreadable.length > 10 ? " …" : ""}`);
}
console.log(`wrote data/gmb-fares.json (${Object.keys(flat).length} routes priced)`);
