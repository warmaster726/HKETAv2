import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildCtbGtfsSchedules,
  discoverCtbGtfsMappings,
  matchOperatorGtfsCalls,
  runtimeCtbGtfsSchedulePatterns,
  uniqueGtfsSchedulePatterns,
} from "../lib/kmb-gtfs-schedules.mts";
import type { RouteRow } from "../lib/data-types.mts";

const source = JSON.parse(
  readFileSync(new URL("../../data/ctb-gtfs-schedules.json", import.meta.url), "utf8"),
);
const routeIndex = JSON.parse(
  readFileSync(new URL("../../data/routes.index.json", import.meta.url), "utf8"),
) as {
  routes: Array<RouteRow & { gtfs?: Array<{ routeId: string }> | { routeId: string } }>;
};
const key = "CTB:R:O:0";
const catalogue = [{ o: "CTB", code: "R", dir: "O", stops: ["ctb-a", "ctb-b", "ctb-c"] }];
const ctbStops = new Map([
  ["ctb-a", { lat: 22.3, lng: 114.17, n: ["Alpha Terminal"] }],
  ["ctb-b", { lat: 22.301, lng: 114.17, n: ["Market Street"] }],
  ["ctb-c", { lat: 22.302, lng: 114.17, n: ["Beta Terminal"] }],
]);
const gtfsStops = new Map([
  ["gtfs-a", { stop_lat: "22.3000", stop_lon: "114.1700", stop_name: "Alpha Terminal" }],
  ["gtfs-b", { stop_lat: "22.3010", stop_lon: "114.1700", stop_name: "Market Street" }],
  ["gtfs-c", { stop_lat: "22.3020", stop_lon: "114.1700", stop_name: "Beta Terminal" }],
  ["gtfs-extra", { stop_lat: "22.3020", stop_lon: "114.1710", stop_name: "Depot" }],
]);

function tripRows(tripId: string, { extra = false }: { extra?: boolean } = {}) {
  const rows = [
    { stop_id: "gtfs-a", pickup_type: "0", drop_off_type: "0" },
    { stop_id: "gtfs-b", pickup_type: "0", drop_off_type: "0" },
    { stop_id: "gtfs-c", pickup_type: "0", drop_off_type: "0" },
  ];
  if (extra) rows.push({ stop_id: "gtfs-extra", pickup_type: "1", drop_off_type: "0" });
  return rows.map((row, index) => ({
    trip_id: tripId,
    arrival_time: index === 0 ? "06:00:00" : index === rows.length - 1 ? "06:30:00" : "",
    departure_time: index === 0 ? "06:00:00" : index === rows.length - 1 ? "06:30:00" : "",
    stop_sequence: String(index + 1),
    ...row,
  }));
}

function discovery({
  agencies = ["CTB"],
  duplicate = false,
  dominant = false,
}: {
  agencies?: string[];
  duplicate?: boolean;
  dominant?: boolean;
} = {}) {
  const routes = agencies.map((agency_id, index) => ({
    route_id: String(101 + index),
    agency_id,
    route_short_name: "R",
    route_long_name: "R - ALPHA TO BETA",
  }));
  const trips = routes.map((route, index) => ({
    route_id: route.route_id,
    service_id: String(287 + index),
    trip_id: `${route.route_id}-1-${287 + index}-0600`,
  }));
  const stopTimes = trips.flatMap((trip, index) =>
    tripRows(trip.trip_id, {
      extra: dominant && index === 1,
    }),
  );
  const selectedRoutes = duplicate ? routes : routes.slice(0, 1);
  const selectedTrips = duplicate ? trips : trips.slice(0, 1);
  const selectedIds = new Set(selectedTrips.map((trip) => trip.trip_id));
  return discoverCtbGtfsMappings({
    catalogue,
    routes: selectedRoutes,
    trips: selectedTrips,
    stopTimes: stopTimes.filter((row) => selectedIds.has(row.trip_id)),
    ctbStops,
    gtfsStops,
  });
}

test("the committed Citybus schedule profiles attach only to verified catalogue pattern keys", () => {
  const keys = Object.keys(runtimeCtbGtfsSchedulePatterns(source)).sort();
  const attached = routeIndex.routes
    .filter((row) => row.o === "CTB" && row.gtfs)
    .map((row) => `CTB:${row.code}:${row.dir}:${row.v ?? 0}`)
    .sort();
  const profiles: any[] = Object.values(source.patterns).flatMap((value: any) =>
    Array.isArray(value) ? value : [value],
  );
  assert.equal(source.version, 2);
  assert.deepEqual(attached, keys);
  assert.equal(
    attached.length,
    source.coverage.uniqueSequence +
      source.coverage.dominantCandidate +
      source.coverage.equivalentSequence,
  );
  assert.equal(
    source.coverage.cataloguePatterns,
    routeIndex.routes.filter((row) => row.o === "CTB").length,
  );
  assert.equal(source.coverage.mapped, keys.length);
  assert.equal(source.coverage.mappedSchedules, profiles.length);
  assert.equal(
    source.coverage.uniqueSequence +
      source.coverage.dominantCandidate +
      source.coverage.equivalentSequence,
    source.coverage.mapped,
  );
  assert.ok(source.coverage.ambiguous >= 0);
  assert.ok(
    profiles.every(
      (pattern) =>
        pattern.source === "td-pt-headway-gtfs" &&
        pattern.origin.operator === "CTB" &&
        pattern.calls?.length &&
        pattern.origin.stopId === pattern.calls[0].stopId &&
        pattern.journeyToleranceFraction === 0.25,
    ),
  );
  assert.ok(
    source.verifiedMappings.every(
      (row: any) =>
        row.crosswalkEvidence.ctbStopCount === row.crosswalkEvidence.matchedNativeCalls &&
        row.crosswalkEvidence.maxDistanceM <= 220,
    ),
  );
  assert.ok(
    profiles.flatMap((pattern) => pattern.services).some((service: any) => service.windows.length),
    "frequency windows must remain available",
  );
  assert.ok(
    profiles
      .flatMap((pattern) => pattern.services)
      .some((service: any) => service.scheduledTrips?.length),
    "fixed-time trips must remain distinct",
  );
  assert.ok(
    source.verifiedMappings.some((row: any) => row.agencyId === "KMB+CTB") ||
      source.verifiedMappings.some((row: any) => row.agencyId === "LWB+CTB"),
    "a shared-agency GTFS record should be eligible only after Citybus stop matching",
  );
});

test("the Citybus 11 short-working co-maps identical GTFS stop patterns to one native variant", () => {
  const variantKey = "CTB:11:O:1";
  const profiles = source.patterns[variantKey];
  assert.ok(Array.isArray(profiles));
  assert.deepEqual(profiles.map((row: any) => `${row.routeId}/${row.directionId}`).sort(), [
    "8445/1",
    "8446/1",
  ]);
  assert.equal(profiles[0].calls.length, 18);
  assert.equal(profiles[1].calls.length, 18);
  assert.equal(profiles[0].journeyToleranceFraction, 0.25);
  assert.equal(profiles[1].journeyToleranceFraction, 0.25);
  assert.equal(source.coverage.equivalentSequence, 1);
  assert.equal(source.coverage.ambiguous, 0);
  const attached = routeIndex.routes.find(
    (row) => row.o === "CTB" && row.code === "11" && row.dir === "O" && row.v === 1,
  )?.gtfs;
  assert.ok(Array.isArray(attached));
  assert.deepEqual(attached.map((row) => row.routeId).sort(), ["8445", "8446"]);
});

test("a joint-agency GTFS route can map to Citybus only through its ordered native stops", () => {
  const shared = discovery({ agencies: ["KMB+CTB"] });
  assert.equal(shared.mappings.length, 1);
  assert.equal(shared.mappings[0].agencyId, "KMB+CTB");
  assert.equal(shared.mappings[0].key, key);

  const kmbOnly = discovery({ agencies: ["KMB"] });
  assert.equal(kmbOnly.mappings.length, 0);
  assert.equal(kmbOnly.coverage.noGtfsRoute, 1);
});

test("identical ordered GTFS patterns from two route records both map to one Citybus variant", () => {
  const result = discovery({ agencies: ["CTB", "KMB+CTB"], duplicate: true });
  assert.equal(result.mappings.length, 2);
  assert.equal(result.coverage.mapped, 1);
  assert.equal(result.coverage.equivalentSequence, 1);
  assert.equal(result.coverage.ambiguous, 0);
  assert.deepEqual(result.mappings.map((row: any) => row.routeId).sort(), ["101", "102"]);
  assert.ok(
    result.mappings.every(
      (row: any) => row.crosswalkEvidence.resolutionBasis === "equivalent-sequence",
    ),
  );
});

test("a strict Pareto-dominant ordered-call candidate resolves a Citybus schedule crosswalk", () => {
  const result = discovery({ agencies: ["CTB", "KMB+CTB"], duplicate: true, dominant: true });
  assert.equal(result.mappings.length, 1);
  assert.equal(result.coverage.mapped, 1);
  assert.equal(result.coverage.dominantCandidate, 1);
  assert.equal(result.coverage.ambiguous, 0);
  assert.equal(result.mappings[0].routeId, "101");
});

test("the strict unique-only filter remains available for conservative consumers", () => {
  const schedules = {
    verifiedMappings: [
      { key: "CTB:unique:O:0", crosswalkEvidence: { resolutionBasis: "unique-sequence" } },
      { key: "CTB:legacy:O:0", crosswalkEvidence: { resolutionBasis: "dominant-candidate" } },
      { key: "CTB:missing:O:0", crosswalkEvidence: {} },
    ],
    patterns: {
      "CTB:unique:O:0": { services: [] },
      "CTB:legacy:O:0": { services: [] },
      "CTB:missing:O:0": { services: [] },
      "CTB:unverified:O:0": { services: [] },
    },
  };
  assert.deepEqual(Object.keys(uniqueGtfsSchedulePatterns(schedules)), ["CTB:unique:O:0"]);
  assert.deepEqual(Object.keys(runtimeCtbGtfsSchedulePatterns(schedules)).sort(), [
    "CTB:legacy:O:0",
    "CTB:unique:O:0",
  ]);
});

test("the shared sequence aligner accepts Citybus stops and only skips no-pickup GTFS-only calls", () => {
  const calls = catalogue[0]!.stops.map((stopId, index) => ({ sequence: index + 1, stopId }));
  const gtfsCalls = [
    { stop_sequence: "1", stop_id: "gtfs-a", pickup_type: "0" },
    { stop_sequence: "2", stop_id: "gtfs-b", pickup_type: "0" },
    { stop_sequence: "3", stop_id: "gtfs-c", pickup_type: "0" },
    { stop_sequence: "4", stop_id: "gtfs-extra", pickup_type: "1" },
  ];
  assert.equal(matchOperatorGtfsCalls(calls, gtfsCalls, ctbStops, gtfsStops)?.skippedGtfsCalls, 1);
});

test("Citybus schedule generation retains its stop namespace and fixed origin/terminal times", () => {
  const discovered = discovery({ agencies: ["KMB+CTB"] });
  const route = {
    route_id: "101",
    agency_id: "KMB+CTB",
    route_short_name: "R",
    route_long_name: "R - ALPHA TO BETA",
  };
  const trip = { route_id: "101", service_id: "287", trip_id: "101-1-287-0600" };
  const stopTimes = tripRows(trip.trip_id);
  const built = buildCtbGtfsSchedules({
    routes: [route],
    trips: [trip],
    frequencies: [],
    calendar: [
      {
        service_id: "287",
        monday: "1",
        tuesday: "1",
        wednesday: "1",
        thursday: "1",
        friday: "1",
        saturday: "0",
        sunday: "0",
        start_date: "20260101",
        end_date: "20991231",
      },
    ],
    calendarDates: [],
    stopTimes,
    mappings: discovered.mappings,
    coverage: discovered.coverage,
    revisionDate: "2026-11-10",
  });
  const profile: any = built.patterns[key];
  assert.equal(profile.origin.operator, "CTB");
  assert.deepEqual(
    profile.calls,
    catalogue[0]!.stops.map((stopId, index) => ({ sequence: index + 1, stopId })),
  );
  assert.deepEqual(profile.services[0].scheduledTrips, [
    { departureSeconds: 21_600, terminalSeconds: 23_400 },
  ]);
  assert.equal(profile.terminalSequence, 3);
  assert.equal(profile.journeyToleranceFraction, 0.25);
});
