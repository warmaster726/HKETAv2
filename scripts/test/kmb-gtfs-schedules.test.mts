import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildKmbGtfsSchedules,
  discoverKmbGtfsMappings,
  matchKmbGtfsCalls,
  parseCsv,
  parseTripStopTimes,
  preserveLegacyDominantKmbSchedules,
  runtimeKmbGtfsSchedulePatterns,
  uniqueGtfsSchedulePatterns,
} from "../lib/kmb-gtfs-schedules.mts";
import type { RouteRow } from "../lib/data-types.mts";

const source = JSON.parse(
  readFileSync(new URL("../../data/kmb-gtfs-schedules.json", import.meta.url), "utf8"),
);
const routeIndex = JSON.parse(
  readFileSync(new URL("../../data/routes.index.json", import.meta.url), "utf8"),
) as {
  routes: RouteRow[];
};

const key = "KMB:R:O:1";
const routeRow = { o: "KMB", code: "R", dir: "O", st: 1 };
const catalogueCalls = [
  { sequence: 1, stopId: "kmb-a" },
  { sequence: 2, stopId: "kmb-b" },
  { sequence: 3, stopId: "kmb-c" },
];
const kmbStops = new Map([
  ["kmb-a", { lat: 22.3, lng: 114.17, n: ["Alpha Terminal"] }],
  ["kmb-b", { lat: 22.301, lng: 114.17, n: ["Market Street"] }],
  ["kmb-c", { lat: 22.302, lng: 114.17, n: ["Beta Terminal"] }],
]);
const gtfsStops = new Map([
  ["gtfs-a", { stop_lat: "22.3000", stop_lon: "114.1700", stop_name: "Alpha Terminal" }],
  ["gtfs-b", { stop_lat: "22.3010", stop_lon: "114.1700", stop_name: "Market Street" }],
  ["gtfs-c", { stop_lat: "22.3020", stop_lon: "114.1700", stop_name: "Beta Terminal" }],
]);

function tripTimes(
  tripId: string,
  start: string,
  end: string,
  {
    extra = false,
    timedIntermediate = false,
  }: { extra?: boolean; timedIntermediate?: boolean } = {},
): Array<Record<string, string>> {
  const rows: Array<Record<string, string>> = [
    { stop_id: "gtfs-a", pickup_type: "0", drop_off_type: "0" },
    { stop_id: "gtfs-b", pickup_type: "0", drop_off_type: "0" },
    { stop_id: "gtfs-c", pickup_type: "0", drop_off_type: "0" },
  ];
  if (extra)
    rows.splice(2, 0, {
      stop_id: "gtfs-extra",
      pickup_type: "1",
      drop_off_type: "0",
    });
  const toSeconds = (value: string) =>
    value.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  const fromSeconds = (value: number) =>
    [Math.floor(value / 3600), Math.floor((value % 3600) / 60), value % 60]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
  const intermediate = fromSeconds(Math.round((toSeconds(start) + toSeconds(end)) / 2));
  return rows.map((row, index) => {
    const time =
      index === 0 ? start : index === rows.length - 1 ? end : timedIntermediate ? intermediate : "";
    return {
      trip_id: tripId,
      arrival_time: time,
      departure_time: time,
      stop_sequence: String(index + 1),
      ...row,
    };
  });
}

function simpleDiscovery({
  extraRoute = false,
  extraOptionalRoute = false,
  farAway = false,
  ambiguousAlignment = false,
}: {
  extraRoute?: boolean;
  extraOptionalRoute?: boolean;
  farAway?: boolean;
  ambiguousAlignment?: boolean;
} = {}) {
  const baseStops = new Map(gtfsStops);
  if (farAway) {
    baseStops.set("gtfs-a", { stop_lat: "22.3100", stop_lon: "114.1800", stop_name: "Far Away" });
    baseStops.set("gtfs-b", { stop_lat: "22.3110", stop_lon: "114.1800", stop_name: "Far Away B" });
    baseStops.set("gtfs-c", { stop_lat: "22.3120", stop_lon: "114.1800", stop_name: "Far Away C" });
  }
  let calls = catalogueCalls;
  let rows = [
    {
      trip_id: "101-1-287-0600",
      arrival_time: "06:00:00",
      departure_time: "06:00:00",
      stop_sequence: "1",
      stop_id: "gtfs-a",
      pickup_type: "0",
      drop_off_type: "0",
    },
    {
      trip_id: "101-1-287-0600",
      arrival_time: "",
      departure_time: "",
      stop_sequence: "2",
      stop_id: "gtfs-b",
      pickup_type: "0",
      drop_off_type: "0",
    },
    {
      trip_id: "101-1-287-0600",
      arrival_time: "06:30:00",
      departure_time: "06:30:00",
      stop_sequence: "3",
      stop_id: "gtfs-c",
      pickup_type: "0",
      drop_off_type: "0",
    },
  ];
  baseStops.set("gtfs-extra", {
    stop_lat: "22.3015",
    stop_lon: "114.1700",
    stop_name: "Service Stop",
  });
  if (ambiguousAlignment) {
    calls = [catalogueCalls[0]!, catalogueCalls[1]!, catalogueCalls[2]!];
    baseStops.set("gtfs-x", {
      stop_lat: "22.3010",
      stop_lon: "114.1700",
      stop_name: "Market Street",
    });
    baseStops.set("gtfs-y", {
      stop_lat: "22.3010",
      stop_lon: "114.1700",
      stop_name: "Market Street",
    });
    rows = [
      {
        trip_id: "101-1-287-0600",
        arrival_time: "06:00:00",
        departure_time: "06:00:00",
        stop_sequence: "1",
        stop_id: "gtfs-a",
        pickup_type: "0",
        drop_off_type: "0",
      },
      {
        trip_id: "101-1-287-0600",
        arrival_time: "",
        departure_time: "",
        stop_sequence: "2",
        stop_id: "gtfs-x",
        pickup_type: "1",
        drop_off_type: "0",
      },
      {
        trip_id: "101-1-287-0600",
        arrival_time: "",
        departure_time: "",
        stop_sequence: "3",
        stop_id: "gtfs-y",
        pickup_type: "1",
        drop_off_type: "0",
      },
      {
        trip_id: "101-1-287-0600",
        arrival_time: "06:30:00",
        departure_time: "06:30:00",
        stop_sequence: "4",
        stop_id: "gtfs-c",
        pickup_type: "0",
        drop_off_type: "0",
      },
    ];
  }
  const routes = [
    {
      route_id: "101",
      agency_id: "KMB",
      route_short_name: "R",
      route_long_name: "R - ALPHA TO BETA",
    },
  ];
  const trips = [{ route_id: "101", service_id: "287", trip_id: "101-1-287-0600" }];
  if (extraRoute || extraOptionalRoute) {
    routes.push({
      route_id: "102",
      agency_id: "LWB",
      route_short_name: "R",
      route_long_name: "R - ALPHA TO BETA",
    });
    trips.push({ route_id: "102", service_id: "288", trip_id: "102-1-288-0600" });
    const extraRows = rows.map((row) => ({ ...row, trip_id: "102-1-288-0600" }));
    if (extraOptionalRoute) {
      extraRows.push({
        trip_id: "102-1-288-0600",
        arrival_time: "06:30:00",
        departure_time: "06:30:00",
        stop_sequence: String(extraRows.length + 1),
        stop_id: "gtfs-extra",
        pickup_type: "1",
        drop_off_type: "0",
      });
    }
    rows.push(...extraRows);
  }
  return discoverKmbGtfsMappings({
    catalogue: [routeRow],
    routes,
    trips,
    stopTimes: rows,
    kmbStops,
    gtfsStops: baseStops,
    kmbCallsByKey: new Map([[key, calls]]),
  });
}

test("published schedule profiles are attached only to verified KMB catalogue keys", () => {
  const keys = Object.keys(runtimeKmbGtfsSchedulePatterns(source)).sort();
  const attached = routeIndex.routes
    .filter((row) => row.o === "KMB" && row.gtfs)
    .map((row) => `KMB:${row.code}:${row.dir}:${row.st ?? 1}`)
    .sort();
  assert.equal(source.version, 2);
  assert.ok(keys.length > 3, "the GTFS build should extend beyond the original 84M profiles");
  assert.deepEqual(attached, keys);
  assert.equal(attached.length, source.coverage.uniqueSequence + source.coverage.dominantCandidate);
  assert.equal(
    source.coverage.cataloguePatterns,
    routeIndex.routes.filter((row) => row.o === "KMB").length,
  );
  assert.ok(
    Object.values(source.patterns).every(
      (pattern: any) =>
        pattern.source === "td-pt-headway-gtfs" &&
        pattern.calls?.length &&
        pattern.origin.stopId === pattern.calls[0].stopId,
    ),
  );
  assert.ok(
    source.verifiedMappings.every(
      (row: any) =>
        row.crosswalkEvidence.kmbStopCount === row.crosswalkEvidence.matchedBoardingCalls &&
        row.crosswalkEvidence.maxDistanceM <= 220,
    ),
  );
  assert.ok(
    Object.values(source.patterns)
      .flatMap((pattern: any) => pattern.services)
      .some((service: any) => service.scheduledTrips?.length),
    "fixed-time GTFS trips should be represented",
  );
  const profilesWithStopTimes = Object.values(source.patterns).filter((pattern: any) =>
    pattern.services.some((service: any) => service.stopTimeWindows?.length),
  );
  const stopTimeWindows = Object.values(source.patterns)
    .flatMap((pattern: any) => pattern.services)
    .flatMap((service: any) => service.stopTimeWindows ?? []);
  assert.equal(source.coverage.patternsWithTimedIntermediateCalls, profilesWithStopTimes.length);
  assert.equal(source.coverage.timedIntermediateServiceWindows, stopTimeWindows.length);
  assert.ok(stopTimeWindows.every((window: any) => window.complete === true));
});

test("a refresh retains legacy dominant-candidate evidence and keeps it runtime-eligible", () => {
  const current = {
    patterns: {} as Record<string, unknown>,
    verifiedMappings: [] as Array<Record<string, unknown>>,
    coverage: { mapped: 0, mappedSchedules: 0, dominantCandidate: 0 },
  };
  const previous = {
    patterns: {
      "KMB:old:O:1": { source: "reviewed-legacy" },
      "KMB:gone:O:1": { source: "not-in-catalogue" },
    },
    verifiedMappings: [
      {
        key: "KMB:old:O:1",
        crosswalkEvidence: { resolutionBasis: "dominant-candidate" },
      },
      {
        key: "KMB:gone:O:1",
        crosswalkEvidence: { resolutionBasis: "dominant-candidate" },
      },
    ],
    coverage: { mapped: 2, mappedSchedules: 2, dominantCandidate: 2 },
  };
  preserveLegacyDominantKmbSchedules(current, previous, new Set(["KMB:old:O:1"]));
  assert.deepEqual(current.patterns, { "KMB:old:O:1": { source: "reviewed-legacy" } });
  assert.deepEqual(current.coverage, {
    mapped: 1,
    mappedSchedules: 1,
    dominantCandidate: 1,
  });
  // The strict unique-sequence filter still omits the preserved record, while the KMB
  // runtime filter admits it (its dominant basis stays recorded in the artifact).
  assert.deepEqual(uniqueGtfsSchedulePatterns(current), {});
  assert.deepEqual(Object.keys(runtimeKmbGtfsSchedulePatterns(current)), ["KMB:old:O:1"]);
});

test("legacy dominant-candidate schedule profiles are included in runtime attachment", () => {
  const expected = ["KMB:5C:I:2", "KMB:11:I:2", "KMB:272A:O:1", "KMB:272A:O:4", "KMB:285A:I:2"];
  const usable: Record<string, unknown> = runtimeKmbGtfsSchedulePatterns(source);
  assert.equal(source.coverage.dominantCandidate, expected.length);
  assert.equal(
    Object.keys(usable).length,
    source.coverage.uniqueSequence + source.coverage.dominantCandidate,
  );
  for (const k of expected) {
    assert.ok(source.patterns[k], `fixture should retain the legacy record for ${k}`);
    assert.equal(usable[k], source.patterns[k], `dominant profile must attach for ${k}`);
  }
});

test("CSV parsing preserves quoted commas and escaped quotes", () => {
  assert.deepEqual(parseCsv('route_id,route_long_name\r\n1349,"84M, CHEVALIER ""GARDEN"""\r\n'), [
    { route_id: "1349", route_long_name: '84M, CHEVALIER "GARDEN"' },
  ]);
});

test("stop_times extraction reads only requested trip rows from the large table", () => {
  const text =
    "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n" +
    "wanted,06:00:00,06:00:00,1,1,0,0\n" +
    "other,06:01:00,06:01:00,2,1,0,0\n" +
    "wanted,06:41:00,06:41:00,3,2,0,1\n";
  assert.deepEqual(
    parseTripStopTimes(text, new Set(["wanted"])).map((row: any) => [
      row.trip_id,
      row.stop_sequence,
    ]),
    [
      ["wanted", "1"],
      ["wanted", "2"],
    ],
  );
});

test("sequence crosswalk accepts one unique ordered geometry match and records skipped non-boarding calls", () => {
  const kmb = catalogueCalls;
  const gtfs = [
    { stop_sequence: "1", stop_id: "gtfs-a", pickup_type: "0" },
    { stop_sequence: "2", stop_id: "gtfs-b", pickup_type: "0" },
    { stop_sequence: "3", stop_id: "gtfs-extra", pickup_type: "1" },
    { stop_sequence: "4", stop_id: "gtfs-c", pickup_type: "0" },
  ];
  const alignment = matchKmbGtfsCalls(kmb, gtfs, kmbStops, gtfsStops);
  assert.equal(alignment?.skippedGtfsCalls, 1);
  assert.deepEqual(alignment?.gtfsCallIndices, [0, 1, 3]);
  const discovered = simpleDiscovery();
  assert.deepEqual(discovered.mappings[0].gtfsCallIndices, [0, 1, 2]);
  assert.equal(discovered.mappings.length, 1);
  assert.equal(discovered.mappings[0].key, key);
  assert.equal(discovered.mappings[0].routeId, "101");
  assert.equal(discovered.mappings[0].directionId, "1");
  assert.equal(discovered.mappings[0].crosswalkEvidence.matchedBoardingCalls, 3);
});

test("a GTFS-only call with boarding enabled cannot be skipped", () => {
  const calls = [
    { stop_sequence: "1", stop_id: "gtfs-a", pickup_type: "0" },
    { stop_sequence: "2", stop_id: "gtfs-extra", pickup_type: "0" },
    { stop_sequence: "3", stop_id: "gtfs-b", pickup_type: "0" },
    { stop_sequence: "4", stop_id: "gtfs-c", pickup_type: "0" },
  ];
  const stops = new Map([
    ...gtfsStops,
    ["gtfs-extra", { stop_lat: "22.3005", stop_lon: "114.1700", stop_name: "Extra Boarding Stop" }],
  ]);
  assert.equal(matchKmbGtfsCalls(catalogueCalls, calls, kmbStops, stops), null);
});

test("full-route geometry can bridge local labels, but the aggregate match must remain tight", () => {
  const nearby = new Map(gtfsStops);
  nearby.set("gtfs-b", {
    stop_lat: "22.3015",
    stop_lon: "114.1700",
    stop_name: "Different local label",
  });
  const gtfsCalls = [
    { stop_sequence: "1", stop_id: "gtfs-a", pickup_type: "0" },
    { stop_sequence: "2", stop_id: "gtfs-b", pickup_type: "0" },
    { stop_sequence: "3", stop_id: "gtfs-c", pickup_type: "0" },
  ];
  const alignment = matchKmbGtfsCalls(catalogueCalls, gtfsCalls, kmbStops, nearby);
  assert.ok(alignment);
  assert.ok(alignment.maxDistanceM > 25 && alignment.maxDistanceM < 80);
  assert.equal(alignment.nameMatchedCalls, 2);

  const consistentlyDistant = new Map(
    [...gtfsStops].map(
      ([id, stop]) =>
        [
          id,
          {
            ...stop,
            stop_lat: String(Number(stop.stop_lat) + 0.0015),
            stop_name: `Unrelated ${id}`,
          },
        ] as const,
    ),
  );
  assert.equal(matchKmbGtfsCalls(catalogueCalls, gtfsCalls, kmbStops, consistentlyDistant), null);
});

test("a route-number match alone is insufficient; two matching GTFS routes stay ambiguous", () => {
  const twoRoutes = simpleDiscovery({ extraRoute: true });
  assert.equal(twoRoutes.mappings.length, 0);
  assert.equal(twoRoutes.coverage.ambiguous, 1);
  assert.deepEqual(twoRoutes.coverage.examples.ambiguous, [key]);

  const far = simpleDiscovery({ farAway: true });
  assert.equal(far.mappings.length, 0);
  assert.equal(far.coverage.noSequenceMatch, 1);
});

test("a better-scoring candidate cannot resolve a competing ordered-call crosswalk", () => {
  const discovered = simpleDiscovery({ extraOptionalRoute: true });
  assert.equal(discovered.mappings.length, 0);
  assert.equal(discovered.coverage.mapped, 0);
  assert.equal(discovered.coverage.ambiguous, 1);
});

test("multiple valid stop alignments remain ambiguous even when one is geometrically nearer", () => {
  const discovered = simpleDiscovery({ ambiguousAlignment: true });
  assert.equal(discovered.mappings.length, 0);
  assert.equal(discovered.coverage.ambiguous, 1);
  const gtfsCalls = [
    { stop_sequence: "1", stop_id: "gtfs-a", pickup_type: "0" },
    { stop_sequence: "2", stop_id: "gtfs-x", pickup_type: "1" },
    { stop_sequence: "3", stop_id: "gtfs-y", pickup_type: "1" },
    { stop_sequence: "4", stop_id: "gtfs-c", pickup_type: "0" },
  ];
  const alignment = matchKmbGtfsCalls(
    catalogueCalls,
    gtfsCalls,
    kmbStops,
    new Map([
      ...gtfsStops,
      ["gtfs-x", { stop_lat: "22.3010", stop_lon: "114.1700", stop_name: "Market Street" }],
      ["gtfs-y", { stop_lat: "22.3010", stop_lon: "114.1700", stop_name: "Market Street" }],
    ]),
  );
  assert.equal(alignment?.ambiguousAlignment, true);
});

test("builder retains frequency windows and exact fixed trips using official service IDs", () => {
  const route = {
    route_id: "101",
    agency_id: "KMB",
    route_short_name: "R",
    route_long_name: "R - ALPHA TO BETA",
  };
  const trips = [
    { route_id: "101", service_id: "287", trip_id: "101-1-287-0600" },
    { route_id: "101", service_id: "288", trip_id: "101-1-288-0900" },
  ];
  const stopTimes = [
    ...tripTimes("101-1-287-0600", "06:00:00", "06:40:00", { timedIntermediate: true }),
    ...tripTimes("101-1-288-0900", "09:00:00", "09:45:00", { timedIntermediate: true }),
  ];
  const gtfsCalls = stopTimes.slice(0, 3).map((row) => ({
    stop_id: row.stop_id,
    pickup_type: row.pickup_type,
    drop_off_type: row.drop_off_type,
  }));
  const mappings = [
    {
      key,
      routeId: "101",
      directionId: "1",
      agencyId: "KMB",
      routeLongName: route.route_long_name,
      tripIds: trips.map((row) => row.trip_id),
      sampleTripId: trips[0]!.trip_id,
      gtfsCallCount: 3,
      gtfsCallIndices: [0, 1, 2],
      gtfsCalls,
      kmbCalls: catalogueCalls,
      crosswalkEvidence: { kmbStopCount: 3, matchedBoardingCalls: 3, skippedGtfsCalls: 0 },
    },
  ];
  const built: any = buildKmbGtfsSchedules({
    routes: [route],
    trips,
    frequencies: [
      {
        trip_id: "101-1-287-0600",
        start_time: "06:00:00",
        end_time: "06:30:00",
        headway_secs: "1200",
      },
    ],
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
        start_date: "20200101",
        end_date: "20991231",
      },
      {
        service_id: "288",
        monday: "0",
        tuesday: "0",
        wednesday: "0",
        thursday: "0",
        friday: "0",
        saturday: "1",
        sunday: "0",
        start_date: "20200101",
        end_date: "20991231",
      },
    ],
    calendarDates: [],
    stopTimes,
    mappings,
    coverage: { cataloguePatterns: 1, mapped: 1, ambiguous: 0 },
    revisionDate: "2026-11-01",
  });
  const profile = built.patterns[key];
  assert.equal(profile.routeId, "101");
  assert.equal(profile.terminalSequence, 3);
  assert.equal(
    profile.services.find((service: any) => service.serviceId === "287").windows[0]
      .journeyDurationSeconds,
    2400,
  );
  assert.deepEqual(
    profile.services.find((service: any) => service.serviceId === "287").stopTimeWindows,
    [
      {
        sequence: 2,
        complete: true,
        windows: [{ startSeconds: 22_800, endSeconds: 24_600 }],
      },
    ],
  );
  assert.deepEqual(
    profile.services.find((service: any) => service.serviceId === "288").scheduledTrips,
    [{ departureSeconds: 32_400, terminalSeconds: 35_100 }],
  );
  assert.equal(
    profile.services.find((service: any) => service.serviceId === "288").maxJourneyDurationSeconds,
    2700,
  );
  assert.deepEqual(
    profile.services.find((service: any) => service.serviceId === "288").stopTimeWindows,
    [
      {
        sequence: 2,
        complete: true,
        scheduledTimes: [{ arrivalSeconds: 33_750, departureSeconds: 33_750 }],
      },
    ],
  );
  assert.equal(built.coverage.patternsWithTimedIntermediateCalls, 1);
  assert.equal(built.coverage.timedIntermediateServiceWindows, 2);
  assert.equal(built.verifiedMappings[0].agencyId, "KMB");
});

test("verified final-call alignment preserves a terminal when an optional GTFS call was skipped", () => {
  const route = { route_id: "101", agency_id: "KMB", route_short_name: "R", route_long_name: "R" };
  const trip = { route_id: "101", service_id: "287", trip_id: "101-1-287-0600" };
  const stopTimes = tripTimes(trip.trip_id, "06:00:00", "06:30:00", {
    extra: true,
    timedIntermediate: true,
  });
  const gtfsCalls = stopTimes.map((row) => ({
    stop_id: row.stop_id,
    pickup_type: row.pickup_type,
    drop_off_type: row.drop_off_type,
  }));
  const built: any = buildKmbGtfsSchedules({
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
        start_date: "20200101",
        end_date: "20991231",
      },
    ],
    calendarDates: [],
    stopTimes,
    mappings: [
      {
        key,
        routeId: "101",
        directionId: "1",
        agencyId: "KMB",
        routeLongName: "R",
        tripIds: [trip.trip_id],
        sampleTripId: trip.trip_id,
        gtfsCallCount: 4,
        gtfsCallIndices: [0, 1, 3],
        gtfsCalls,
        kmbCalls: catalogueCalls,
        crosswalkEvidence: { skippedGtfsCalls: 1 },
      },
    ],
    coverage: {},
    revisionDate: "2026-11-18",
  });
  const profile = built.patterns[key];
  assert.equal(profile.terminalSequence, 3);
  assert.deepEqual(profile.services[0].stopTimeWindows, [
    {
      sequence: 2,
      complete: true,
      scheduledTimes: [{ arrivalSeconds: 22_500, departureSeconds: 22_500 }],
    },
  ]);
});

test("builder leaves approximate timepoint=0 calls on the conservative envelope", () => {
  const route = { route_id: "101", agency_id: "KMB", route_short_name: "R", route_long_name: "R" };
  const trip = { route_id: "101", service_id: "287", trip_id: "101-1-287-0600" };
  const stopTimes = tripTimes(trip.trip_id, "06:00:00", "06:40:00", {
    timedIntermediate: true,
  }).map((row) => (row.stop_sequence === "2" ? { ...row, timepoint: "0" } : row));
  const built: any = buildKmbGtfsSchedules({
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
        start_date: "20200101",
        end_date: "20991231",
      },
    ],
    calendarDates: [],
    stopTimes,
    mappings: [
      {
        key,
        routeId: "101",
        directionId: "1",
        agencyId: "KMB",
        routeLongName: "R",
        tripIds: [trip.trip_id],
        sampleTripId: trip.trip_id,
        gtfsCallCount: 3,
        gtfsCallIndices: [0, 1, 2],
        gtfsCalls: stopTimes.map((row) => ({
          stop_id: row.stop_id,
          pickup_type: row.pickup_type,
          drop_off_type: row.drop_off_type,
        })),
        kmbCalls: catalogueCalls,
        crosswalkEvidence: { skippedGtfsCalls: 0 },
      },
    ],
    coverage: {},
    revisionDate: "2026-11-18",
  });
  assert.equal(built.patterns[key].services[0].stopTimeWindows, undefined);
  assert.equal(built.coverage.patternsWithTimedIntermediateCalls, 0);
  assert.equal(built.coverage.timedIntermediateServiceWindows, 0);
});

test("builder rejects trip IDs when route or service tokens disagree with official GTFS columns", () => {
  const route = { route_id: "101", agency_id: "KMB", route_short_name: "R", route_long_name: "R" };
  const trip = { route_id: "101", service_id: "287", trip_id: "999-1-287-0600" };
  assert.throws(
    () =>
      buildKmbGtfsSchedules({
        routes: [route],
        trips: [trip],
        frequencies: [],
        calendar: [],
        calendarDates: [],
        stopTimes: [],
        mappings: [
          {
            key,
            routeId: "101",
            directionId: "1",
            agencyId: "KMB",
            routeLongName: "R",
            tripIds: [trip.trip_id],
            sampleTripId: trip.trip_id,
            gtfsCallCount: 0,
            gtfsCalls: [],
            kmbCalls: catalogueCalls,
            crosswalkEvidence: { skippedGtfsCalls: 0 },
          },
        ],
        coverage: {},
        revisionDate: "2026-11-01",
      }),
    /Unsupported TD trip_id format/,
  );
});
