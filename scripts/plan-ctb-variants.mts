#!/usr/bin/env node
/**
 * Decide, from measurements, whether a variant belongs in the shipped tables or behind a
 * request — and say so in bytes and requests rather than in taste.
 *
 * A variant can be paid for in two currencies:
 *
 *   materialised  bytes in `data/routes.index.json`, downloaded once per build per device and
 *                 then cached by content hash. No runtime cost at all: the Worker never sees
 *                 the request, because the row is already in the file.
 *
 *   resolved      zero bytes up front, but every open costs a Worker invocation (100,000 a day
 *                 on the free plan, 50 subrequests per invocation, 10 ms CPU), three upstream
 *                 requests against an undocumented PHP app, and a session cookie.
 *
 * The exchange rate is not obvious until it is measured, so this script measures it: it takes
 * the census in `.cache/ctb-mobile/variants.json`, applies the admission rules, and prints the
 * gzip cost of the rows it would add as a share of the catalogue. Under the budget (default
 * 5%) everything is materialised and no runtime path exists. Over it, the overflow is what
 * gets resolved on demand — chosen by durability, because a temporary traffic arrangement
 * baked into a build is both the cheapest thing to leave out and the most likely to rot.
 *
 * Temporary diversions are held back by default whether or not there is room: their lifetime is
 * shorter than the device cache's, so baking one into a build is how the app ends up showing a
 * diversion that ended on Tuesday — the rule that already governs stale fares. `--include-temporary`
 * puts them back in if that judgement is ever wrong for a particular one.
 *
 *   tsx scripts/plan-ctb-variants.mts
 *   tsx scripts/plan-ctb-variants.mts --budget 5 --json
 *   tsx scripts/plan-ctb-variants.mts --include-temporary
 *
 * Exits 1 when the plan is over budget, so a build notices.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { parseArgs } from "node:util";

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");
const CACHE = join(ROOT, ".cache", "ctb-mobile", "variants.json");
const ROUTES = join(ROOT, "data", "routes.index.json");

const { values } = parseArgs({
  options: {
    budget: { type: "string", default: "5" },
    json: { type: "boolean", default: false },
    "include-temporary": { type: "boolean", default: false },
  },
});
const BUDGET = Number(values.budget);
const INCLUDE_TEMPORARY = values["include-temporary"] === true;

if (!existsSync(CACHE)) {
  console.error(`no census at ${CACHE}\nrun: tsx scripts/fetch-ctb-mobile-variants.mts --all`);
  process.exit(2);
}

const census = JSON.parse(readFileSync(CACHE, "utf8"));
const catalogueRaw = readFileSync(ROUTES);
const catalogue = JSON.parse(catalogueRaw.toString("utf8")).routes;
const carried = catalogue.filter((row) => row.o === "CTB" && row.v !== undefined);

/** Names that describe a diversion rather than a service. These are the first to leave out. */
const isTemporary = (name) => /臨時|改路|改道/.test(name);
const isNormal = (name) => /正常/.test(name);

/** Overlap of two stop lists, used only to say "we already carry this one". */
function similarity(a, b) {
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const id of setA) if (setB.has(id)) shared += 1;
  return shared / Math.max(1, Math.min(setA.size, setB.size));
}

const planned = [];
const skipped = { duplicate: 0, normal: 0, failed: 0 };
let numbersSeen = 0;
let directionsSeen = 0;

for (const [code, rows] of Object.entries(census.numbers)) {
  if (!Array.isArray(rows)) {
    skipped.failed += 1;
    continue;
  }
  numbersSeen += 1;
  const byDirection = new Map();
  for (const row of rows) {
    const list = byDirection.get(row.dir) ?? [];
    list.push(row);
    byDirection.set(row.dir, list);
  }

  for (const [dir, list] of byDirection) {
    if (dir !== "I" && dir !== "O") continue;
    directionsSeen += 1;
    const normal = list.find((row) => isNormal(row.name)) ?? list[0];
    const seen = new Set();
    for (const row of list) {
      const signature = row.stops.map((stop) => stop.id).join(",");
      if (seen.has(signature)) {
        skipped.duplicate += 1;
        continue; // the same stops twice: a timetable difference, not a route (round 19 rule)
      }
      seen.add(signature);
      if (row === normal) {
        skipped.normal += 1;
        continue;
      }
      if (signature === normal.stops.map((stop) => stop.id).join(",")) {
        skipped.duplicate += 1;
        continue;
      }
      const ids = row.stops.map((stop) => stop.id);
      planned.push({
        code,
        dir,
        variant: row.key,
        name: row.name,
        stops: ids,
        fares: row.stops,
        temporary: isTemporary(row.name),
        alreadyCarried: carried.some(
          (existing) =>
            existing.code === code &&
            existing.dir === dir &&
            Array.isArray(existing.stops) &&
            similarity(existing.stops, ids) >= 0.8,
        ),
      });
    }
  }
}

/** What the row costs once written: ids only — the badge, termini and fare come with them. */
const rowBytes = (rows) =>
  Buffer.byteLength(
    JSON.stringify(rows.map(({ code, dir, variant, stops }) => ({ code, dir, v: 1, stops }))),
  );

const durable = planned.filter((row) => !row.temporary);
const temporary = planned.filter((row) => row.temporary);

const catalogueGzip = gzipSync(catalogueRaw).length;
/* -------------------------------------------------------------------- fares ---- */

/**
 * What the fares cost, measured against the file that holds them today.
 *
 * The stop list already carries the adult/child/elderly tariff for every stop, so a variant's
 * prices are free to fetch — the question is only whether to store them. Today the fare table
 * is keyed by (operator, number, direction), one per direction, which cannot express that the
 * 06:40 short-working from Stanley Prison charges 12.1 from a kerb the all-day service charges
 * 4.7 for. So the comparison below is not "is the data the same" but "where does one table per
 * direction give the wrong answer".
 */
const fareStopsPath = join(ROOT, "data", "fare-stops.json");
const fareStopsRaw = existsSync(fareStopsPath) ? readFileSync(fareStopsPath) : null;
const fareBook = fareStopsRaw ? (JSON.parse(fareStopsRaw.toString("utf8")).ctb ?? {}) : {};

const priceOf = (row) => {
  const table = fareBook[`${row.code}|${row.dir}`];
  let compared = 0;
  let different = 0;
  let hiddenNow = 0;
  if (!table) return { compared, different, hiddenNow };
  for (const stop of row.fares) {
    const at = table.ids.indexOf(stop.id);
    if (at < 0 || typeof stop.adult !== "number") continue;
    compared += 1;
    const ours = table.f[at];
    if (Math.abs(ours - stop.adult) <= 0.05) continue;
    different += 1;
    if (ours === 0 && stop.adult > 0) hiddenNow += 1;
  }
  return { compared, different, hiddenNow };
};

const priced = planned.map((row) => ({ row, ...priceOf(row) }));
const fareTableFor = (rows) =>
  Buffer.from(
    JSON.stringify(
      rows.map(({ code, dir, variant, stops, fares }) => ({
        k: `${code}|${dir}|${variant}`,
        ids: stops,
        f: fares.map((stop) => stop.adult),
      })),
    ),
  );

const budgetBytes = (catalogueGzip * BUDGET) / 100;
const gzipOf = (rows) => gzipSync(Buffer.from(JSON.stringify(rows.map((row) => row.stops)))).length;
const cost: {
  all: number;
  allGzip: number;
  durable: number;
  durableGzip: number;
  temporaryGzip: number;
  allShare: number;
  durableShare: number;
} = {
  all: rowBytes(planned),
  allGzip: gzipOf(planned),
  durable: rowBytes(durable),
  durableGzip: gzipOf(durable),
  temporaryGzip: gzipOf(temporary),
  allShare: 0,
  durableShare: 0,
};
cost.allShare = (100 * cost.allGzip) / catalogueGzip;
cost.durableShare = (100 * cost.durableGzip) / catalogueGzip;

/** What would ship in the tables: the durable variants, plus the transient ones if asked for. */
const shipping = INCLUDE_TEMPORARY ? planned : durable;
const shippingGzip = INCLUDE_TEMPORARY ? cost.allGzip : cost.durableGzip;
const fits = shippingGzip <= budgetBytes;
const decision = !fits
  ? "resolve-all"
  : INCLUDE_TEMPORARY
    ? "materialise-all"
    : "materialise-durable";

const fareBudgetBytes = fareStopsRaw ? (gzipSync(fareStopsRaw).length * BUDGET) / 100 : 0;
const fareCost = {
  gzip: gzipSync(fareTableFor(shipping)).length,
  raw: fareTableFor(shipping).length,
  share: fareStopsRaw
    ? (100 * gzipSync(fareTableFor(shipping)).length) / gzipSync(fareStopsRaw).length
    : 0,
  corrections: priced.filter((row) => shipping.includes(row.row) && row.different > 0).length,
  correctionStops: priced
    .filter((row) => shipping.includes(row.row))
    .reduce((sum, row) => sum + row.different, 0),
  hiddenNow: priced
    .filter((row) => shipping.includes(row.row))
    .reduce((sum, row) => sum + row.hiddenNow, 0),
  compared: priced
    .filter((row) => shipping.includes(row.row))
    .reduce((sum, row) => sum + row.compared, 0),
};
const fareFits = fareCost.gzip <= fareBudgetBytes;

const renderDecision = () => {
  if (decision === "materialise-all") {
    return (
      `MATERIALISE ALL — ${planned.length} rows ride along with the catalogue ` +
      `(+${cost.allGzip} B gzip, ${cost.allShare.toFixed(2)}%); no runtime path, no new allowlisted host`
    );
  }
  if (decision === "materialise-durable") {
    return (
      `MATERIALISE ${durable.length} SERVICE VARIANTS (+${cost.durableGzip} B gzip, ` +
      `${cost.durableShare.toFixed(2)}%) and hold back the ${temporary.length} temporary diversions ` +
      `(+${cost.temporaryGzip} B) — they expire faster than a build, and a diversion that ended is ` +
      "worse than no row"
    );
  }
  return (
    `RESOLVE ALL — even the ${durable.length} service variants would add ${cost.durableGzip} B gzip ` +
    `(${cost.durableShare.toFixed(2)}%), over the ${BUDGET}% budget; nothing from this census ships ` +
    "in the tables, and the runtime path would have to earn its keep"
  );
};

if (values.json) {
  console.log(
    JSON.stringify(
      {
        numbers: numbersSeen,
        numberDirections: directionsSeen,
        variants: planned.length,
        alreadyCarried: planned.filter((row) => row.alreadyCarried).length,
        temporary: temporary.length,
        new: planned.filter((row) => !row.alreadyCarried).length,
        skipped,
        budgetPercent: BUDGET,
        budgetGzipBytes: Math.round(budgetBytes),
        costGzipBytes: cost.allGzip,
        costSharePercent: Number(cost.allShare.toFixed(2)),
        durableGzipBytes: cost.durableGzip,
        shipping: shipping.length,
        shippingGzipBytes: shippingGzip,
        fares: fareStopsRaw
          ? {
              tables: shipping.length,
              comparedStops: fareCost.compared,
              differingStops: fareCost.correctionStops,
              currentlyHidden: fareCost.hiddenNow,
              gzipBytes: fareCost.gzip,
              sharePercent: Number(fareCost.share.toFixed(2)),
              overBudget: !fareFits,
            }
          : null,
        decision,
      },
      null,
      1,
    ),
  );
  process.exit(fits && fareFits ? 0 : 1);
}

console.log(`census: ${numbersSeen} numbers, ${directionsSeen} number-directions`);
console.log(
  `admitted: ${planned.length} variants ` +
    `(${planned.filter((row) => !row.alreadyCarried).length} new, ` +
    `${planned.filter((row) => row.alreadyCarried).length} already carried at 80% overlap; ` +
    `${skipped.normal} normal, ${skipped.duplicate} duplicates, ${skipped.failed} failed numbers)`,
);
console.log(
  `split: ${durable.length} service variants, ${temporary.length} temporary diversions ` +
    `(${[...new Set(temporary.map((row) => row.name))].slice(0, 4).join(" · ") || "none"})`,
);
console.log(
  `\ncost if materialised: ${cost.all} B raw, ${cost.allGzip} B gzip ` +
    `= ${cost.allShare.toFixed(2)}% of the ${catalogueGzip} B gzip catalogue (budget ${BUDGET}%)`,
);
console.log(
  `cost if resolved on demand: 0 B, but 1 Worker request + 3 upstream requests per open, ` +
    `at 10 ms CPU and 50 subrequests per invocation on the free plan`,
);
if (fareStopsRaw) {
  console.log(
    `\nfares: ${shipping.length} per-variant tables, ${fareCost.compared} stops compared — ` +
      `${fareCost.correctionStops} price differently from today's one-table-per-direction ` +
      `(${fareCost.hiddenNow} of them a fare we currently hide), across ${fareCost.corrections} variants`,
  );
  console.log(
    `cost: ${fareCost.raw} B raw, ${fareCost.gzip} B gzip = ${fareCost.share.toFixed(2)}% of ` +
      `fare-stops.json (budget ${BUDGET}%)${fareFits ? "" : "  OVER BUDGET"}`,
  );
}

console.log(`\ndecision: ${renderDecision()}`);

process.exit(fits && fareFits ? 0 : 1);
