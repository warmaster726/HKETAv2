#!/usr/bin/env node
/**
 * Resolve TD GMB faretable sections to TD's route-stop sequence and emit per-boarding-stop
 * fares only where every section boundary is unambiguous.
 *
 * `JSON_GMB.json` supplies native stop ids and ordered routeSeq/stopSeq records. The TD route
 * page supplies the operator tariff matrix. The fare in its final destination column is the
 * charge from each named fare section to the route's final section; it is repeated over the
 * intervening stops only after all named boundaries have been matched in order. Ambiguous or
 * missing matches are deliberately left unresolved.
 *
 *   npm run fares:gmb-stops                # use cached TD pages and route feed
 *   npm run fares:gmb-stops -- --refresh   # refresh TD route feed/pages
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRawSourceText } from "./lib/raw-source.mts";
import { classifyGmbFares } from "../packages/core/src/gmbFares.js";
import {
  gmbStopFareKey,
  mapGmbStopFareTable,
  parseGmbFareTables,
  selectGmbFareTable,
  type GmbFareSectionStop,
  type GmbStopFares,
} from "../packages/core/src/gmbStopFares.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, "data", "gmb-stop-fares.json");
const GEO_CACHE = join(ROOT, ".cache", "td", "JSON_GMB.json");
const PAGE_CACHE = join(ROOT, ".cache", "gmb-fares");
const TD_GMB = "https://static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json";
const refresh = process.argv.includes("--refresh");
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface StopFeature { properties: Record<string, unknown> }
interface GmbStop { stopId: string; stopNameE: string; stopSeq: number }
interface Variant { routeId: number; routeSeq: number; fare: number | null; stops: GmbStop[]; invalidStops: boolean }

async function geoJson(): Promise<{ features: StopFeature[]; readAt: string }> {
  if (!refresh && existsSync(GEO_CACHE) && Date.now() - statSync(GEO_CACHE).mtimeMs < 30 * 86_400_000) {
    const geo = JSON.parse(readFileSync(GEO_CACHE, "utf8").replace(/^\uFEFF/, "")) as { features: StopFeature[] };
    return { features: geo.features, readAt: new Date(statSync(GEO_CACHE).mtimeMs).toISOString() };
  }
  const body = await fetchRawSourceText(TD_GMB, { retries: 4, timeoutMs: 90_000 });
  if (body === null) throw new Error(`TD GMB GeoJSON unavailable: ${TD_GMB}`);
  mkdirSync(dirname(GEO_CACHE), { recursive: true });
  writeFileSync(GEO_CACHE, body.replace(/^\uFEFF/, ""));
  const geo = JSON.parse(body.replace(/^\uFEFF/, "")) as { features: StopFeature[] };
  return { features: geo.features, readAt: new Date().toISOString() };
}

async function readPage(routeId: number): Promise<string | null> {
  const path = join(PAGE_CACHE, `${routeId}.html`);
  if (!refresh && existsSync(path)) return readFileSync(path, "utf8");
  const url = `https://h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php?lang=EN&route_id=${routeId}`;
  const body = await fetchRawSourceText(url, {
    retries: 4,
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; HKETA fare-data builder)",
      accept: "text/html,*/*;q=0.8",
    },
  });
  if (body !== null) {
    mkdirSync(PAGE_CACHE, { recursive: true });
    writeFileSync(path, body);
  }
  await sleep(120);
  return body;
}

const variants = new Map<string, Variant>();
const geo = await geoJson();
for (const feature of geo.features) {
  const p = feature.properties;
  const routeId = Number(p.routeId);
  const routeSeq = Number(p.routeSeq);
  const stopSeq = Number(p.stopSeq);
  const stopId = String(p.stopId ?? "");
  const stopNameE = String(p.stopNameE ?? "").trim();
  if (!Number.isSafeInteger(routeId) || !Number.isSafeInteger(routeSeq)) continue;
  const key = gmbStopFareKey(routeId, routeSeq);
  let variant = variants.get(key);
  if (!variant) {
    const rawFare = Number(p.fullFare);
    variant = { routeId, routeSeq, fare: Number.isFinite(rawFare) && rawFare > 0 ? rawFare : null, stops: [], invalidStops: false };
    variants.set(key, variant);
  }
  if (!Number.isSafeInteger(stopSeq) || !stopId || !stopNameE) {
    variant.invalidStops = true;
    continue;
  }
  const prior = variant.stops.find((stop) => stop.stopSeq === stopSeq);
  if (prior && (prior.stopId !== stopId || prior.stopNameE !== stopNameE)) variant.invalidStops = true;
  else if (!prior) variant.stops.push({ stopId, stopNameE, stopSeq });
}
for (const variant of variants.values()) {
  variant.stops.sort((a, b) => a.stopSeq - b.stopSeq);
  if (variant.stops.some((stop, index) => stop.stopSeq !== index + 1)) variant.invalidStops = true;
}

const pageByRoute = new Map<number, string | null>();
const output: GmbStopFares = {};
const counts = { variants: variants.size, priced: 0, noTable: 0, noMatchingTable: 0, invalidStopSequence: 0, sectionAlignmentUnresolved: 0, flat: 0, sectional: 0, stopPrices: 0 };
const unresolved: Array<{ key: string; reason: string; origin: string }> = [];
for (const [key, variant] of variants) {
  if (variant.invalidStops) {
    counts.invalidStopSequence += 1;
    unresolved.push({ key, reason: "TD stop sequence has a duplicate, missing, or invalid stopSeq", origin: variant.stops[0]?.stopNameE ?? "" });
    continue;
  }
  let page = pageByRoute.get(variant.routeId);
  if (page === undefined) {
    page = await readPage(variant.routeId);
    pageByRoute.set(variant.routeId, page);
  }
  if (!page) {
    counts.noTable += 1;
    unresolved.push({ key, reason: "TD route page unavailable", origin: variant.stops[0]?.stopNameE ?? "" });
    continue;
  }
  const tables = parseGmbFareTables(page);
  if (tables.length === 0) {
    counts.noTable += 1;
    continue;
  }
  const routeStops: GmbFareSectionStop[] = variant.stops.map((stop) => ({ stopId: stop.stopId, name: stop.stopNameE }));
  const table = selectGmbFareTable(routeStops, tables);
  if (!table) {
    counts.noMatchingTable += 1;
    unresolved.push({ key, reason: "No unique TD faretable heading matched this direction's first stop", origin: variant.stops[0]?.stopNameE ?? "" });
    continue;
  }
  const classification = classifyGmbFares(table, variant.fare);
  if (classification.kind === "flat") {
    counts.flat += 1;
    continue;
  }
  if (classification.kind !== "sectioned") continue;
  counts.sectional += 1;
  const mapped = mapGmbStopFareTable(routeStops, table, variant.fare);
  if (!mapped) {
    counts.sectionAlignmentUnresolved += 1;
    unresolved.push({ key, reason: "At least one fare-section boundary could not be uniquely aligned to TD stops", origin: variant.stops[0]?.stopNameE ?? "" });
    continue;
  }
  if (mapped.ids.length !== mapped.f.length || mapped.ids.some((id, i) => id !== routeStops[i]?.stopId)) {
    throw new Error(`GMB stop fare alignment invariant failed for ${key}`);
  }
  output[key] = mapped;
  counts.priced += 1;
  counts.stopPrices += mapped.f.filter((fare) => typeof fare === "number" && fare > 0).length;
}

const payload = {
  version: 1,
  generatedAt: new Date().toISOString(),
  sources: {
    routeStops: TD_GMB,
    tariffs: "https://h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php?lang=EN&route_id={routeId}",
    geoJsonReadAt: geo.readAt,
  },
  note: "Per-stop boarding fares to the route's final published fare section, derived only when every named TD fare section maps in order to the native stop sequence. A null entry marks a stop the matrix does not price; an absent route key means no unambiguous per-stop fare could be derived. Route fares remain available as fallback.",
  counts,
  unresolved,
  fares: Object.fromEntries(Object.entries(output).sort(([a], [b]) => a.localeCompare(b))),
};
writeFileSync(OUTPUT, `${JSON.stringify(payload, null, 2)}\n`);
console.log(`GMB per-stop fares: ${counts.priced}/${counts.variants} variants (${counts.flat} flat, ${counts.sectional} sectioned); ${counts.stopPrices} stop prices; unresolved ${counts.noTable} no table, ${counts.noMatchingTable} no unique direction table, ${counts.sectionAlignmentUnresolved} section alignment.`);
