#!/usr/bin/env node
/**
 * Green minibus fares, per stop, where the operator's own table proves there is one.
 *
 * `data/fares.json` has no minibus section, and TD's `JSON_GMB.json` carries one number per
 * route variant (`fullFare`), so the app used to show a minibus route's price as a single
 * figure and leave every stop's fare column blank.
 *
 * The department publishes more than that. Each route's page
 * (`h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php?route_id=…`) prints the
 * operator's fare *table*: fare sections down the diagonal, the fares between them in a
 * triangular matrix. About a third of Hong Kong's 1,161 minibus variants are flat — every cell
 * holds the same number — and for those the fare does not depend on where the rider boards,
 * so every stop on the route costs that number. The rest are genuinely sectional (69 charges
 * $14.5 from Cyberport and $7.0 from Java Road for the same ride), and the page never says
 * which stop each section starts at: the sections are places like "Central" and "After
 * Aberdeen Tunnel", and nine in ten of them match no stop name in order. Those routes are left
 * unpriced at the kerb and the app keeps showing their full fare and their cheapest above the
 * stop list.
 *
 * Two publications carry the route's price, and they are compared rather than either one being
 * trusted: where they disagree (N51S: $5.6 on the page, $5.2 in the route record) the dearer
 * of the two is the fare, because a rider quoted the cheaper of two official prices can be
 * charged more at the kerb. A special departure the route record leaves unpriced is priced
 * from the page alone.
 *
 * Reads   data/stops.index.json   (`gmbRoutes`: the catalogue the app ships, with `fare`)
 *         the route pages         (cached in `.cache/gmb-fares/`, one HTML file per route id)
 * Writes  data/gmb-fares.json     (`flat` per-stop fares, `full` whole-route fares, `lowest`
 *                                  cheapest cell, counts, disagreements, unpriced variants)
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
  gmbFullFareOf,
  parseGmbFareTable,
  type GmbFareKind,
  type GmbFlatFares,
  type GmbFullFares,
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
/** What the whole route costs, per the operator's own page (or the dearer route record). */
const full: GmbFullFares = {};
const counts = {
  variants: routes.length,
  flat: 0,
  sectioned: 0,
  tableOnly: 0,
  higher: 0,
  noTable: 0,
  unread: 0,
};
const disagreements: Record<string, { table: number; published: number; shown: number }> = {};
const unpriced: string[] = [];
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
  if (kind.kind === "none") {
    counts.noTable += 1;
    unpriced.push(`${route.code} ${route.region} ${key}`);
  } else {
    const whole = gmbFullFareOf(kind, route.fare ?? null);
    if (whole !== null) full[key] = whole;
  }
  switch (kind.kind) {
    case "flat":
      flat[key] = kind.fare;
      counts.flat += 1;
      if (kind.basis === "table-only") counts.tableOnly += 1;
      if (kind.basis === "higher") {
        counts.higher += 1;
        disagreements[key] = {
          table: kind.table,
          published: kind.published ?? 0,
          shown: kind.fare,
        };
      }
      break;
    case "sectioned":
      counts.sectioned += 1;
      lowest[key] = kind.low;
      break;
    case "none":
      break;
  }
}

const sorted = <T>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const payload = {
  version: 2,
  generatedAt: new Date().toISOString(),
  sources: {
    table: "td.gov.hk GMB route page (h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php)",
    published: "data/stops.index.json gmbRoutes[].fare (TD JSON_GMB.json fullFare)",
    readAt: new Date().toISOString(),
  },
  note:
    "Per-stop minibus fares, where the operator's own table proves the fare does not depend " +
    "on where the rider boards; the whole-route price for every route whose page prints a " +
    "table; the cheapest cell for the header's \"from\"; and, for sectional routes, no " +
    "per-stop figure at all — their sections are places, not stops. Where the two TD " +
    "publications disagree, the dearer number is the fare.",
  counts,
  /** Routes whose two publications disagree; the dearer one is the fare that ships. */
  disagreements: sorted(disagreements),
  /** Minibus variants whose page has no fare table: no per-stop price, no whole-route one. */
  unpriced,
  flat: sorted(flat),
  lowest: sorted(lowest),
  full: sorted(full),
};

writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`);

console.log(
  `GMB fares: ${counts.flat} flat (${counts.higher} settled by the dearer publication, ` +
    `${counts.tableOnly} from the page alone) / ${counts.sectioned} sectional / ` +
    `${counts.noTable} with no table / ${counts.unread} unread, of ${counts.variants} variants`,
);
if (unreadable.length > 0) {
  console.log(`unread: ${unreadable.slice(0, 10).join(", ")}${unreadable.length > 10 ? " …" : ""}`);
}
console.log(
  `wrote data/gmb-fares.json (${Object.keys(flat).length} priced per stop, ` +
    `${Object.keys(full).length} with a whole-route fare, ${Object.keys(lowest).length} with a cheapest fare)`,
);
