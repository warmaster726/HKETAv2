#!/usr/bin/env node
/** Build GMB fares directly from TD's structured ROUTE/RSTOP/FARE XML. */
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTdGmbXml, TD_GMB_XML } from "./lib/td-gmb-xml.mts";
import { gmbFaresRefreshOptions } from "./lib/gmb-fares-refresh-policy.mts";
import { gmbFareKey } from "../packages/core/src/gmbFares.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = join(ROOT, "data", "gmb-fares.json");
const OUT_OD_FILE = join(ROOT, "data", "gmb-fares-od.json");
const refreshOptions = gmbFaresRefreshOptions(
  process.env.GMB_FARES_REFRESH,
  process.argv,
  existsSync(OUT_FILE),
);
if (refreshOptions.skip) {
  console.log("GMB fares are not due; retaining the last validated data/gmb-fares.json artifact.");
  process.exit(0);
}
const xml = await loadTdGmbXml(refreshOptions.refresh);

const sequenceByKey = new Map<string, Array<{ id: string; pickDrop: number }>>();
for (const row of xml.routeStops) {
  const key = gmbFareKey(Number(row.ROUTE_ID), Number(row.ROUTE_SEQ));
  const seq = Number(row.STOP_SEQ);
  if (!Number.isSafeInteger(seq) || seq < 1 || !row.STOP_ID)
    throw new Error(`Invalid GMB route-stop row: ${JSON.stringify(row)}`);
  const stops = sequenceByKey.get(key) ?? [];
  if (stops[seq - 1]) throw new Error(`Duplicate GMB stop sequence ${key} / ${seq}`);
  stops[seq - 1] = { id: row.STOP_ID, pickDrop: Number(row.STOP_PICK_DROP) };
  sequenceByKey.set(key, stops);
}
for (const [key, stops] of sequenceByKey) {
  if (stops.some((stop) => !stop)) throw new Error(`Gap in GMB stop sequence ${key}`);
}

const routeById = new Map(xml.routes.map((route) => [route.ROUTE_ID, route]));
const matrixByKey = new Map<string, Array<[number, number, number]>>();
for (const row of xml.fares) {
  const key = gmbFareKey(Number(row.ROUTE_ID), Number(row.ROUTE_SEQ));
  const on = Number(row.ON_SEQ);
  const off = Number(row.OFF_SEQ);
  const price = Number(row.PRICE);
  const stops = sequenceByKey.get(key);
  if (
    !stops ||
    !Number.isSafeInteger(on) ||
    !Number.isSafeInteger(off) ||
    on < 1 ||
    off <= on ||
    off > stops.length ||
    !Number.isFinite(price) ||
    price < 0
  ) {
    throw new Error(`Invalid TD GMB fare cell: ${JSON.stringify(row)}`);
  }
  if (![2, 3].includes(stops[on - 1]!.pickDrop) || ![1, 3].includes(stops[off - 1]!.pickDrop)) {
    throw new Error(`Fare OD endpoints conflict with TD pick/drop flags: ${key} ${on}->${off}`);
  }
  const cells = matrixByKey.get(key) ?? [];
  cells.push([on, off, price]);
  matrixByKey.set(key, cells);
}

const flat: Record<string, number> = {};
const lowest: Record<string, number> = {};
const full: Record<string, number> = {};
const byStop: Record<string, { ids: string[]; f: Array<number | null> }> = {};
const od: Record<
  string,
  { ids: string[]; fares: Array<[onSeq: number, offSeq: number, price: number]> }
> = {};
let pricedVariants = 0;
let matrixRows = 0;
let pickupStops = 0;
for (const [key, stops] of sequenceByKey) {
  const cells = matrixByKey.get(key) ?? [];
  const route = routeById.get(key.split("|")[0]!);
  if (cells.length === 0) throw new Error(`TD GMB variant has no OD fares: ${key}`);
  cells.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ids = stops.map((stop) => stop.id);
  od[key] = { ids, fares: cells };
  matrixRows += cells.length;
  const values = cells.map((cell) => cell[2]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const isFlat = Math.abs(max - min) < 0.005;
  if (!isFlat && min > 0) lowest[key] = min;
  const recorded = Number(route?.FULL_FARE);
  if (Number.isFinite(recorded) && recorded > 0) full[key] = recorded;
  if (isFlat && min > 0) flat[key] = min;

  const finalStopSeq = stops.length;
  const fareByOn = new Map(
    cells.filter((cell) => cell[1] === finalStopSeq).map((cell) => [cell[0], cell[2]]),
  );
  for (let index = 0; index < stops.length; index += 1) {
    if (![2, 3].includes(stops[index]!.pickDrop)) continue;
    if (!fareByOn.has(index + 1))
      throw new Error(`TD GMB pickup stop lacks fare to final stop: ${key} ON_SEQ=${index + 1}`);
    pickupStops += 1;
  }
  byStop[key] = {
    ids,
    // This compatibility view is explicitly the fare from each boardable stop to the
    // final stop in this TD journey. The complete OD matrix below remains lossless.
    f: stops.map((stop, index) =>
      [2, 3].includes(stop.pickDrop) ? fareByOn.get(index + 1) || null : null,
    ),
  };
  pricedVariants += 1;
}

const sorted = <T,>(record: Record<string, T>) =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
const generatedAt = new Date().toISOString();
const sources = {
  dataset: "TD Routes and fares of public transport (XML)",
  urls: TD_GMB_XML,
  generated: xml.generated,
};
const counts = { variants: sequenceByKey.size, pricedVariants, fareRows: matrixRows, pickupStops };
const payload = {
  version: 3,
  generatedAt,
  sources,
  counts,
  odStaging: { key: "staging/gmb-od/current.json", schemaVersion: 1 },
  note: "The lossless OD matrix is written to the workflow-local data/gmb-fares-od.json sidecar for validation and KV staging. byStop remains the app compatibility projection to each journey's final stop.",
  flat: sorted(flat),
  lowest: sorted(lowest),
  full: sorted(full),
  byStop: sorted(byStop),
};
const odPayload = {
  schemaVersion: 1,
  generatedAt,
  sources,
  counts,
  source: "TD GMB ROUTE_GMB.xml + RSTOP_GMB.xml + FARE_GMB.xml",
  od: sorted(od),
};
writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`);
writeFileSync(OUT_OD_FILE, `${JSON.stringify(odPayload, null, 2)}\n`);
console.log(
  `GMB XML fares: ${matrixRows.toLocaleString()} OD cells across ${pricedVariants} variants; ${Object.keys(flat).length} flat variants; wrote ${OUT_FILE} and ${OUT_OD_FILE}`,
);
