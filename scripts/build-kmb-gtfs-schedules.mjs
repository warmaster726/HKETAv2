#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildKmbGtfsSchedules,
  KMB_GTFS_MAPPINGS,
  parseCsv,
  parseTripStopTimes,
} from "./lib/kmb-gtfs-schedules.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "kmb-gtfs-schedules.json");
const BASE = "https://static.data.gov.hk/td/pt-headway-en";
const KMB_BASE = "https://data.etabus.gov.hk/v1/transport/kmb";

async function getText(file) {
  const url = `${BASE}/${file}`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(60_000),
    headers: { accept: "text/plain", "user-agent": "hkbus-eta-widget/0.1" },
  });
  if (!response.ok) throw new Error(`GTFS ${file} returned HTTP ${response.status}`);
  return response.text();
}

async function getKmbCalls(mapping) {
  const [operator, route, direction, serviceType] = mapping.key.split(":");
  if (operator !== "KMB" || !route || !direction || !serviceType) {
    throw new Error(`Invalid KMB mapping key ${mapping.key}`);
  }
  const bound = direction === "O" ? "outbound" : direction === "I" ? "inbound" : null;
  if (!bound) throw new Error(`Invalid KMB direction in ${mapping.key}`);
  const url = `${KMB_BASE}/route-stop/${route}/${bound}/${serviceType}`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1" },
  });
  if (!response.ok) throw new Error(`KMB route-stop ${mapping.key} returned HTTP ${response.status}`);
  const payload = await response.json();
  if (!Array.isArray(payload?.data)) throw new Error(`KMB route-stop ${mapping.key} returned no data array`);
  return [mapping.key, payload.data.map((row) => ({ sequence: Number(row.seq), stopId: String(row.stop) }))];
}

const names = [
  "routes.txt",
  "trips.txt",
  "frequencies.txt",
  "calendar.txt",
  "calendar_dates.txt",
  "stop_times.txt",
  "DATA_LAST_UPDATED_DATE.csv",
];
const texts = await Promise.all(names.map(getText));
const [routesText, tripsText, frequenciesText, calendarText, calendarDatesText, stopTimesText, revisionText] = texts;
const revisionDate = revisionText.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
if (!revisionDate) throw new Error("GTFS DATA_LAST_UPDATED_DATE.csv contains no ISO revision date");

const routes = parseCsv(routesText);
const trips = parseCsv(tripsText);
const frequencies = parseCsv(frequenciesText);
const frequencyTripIds = new Set(frequencies.map((row) => row.trip_id));
const selectedTripIds = new Set();
for (const mapping of KMB_GTFS_MAPPINGS) {
  for (const trip of trips) {
    const fields = trip.trip_id.split("-");
    if (trip.route_id === mapping.routeId && fields[1] === mapping.directionId && frequencyTripIds.has(trip.trip_id)) {
      selectedTripIds.add(trip.trip_id);
    }
  }
}
const stopTimes = parseTripStopTimes(stopTimesText, selectedTripIds);
const kmbCalls = Object.fromEntries(await Promise.all(KMB_GTFS_MAPPINGS.map(getKmbCalls)));

const output = buildKmbGtfsSchedules({
  routes,
  trips,
  frequencies,
  calendar: parseCsv(calendarText),
  calendarDates: parseCsv(calendarDatesText),
  stopTimes,
  kmbCalls,
  revisionDate,
});
output.generatedAt = new Date().toISOString();
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(output)}\n`);
console.log(`Wrote ${Object.keys(output.patterns).length} verified KMB GTFS schedule profiles from revision ${revisionDate} to ${OUT}`);
