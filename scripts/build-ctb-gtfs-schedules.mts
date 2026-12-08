#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RouteIndexFile, StopIndexFile } from "./lib/data-types.mts";
import { fetchRawSourceText } from "./lib/raw-source.mts";
import {
  buildCtbGtfsSchedules,
  CTB_GTFS_AGENCIES,
  discoverCtbGtfsMappings,
  parseCsv,
  parseTripStopTimes,
} from "./lib/kmb-gtfs-schedules.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "ctb-gtfs-schedules.json");
const ROUTES_FILE = join(ROOT, "data", "routes.index.json");
const STOPS_FILE = join(ROOT, "data", "stops.index.json");
const BASE = "https://static.data.gov.hk/td/pt-headway-en";

async function getText(file) {
  const text = await fetchRawSourceText(`${BASE}/${file}`, {
    timeoutMs: 60_000,
    headers: { accept: "text/plain" },
  });
  if (text === null) throw new Error(`GTFS ${file} was not found`);
  return text;
}

function mappingKey(row) {
  return `CTB:${row.code}:${row.dir}:${row.v ?? 0}`;
}

const [routeIndexText, stopIndexText] = await Promise.all([
  readFile(ROUTES_FILE, "utf8"),
  readFile(STOPS_FILE, "utf8"),
]);
const routeIndex = JSON.parse(routeIndexText) as RouteIndexFile;
const stopIndex = JSON.parse(stopIndexText) as StopIndexFile;
if (!Array.isArray(routeIndex.routes) || !Array.isArray(stopIndex.stops)) {
  throw new Error("The route and stop indexes are required to verify Citybus GTFS call sequences");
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
const catalogue = routeIndex.routes.filter((row) => row.o === "CTB");
const catalogueCodes = new Set(catalogue.map((row) => String(row.code).trim().toUpperCase()));
const candidateRoutes = gtfsRoutes.filter(
  (route) =>
    CTB_GTFS_AGENCIES.has(route.agency_id) &&
    catalogueCodes.has(
      String(route.route_short_name ?? "")
        .trim()
        .toUpperCase(),
    ),
);
const candidateRouteIds = new Set(candidateRoutes.map((route) => String(route.route_id)));
const selectedTrips = allTrips.filter((trip) => candidateRouteIds.has(String(trip.route_id)));
const selectedTripIds = new Set(selectedTrips.map((trip) => String(trip.trip_id)));
const selectedStopTimes = parseTripStopTimes(stopTimesText, selectedTripIds);
const gtfsStops = new Map(gtfsStopRows.map((stop) => [String(stop.stop_id), stop]));
const ctbStops = new Map(
  stopIndex.stops.filter((stop) => stop.o === "CTB").map((stop) => [String(stop.id), stop]),
);

const sharedAgencyRouteCounts = Object.fromEntries(
  [...new Set(candidateRoutes.map((route) => route.agency_id))]
    .sort()
    .map((agencyId) => [
      agencyId,
      candidateRoutes.filter((route) => route.agency_id === agencyId).length,
    ]),
);
console.log(
  `GTFS snapshot ${revisionDate}: ${catalogue.length} Citybus catalogue patterns; ` +
    `${catalogueCodes.size} route codes, ${candidateRoutes.length} exact-name CTB/shared-agency route records; ` +
    `${selectedTripIds.size} candidate trips and ${selectedStopTimes.length} selected stop_times rows`,
);
console.log(`Candidate GTFS route records by agency: ${JSON.stringify(sharedAgencyRouteCounts)}`);

const discovered = discoverCtbGtfsMappings({
  catalogue,
  routes: candidateRoutes,
  trips: selectedTrips,
  stopTimes: selectedStopTimes,
  ctbStops,
  gtfsStops,
});
const built = {
  ...buildCtbGtfsSchedules({
    routes: candidateRoutes,
    trips: selectedTrips,
    frequencies,
    calendar,
    calendarDates,
    stopTimes: selectedStopTimes,
    mappings: discovered.mappings,
    coverage: {
      ...discovered.coverage,
      gtfsCandidateRouteRecords: candidateRoutes.length,
      gtfsCandidateRouteIds: candidateRouteIds.size,
      candidateTrips: selectedTripIds.size,
      candidateStopTimeRows: selectedStopTimes.length,
      candidateRoutesByAgency: sharedAgencyRouteCounts,
    },
    revisionDate,
  }),
  generatedAt: new Date().toISOString(),
};
const generatedAt = built.generatedAt;

// Attach only the verified crosswalk to the exact Citybus code/direction/variant row. Clear old
// Citybus profiles first so a mapping removed by a later feed revision cannot remain in the app.
const attachedKeys = new Set();
const attachedRoutes = routeIndex.routes.map((row) => {
  if (row.o !== "CTB") return row;
  const key = mappingKey(row);
  const { gtfs: _oldProfile, ...withoutOldProfile } = row;
  const profile = built.patterns[key];
  if (!profile) return withoutOldProfile;
  if (attachedKeys.has(key))
    throw new Error(`Duplicate Citybus catalogue key while attaching ${key}`);
  attachedKeys.add(key);
  return { ...withoutOldProfile, gtfs: profile };
});
const missingAttachments = Object.keys(built.patterns).filter((key) => !attachedKeys.has(key));
if (missingAttachments.length) {
  throw new Error(
    `Validated Citybus GTFS profiles have no unique route catalogue row: ${missingAttachments.slice(0, 10).join(", ")}`,
  );
}
built.coverage.routeCatalogueAttached = attachedKeys.size;

await mkdir(dirname(OUT), { recursive: true });
await Promise.all([
  writeFile(OUT, `${JSON.stringify(built)}\n`),
  writeFile(
    ROUTES_FILE,
    `${JSON.stringify({ ...routeIndex, version: 2, generatedAt, routes: attachedRoutes })}\n`,
  ),
]);
console.log(
  `GTFS Citybus crosswalk: ${built.coverage.mapped}/${built.coverage.cataloguePatterns} ` +
    `catalogue patterns received ${built.coverage.mappedSchedules} usable schedule profiles ` +
    `(${built.coverage.uniqueSequence} unique sequence, ` +
    `${built.coverage.dominantCandidate} dominant, ${built.coverage.equivalentSequence} equivalent); ` +
    `${built.coverage.ambiguous} ambiguous, ` +
    `${built.coverage.noSequenceMatch} failed ordered-stop matching, ${built.coverage.noGtfsRoute} have no exact GTFS route code, ` +
    `${built.coverage.noUsableSchedule} matched stops but had no usable schedule times. ` +
    `${built.coverage.patternsWithTimedIntermediateCalls} patterns expose complete timed intermediate calls ` +
    `across ${built.coverage.timedIntermediateServiceWindows} service/call windows.`,
);
console.log(
  `Attached ${attachedKeys.size} catalogue patterns; wrote ${built.coverage.mappedSchedules} profiles to ${OUT}`,
);
