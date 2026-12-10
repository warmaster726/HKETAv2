#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RouteIndexFile, StopIndexFile } from "./lib/data-types.mts";
import { fetchRawSourceJson, fetchRawSourceText } from "./lib/raw-source.mts";
import {
  buildKmbGtfsSchedules,
  discoverKmbGtfsMappings,
  KMB_FAMILY_GTFS_AGENCIES,
  parseCsv,
  parseTripStopTimes,
  preserveLegacyDominantKmbSchedules,
} from "./lib/kmb-gtfs-schedules.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "kmb-gtfs-schedules.json");
const ROUTES_FILE = join(ROOT, "data", "routes.index.json");
const STOPS_FILE = join(ROOT, "data", "stops.index.json");
const BASE = "https://static.data.gov.hk/td/pt-headway-en";
const KMB_BASE = "https://data.etabus.gov.hk/v1/transport/kmb";
const ROUTE_STOP_CONCURRENCY = 8;

async function getText(file) {
  const url = `${BASE}/${file}`;
  const text = await fetchRawSourceText(url, {
    timeoutMs: 60_000,
    headers: { accept: "text/plain" },
  });
  if (text === null) throw new Error(`GTFS ${file} was not found`);
  return text;
}

function mappingKey(row) {
  return `KMB:${row.code}:${row.dir}:${row.st ?? 1}`;
}

async function getKmbCalls(row) {
  const direction = row.dir === "O" ? "outbound" : row.dir === "I" ? "inbound" : null;
  if (!direction) return { key: mappingKey(row), calls: [], error: `invalid direction ${row.dir}` };
  const serviceType = row.st ?? 1;
  const url = `${KMB_BASE}/route-stop/${encodeURIComponent(row.code)}/${direction}/${serviceType}`;
  let lastError = "unknown error";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const payload = await fetchRawSourceJson<{ data?: { seq?: unknown; stop?: unknown }[] }>(
        url,
        {
          timeoutMs: 30_000,
        },
      );
      if (!Array.isArray(payload?.data)) throw new Error("missing data array");
      const calls = payload.data
        .map((call) => ({ sequence: Number(call.seq), stopId: String(call.stop) }))
        .filter(
          (call) =>
            Number.isInteger(call.sequence) && call.sequence > 0 && call.stopId !== "undefined",
        )
        .sort((a, b) => a.sequence - b.sequence);
      // A valid empty list is a catalogue pattern without an available native stop sequence,
      // not a transient HTTP failure. Let crosswalk discovery leave it unmapped and clear any
      // stale GTFS profile rather than retrying or attaching a prior sequence.
      return { key: mappingKey(row), calls, error: null };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }
  return { key: mappingKey(row), calls: [], error: lastError };
}

async function mapBatches(items, size, fn) {
  const output = [];
  for (let start = 0; start < items.length; start += size) {
    const batch = items.slice(start, start + size);
    output.push(...(await Promise.all(batch.map(fn))));
    if (start === 0 || start + size >= items.length || Math.floor(start / size) % 10 === 9) {
      console.log(
        `KMB route-stop crosswalk requests: ${Math.min(start + size, items.length)}/${items.length}`,
      );
    }
  }
  return output;
}

const [routeIndexText, stopIndexText, previousSchedulesText] = await Promise.all([
  readFile(ROUTES_FILE, "utf8"),
  readFile(STOPS_FILE, "utf8"),
  readFile(OUT, "utf8").catch(() => null),
]);
const previousSchedules = previousSchedulesText ? JSON.parse(previousSchedulesText) : null;
const routeIndex = JSON.parse(routeIndexText) as RouteIndexFile;
const stopIndex = JSON.parse(stopIndexText) as StopIndexFile;
if (!Array.isArray(routeIndex.routes) || !Array.isArray(stopIndex.stops)) {
  throw new Error("The route and stop indexes are required to verify GTFS call sequences");
}

const files = [
  "routes.txt",
  "trips.txt",
  "frequencies.txt",
  "calendar.txt",
  "calendar_dates.txt",
  "stop_times.txt",
  "stops.txt",
  "DATA_LAST_UPDATED_DATE.csv",
];
const texts = await Promise.all(files.map(getText));
const [
  routesText,
  tripsText,
  frequenciesText,
  calendarText,
  calendarDatesText,
  stopTimesText,
  stopsText,
  revisionText,
] = texts;
const revisionDate = revisionText.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
if (!revisionDate) throw new Error("GTFS DATA_LAST_UPDATED_DATE.csv contains no ISO revision date");

const gtfsRoutes = parseCsv(routesText);
const allTrips = parseCsv(tripsText);
const frequencies = parseCsv(frequenciesText);
const calendar = parseCsv(calendarText);
const calendarDates = parseCsv(calendarDatesText);
const gtfsStopRows = parseCsv(stopsText);
const catalogue = routeIndex.routes.filter((row) => row.o === "KMB");
const routeNames = new Set(
  gtfsRoutes
    .filter((route) => KMB_FAMILY_GTFS_AGENCIES.has(route.agency_id))
    .map((route) =>
      String(route.route_short_name ?? "")
        .trim()
        .toUpperCase(),
    ),
);
const candidateEntries = catalogue.filter((row) =>
  routeNames.has(String(row.code).trim().toUpperCase()),
);
const candidateCodes = new Set(
  candidateEntries.map((row) => String(row.code).trim().toUpperCase()),
);
const candidateGtfsRouteIds = new Set(
  gtfsRoutes
    .filter(
      (route) =>
        KMB_FAMILY_GTFS_AGENCIES.has(route.agency_id) &&
        candidateCodes.has(
          String(route.route_short_name ?? "")
            .trim()
            .toUpperCase(),
        ),
    )
    .map((route) => String(route.route_id)),
);
const selectedTrips = allTrips.filter((trip) => candidateGtfsRouteIds.has(String(trip.route_id)));
const selectedTripIds = new Set(selectedTrips.map((trip) => trip.trip_id));
const selectedStopTimes = parseTripStopTimes(stopTimesText, selectedTripIds);
const gtfsStops = new Map(gtfsStopRows.map((stop) => [String(stop.stop_id), stop]));
const kmbStops = new Map(
  stopIndex.stops.filter((stop) => stop.o === "KMB").map((stop) => [String(stop.id), stop]),
);

console.log(
  `GTFS snapshot ${revisionDate}: ${catalogue.length} KMB/LWB catalogue patterns; ` +
    `${candidateEntries.length} have an exact KMB-family GTFS route number; ` +
    `${selectedTripIds.size} candidate trips and ${selectedStopTimes.length} selected stop_times rows`,
);
console.log(`Fetching ${candidateEntries.length} KMB route-stop lists for sequence verification…`);
const routeStopResults = await mapBatches(candidateEntries, ROUTE_STOP_CONCURRENCY, getKmbCalls);
const kmbCallsByKey = new Map(
  routeStopResults.filter((row) => row.calls.length).map((row) => [row.key, row.calls]),
);
const routeStopErrors = routeStopResults.filter((row) => row.error);
if (routeStopErrors.length) {
  throw new Error(
    `KMB route-stop failures (${routeStopErrors.length}/${candidateEntries.length}); ` +
      `refusing to publish an incomplete GTFS crosswalk. Examples: ${routeStopErrors
        .slice(0, 5)
        .map((row) => `${row.key} ${row.error}`)
        .join("; ")}`,
  );
}

const discovered = discoverKmbGtfsMappings({
  catalogue,
  routes: gtfsRoutes,
  trips: selectedTrips,
  stopTimes: selectedStopTimes,
  kmbStops,
  gtfsStops,
  kmbCallsByKey,
});
const built = preserveLegacyDominantKmbSchedules(
  {
    ...buildKmbGtfsSchedules({
      routes: gtfsRoutes,
      trips: selectedTrips,
      frequencies,
      calendar,
      calendarDates,
      stopTimes: selectedStopTimes,
      mappings: discovered.mappings,
      coverage: {
        ...discovered.coverage,
        routeStopRequestErrors: routeStopErrors.length,
        routeStopErrorExamples: routeStopErrors
          .slice(0, 40)
          .map(({ key, error }) => ({ key, error })),
      },
      revisionDate,
    }),
    generatedAt: new Date().toISOString(),
  },
  previousSchedules,
  new Set(catalogue.map(mappingKey)),
);

// Attach by the exact native KMB key, clearing profiles that no longer pass the current
// stop-sequence validation. This keeps a standalone GTFS refresh from leaving stale evidence.
const attachedKeys = new Set();
const attachedRoutes = routeIndex.routes.map((row) => {
  if (row.o !== "KMB") return row;
  const key = mappingKey(row);
  const { gtfs: _oldProfile, ...withoutOldProfile } = row;
  const profile = built.patterns[key];
  if (!profile) return withoutOldProfile;
  if (attachedKeys.has(key))
    throw new Error(`Duplicate route catalogue key while attaching ${key}`);
  attachedKeys.add(key);
  return { ...withoutOldProfile, gtfs: profile };
});
const missingAttachments = Object.keys(built.patterns).filter((key) => !attachedKeys.has(key));
if (missingAttachments.length) {
  throw new Error(
    `Validated GTFS profiles have no unique route catalogue row: ${missingAttachments.slice(0, 10).join(", ")}`,
  );
}
built.coverage.routeCatalogueAttached = attachedKeys.size;

await mkdir(dirname(OUT), { recursive: true });
await Promise.all([
  writeFile(OUT, `${JSON.stringify(built)}\n`),
  writeFile(ROUTES_FILE, `${JSON.stringify({ ...routeIndex, routes: attachedRoutes })}\n`),
]);
console.log(
  `GTFS KMB/LWB crosswalk: ${built.coverage.mappedSchedules}/${built.coverage.cataloguePatterns} ` +
    `patterns received a usable schedule profile (${built.coverage.uniqueSequence} unique sequence, ` +
    `${built.coverage.dominantCandidate} dominant candidate); ${built.coverage.ambiguous} ambiguous, ` +
    `${built.coverage.noSequenceMatch} failed sequence matching, ${built.coverage.noGtfsRoute} have no exact GTFS route code, ` +
    `${built.coverage.noUsableSchedule} matched stops but had no usable schedule times. ` +
    `${built.coverage.patternsWithTimedIntermediateCalls} patterns expose complete timed intermediate calls ` +
    `across ${built.coverage.timedIntermediateServiceWindows} service/call windows.`,
);
console.log(
  `Attached ${attachedKeys.size} profiles; wrote ${Object.keys(built.patterns).length} schedules from revision ${revisionDate} to ${OUT}`,
);
