import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  expandRouteRow,
  evaluateGtfsSchedule,
  evaluateGtfsScheduleEvidence,
  jointBoardingKey,
  resolveDeparture,
  type Arrival,
  type GtfsPatternSchedule,
  type RawRouteRow,
  type RouteEntry,
} from "../src/index.js";

const raw = JSON.parse(
  readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
) as { routes: RawRouteRow[] };
const catalogue = raw.routes.map(expandRouteRow);
const type1 = catalogue.find(
  (row) => row.operator === "KMB" && row.code === "84M" && row.serviceType === 1,
)!;
const type2 = catalogue.find(
  (row) => row.operator === "KMB" && row.code === "84M" && row.serviceType === 2,
)!;
const type3 = catalogue.find(
  (row) => row.operator === "KMB" && row.code === "84M" && row.serviceType === 3,
)!;
const ctb10Outbound = catalogue.find(
  (row) =>
    row.operator === "CTB" &&
    row.code === "10" &&
    row.direction === "O" &&
    row.variant === undefined,
)!;
const a31Type1 = catalogue.find(
  (row) =>
    row.operator === "KMB" && row.code === "A31" && row.direction === "O" && row.serviceType === 1,
)!;
const a31Type3 = catalogue.find(
  (row) =>
    row.operator === "KMB" && row.code === "A31" && row.direction === "O" && row.serviceType === 3,
)!;
const names = (en: string) => ({ en, tc: en, sc: null });

function bus(serviceType: number, etaIso: string, seq = 1): Arrival {
  return {
    service: { kind: "kmb", operator: "KMB", route: "84M", direction: "O", serviceType },
    stop: { operator: "KMB", stopId: "36D7B643B6B5680A" },
    etaSeq: 1,
    etaIso,
    destination: names(serviceType === 2 ? "LOK FU, KWONG YUEN & CHEVALIER GARDEN" : "LOK FU"),
    remark: null,
    state: "live",
    seq,
    dataTimestamp: null,
  };
}

function simpleSchedule(
  operator: "KMB" | "LWB" | "CTB",
  routeId: string,
  stops: string[],
  startSeconds: number,
): GtfsPatternSchedule {
  return {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-01",
    routeId,
    directionId: "1",
    origin: { operator, stopId: stops[0]!, sequence: 1 },
    calls: stops.map((stopId, index) => ({ sequence: index + 1, stopId })),
    terminalSequence: stops.length,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: routeId,
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds,
            endSeconds: startSeconds + 3_600,
            headwaySeconds: 900,
            journeyDurationSeconds: 1_800,
          },
        ],
        maxJourneyDurationSeconds: 1_800,
      },
    ],
  };
}

test("84M GTFS profiles are carried through the compact route catalogue with the verified crosswalk", () => {
  assert.equal(type1.gtfsSchedule?.routeId, "1349");
  assert.equal(type1.gtfsSchedule?.directionId, "1");
  assert.equal(type2.gtfsSchedule?.routeId, "1000634");
  assert.equal(type2.gtfsSchedule?.directionId, "1");
  assert.equal(type3.gtfsSchedule?.routeId, "1349");
  assert.equal(type3.gtfsSchedule?.directionId, "2");
  assert.equal(type1.gtfsSchedule?.origin.stopId, "36D7B643B6B5680A");
  assert.equal(type3.gtfsSchedule?.origin.stopId, "8569ED53DDB3A570");
});

test("a verified Citybus schedule profile is available with the journey-relative tolerance", () => {
  const profiles = ctb10Outbound.gtfsSchedules?.length
    ? ctb10Outbound.gtfsSchedules
    : ctb10Outbound.gtfsSchedule
      ? [ctb10Outbound.gtfsSchedule]
      : [];
  assert.ok(profiles.length > 0);
  assert.ok(profiles.every((profile) => profile.journeyToleranceFraction === 0.25));
});

test("one supported Citybus timetable fit resolves a shared live ETA pattern", () => {
  const schedule = (routeId: string, startSeconds: number): GtfsPatternSchedule => ({
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-10",
    routeId,
    directionId: "1",
    origin: { operator: "CTB", stopId: "ctb-origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "ctb-origin" },
      { sequence: 2, stopId: routeId === "A" ? "ctb-middle-a" : "ctb-middle-b" },
      { sequence: 3, stopId: "ctb-terminal" },
    ],
    terminalSequence: 3,
    journeyToleranceFraction: 0.25,
    services: [
      {
        serviceId: routeId,
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds,
            endSeconds: startSeconds + 3600,
            headwaySeconds: 900,
            journeyDurationSeconds: 1800,
          },
        ],
        maxJourneyDurationSeconds: 1800,
      },
    ],
  });
  const ctbEntry = (routeId: string, startSeconds: number) => ({
    operator: "CTB" as const,
    code: "TEST",
    direction: "O" as const,
    origin: names("Origin"),
    destination: names("Terminal"),
    variant: routeId === "A" ? undefined : 1,
    stops: ["ctb-origin", routeId === "A" ? "ctb-middle-a" : "ctb-middle-b", "ctb-terminal"],
    gtfsSchedule: schedule(routeId, startSeconds),
  });
  const a = ctbEntry("A", 6 * 3600);
  const b = ctbEntry("B", 8 * 3600);
  const observation: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "TEST", direction: "O" },
    stop: { operator: "CTB", stopId: "ctb-origin" },
    etaSeq: 1,
    etaIso: "2026-11-02T06:30:00+08:00",
    destination: names("Terminal"),
    remark: null,
    state: "live",
    seq: 1,
    dataTimestamp: null,
  };
  const result = resolveDeparture(observation, [a, b]);
  assert.equal(result.status, "resolved");
  assert.equal(result.resolutionSource, "td-gtfs");
  assert.equal(result.entry, a);
  assert.deepEqual(result.candidates, [a, b]);
  assert.equal(result.gtfsEvidence?.status, "mixed");
  assert.equal(result.gtfsEvidence?.recommended, a);
  assert.equal(result.gtfsEvidence?.supported[0], a);
  assert.equal(result.gtfsEvidence?.outsideWindow[0], b);
});

test("a weekday peak candidate is supported at its origin while the circular pattern is outside its window", () => {
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, "2026-11-02T08:00:00+08:00")),
    "supported",
  );
  assert.equal(
    evaluateGtfsSchedule(type2.gtfsSchedule, bus(2, "2026-11-02T08:00:00+08:00")),
    "outside-window",
  );
});

test("origin windows include three minutes before the start and exclude the padded end", () => {
  const fit = (time: string) =>
    evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, `2026-11-02T${time}+08:00`));
  // The morning frequency rows are contiguous from 06:00 through 09:35.
  assert.equal(fit("05:56:59"), "outside-window");
  assert.equal(fit("05:57:00"), "supported");
  assert.equal(fit("06:00:00"), "supported");
  assert.equal(fit("09:37:59"), "supported");
  assert.equal(fit("09:38:00"), "outside-window");
  // The final evening row ends at 18:30; the +180-second edge is exclusive.
  assert.equal(fit("18:32:59"), "supported");
  assert.equal(fit("18:33:00"), "outside-window");
});

test("Citybus terminal windows use a 25 percent journey-duration tolerance and require duration evidence", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-18",
    routeId: "terminal",
    directionId: "1",
    origin: { operator: "CTB", stopId: "ctb-origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "ctb-origin" },
      { sequence: 2, stopId: "ctb-terminal" },
    ],
    terminalSequence: 2,
    journeyToleranceFraction: 0.25,
    services: [
      {
        serviceId: "weekday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds: 21_600,
            endSeconds: 23_400,
            headwaySeconds: 900,
            journeyDurationSeconds: 1_200,
          },
        ],
        maxJourneyDurationSeconds: 1_200,
      },
    ],
  };
  const at = (etaIso: string) =>
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "CTB", stopId: "ctb-terminal" },
      seq: 2,
      etaIso,
    });
  assert.equal(at("2026-11-02T06:14:59+08:00"), "outside-window");
  assert.equal(at("2026-11-02T06:15:00+08:00"), "supported");
  assert.equal(at("2026-11-02T06:54:59+08:00"), "supported");
  assert.equal(at("2026-11-02T06:55:00+08:00"), "outside-window");

  const noDuration: GtfsPatternSchedule = {
    ...schedule,
    services: [
      {
        serviceId: "weekday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [{ startSeconds: 21_600, endSeconds: 23_400, headwaySeconds: 900 }],
      },
    ],
  };
  assert.equal(
    evaluateGtfsSchedule(noDuration, {
      stop: { operator: "CTB", stopId: "ctb-terminal" },
      seq: 2,
      etaIso: "2026-11-02T06:30:00+08:00",
    }),
    "not-applicable",
  );
});

test("ETAs are interpreted in Hong Kong local time and only the exact mapped origin call is eligible", () => {
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, "2026-11-02T00:00:00Z")),
    "supported",
  );
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, {
      ...bus(1, "2026-11-02T08:00:00+08:00"),
      stop: { operator: "KMB", stopId: "different-stop" },
    }),
    "not-applicable",
  );
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, {
      ...bus(1, "2026-11-02T08:00:00"),
    }),
    "not-applicable",
  );
});

test("calendar-date additions override the weekly range; removals override a running weekday", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-01-01",
    routeId: "fixture",
    directionId: "1",
    origin: { operator: "KMB", stopId: "36D7B643B6B5680A", sequence: 1 },
    services: [
      {
        serviceId: "fixture",
        days: [1],
        startDate: "20260101",
        endDate: "20260131",
        exceptions: [
          { date: "20260201", exceptionType: 1 },
          { date: "20260112", exceptionType: 2 },
        ],
        windows: [{ startSeconds: 21_600, endSeconds: 28_800, headwaySeconds: 1_800 }],
      },
    ],
  };
  assert.equal(evaluateGtfsSchedule(schedule, bus(1, "2026-02-01T06:30:00+08:00")), "supported");
  assert.equal(
    evaluateGtfsSchedule(schedule, bus(1, "2026-01-12T06:30:00+08:00")),
    "outside-window",
  );
  assert.equal(
    evaluateGtfsSchedule(schedule, bus(1, "2026-02-02T06:30:00+08:00")),
    "not-applicable",
  );
});

test("fixed-time trips support exact origin and terminal ETAs plus conservative intermediate envelopes", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-01",
    routeId: "fixed",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "middle" },
      { sequence: 3, stopId: "terminal" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "fixed-weekday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [],
        scheduledTrips: [
          { departureSeconds: 21_600, terminalSeconds: 23_400 },
          { departureSeconds: 82_800, terminalSeconds: 87_300 },
        ],
        maxJourneyDurationSeconds: 4_500,
      },
    ],
  };
  const fit = (seq: number, stopId: string, time: string) =>
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId },
      seq,
      etaIso: `2026-11-02T${time}+08:00`,
    });
  assert.equal(fit(1, "origin", "06:02:59"), "supported");
  assert.equal(fit(1, "origin", "06:03:01"), "outside-window");
  assert.equal(fit(3, "terminal", "06:30:00"), "supported");
  assert.equal(fit(3, "terminal", "06:33:01"), "outside-window");
  assert.equal(fit(2, "middle", "06:15:00"), "supported");
  assert.equal(fit(2, "middle", "07:00:00"), "outside-window");
  assert.equal(fit(1, "middle", "06:15:00"), "not-applicable");
});

test("complete raw intermediate stop_times narrow a frequency window to the mapped stop", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-18",
    routeId: "timed-middle",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "middle" },
      { sequence: 3, stopId: "terminal" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "weekday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds: 21_600,
            endSeconds: 25_200,
            headwaySeconds: 900,
            journeyDurationSeconds: 3_600,
          },
        ],
        maxJourneyDurationSeconds: 3_600,
        stopTimeWindows: [
          { sequence: 2, complete: true, windows: [{ startSeconds: 22_200, endSeconds: 24_000 }] },
        ],
      },
    ],
  };
  const fit = (time: string) =>
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: "middle" },
      seq: 2,
      etaIso: `2026-11-02T${time}+08:00`,
    });
  assert.equal(fit("06:20:00"), "supported");
  assert.equal(fit("06:42:59"), "supported");
  // The whole-trip envelope would still be active at 07:00, but complete stop_times exclude it.
  assert.equal(fit("07:00:00"), "outside-window");
  assert.deepEqual(
    evaluateGtfsScheduleEvidence(schedule, {
      stop: { operator: "KMB", stopId: "middle" },
      seq: 2,
      etaIso: "2026-11-02T06:20:00+08:00",
    }),
    { fit: "supported", basis: "stop-window" },
  );
});

test("incomplete intermediate stop_times keep the conservative whole-trip envelope", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-18",
    routeId: "partial-middle",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "middle" },
      { sequence: 3, stopId: "terminal" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "weekday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds: 21_600,
            endSeconds: 25_200,
            headwaySeconds: 900,
            journeyDurationSeconds: 3_600,
          },
        ],
        maxJourneyDurationSeconds: 3_600,
        stopTimeWindows: [
          { sequence: 2, complete: false, windows: [{ startSeconds: 22_200, endSeconds: 24_000 }] },
        ],
      },
    ],
  };
  const evaluation = evaluateGtfsScheduleEvidence(schedule, {
    stop: { operator: "KMB", stopId: "middle" },
    seq: 2,
    etaIso: "2026-11-02T07:00:00+08:00",
  });
  assert.deepEqual(evaluation, { fit: "supported", basis: "route-envelope" });
});

test("fixed-trip intermediate stop_times use the exact arrival/departure window", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-18",
    routeId: "fixed-middle",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "middle" },
      { sequence: 3, stopId: "terminal" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "weekday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [],
        scheduledTrips: [{ departureSeconds: 21_600, terminalSeconds: 25_200 }],
        maxJourneyDurationSeconds: 3_600,
        stopTimeWindows: [
          {
            sequence: 2,
            complete: true,
            scheduledTimes: [{ arrivalSeconds: 22_800, departureSeconds: 22_920 }],
          },
        ],
      },
    ],
  };
  const fit = (time: string) =>
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: "middle" },
      seq: 2,
      etaIso: `2026-11-02T${time}+08:00`,
    });
  assert.equal(fit("06:20:00"), "supported");
  assert.equal(fit("06:35:00"), "outside-window");
});

test("fixed trips may arrive after midnight on the previous GTFS service date", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-01",
    routeId: "overnight-fixed",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "terminal" },
    ],
    terminalSequence: 2,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "monday-fixed",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [],
        scheduledTrips: [{ departureSeconds: 84_600, terminalSeconds: 87_300 }],
        maxJourneyDurationSeconds: 2_700,
      },
    ],
  };
  assert.equal(
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: "terminal" },
      seq: 2,
      etaIso: "2026-11-03T00:15:00+08:00",
    }),
    "supported",
  );
  assert.equal(
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: "origin" },
      seq: 1,
      etaIso: "2026-11-03T00:01:00+08:00",
    }),
    "outside-window",
  );
});

test("exception-only calendars do not claim coverage on dates between their exceptions", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-01",
    routeId: "exception-only",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    services: [
      {
        serviceId: "special",
        days: [],
        startDate: "20260101",
        endDate: "20260131",
        exceptions: [
          { date: "20260101", exceptionType: 1 },
          { date: "20260131", exceptionType: 2 },
        ],
        windows: [],
        scheduledTrips: [{ departureSeconds: 21_600, terminalSeconds: 22_800 }],
        maxJourneyDurationSeconds: 1_200,
      },
    ],
  };
  const observation = (etaIso: string) => ({
    stop: { operator: "KMB", stopId: "origin" },
    seq: 1,
    etaIso,
  });
  assert.equal(
    evaluateGtfsSchedule(schedule, observation("2026-01-15T09:00:00+08:00")),
    "not-applicable",
  );
  assert.equal(
    evaluateGtfsSchedule(schedule, observation("2026-01-01T09:00:00+08:00")),
    "outside-window",
  );
});

test("Sunday and public-holiday exceptions use the GTFS service calendar, not weekday guesses", () => {
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, "2026-11-01T08:00:00+08:00")),
    "outside-window",
  );
  assert.equal(
    evaluateGtfsSchedule(type2.gtfsSchedule, bus(2, "2026-11-01T08:00:00+08:00")),
    "supported",
  );
  // 17 February 2026 is explicitly removed from weekday service_id 287 and added to the
  // Sunday/public-holiday service_id 448 in the checked official calendar.
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, "2026-02-17T06:00:00+08:00")),
    "outside-window",
  );
  assert.equal(
    evaluateGtfsSchedule(type2.gtfsSchedule, bus(2, "2026-02-17T06:00:00+08:00")),
    "supported",
  );
});

test("a unique GTFS fit resolves an exact KMB ETA copied across different service types", () => {
  for (const state of ["live", "scheduled"] as const) {
    const peak = { ...bus(1, "2026-11-02T19:45:00+08:00"), state };
    const circular = { ...bus(2, peak.etaIso!), state };
    const result = resolveDeparture(
      { ...peak, alternatives: [peak, circular], journeyAmbiguous: true },
      catalogue,
    );
    assert.equal(result.status, "resolved");
    assert.equal(result.resolutionSource, "td-gtfs");
    assert.equal(result.entry?.serviceType, 2);
    assert.deepEqual(
      result.candidates.map((row) => row.serviceType),
      [1, 2],
    );
    assert.equal(result.gtfsEvidence?.status, "mixed");
    assert.equal(result.gtfsEvidence?.basis, "origin-window");
    assert.equal(result.gtfsEvidence?.recommended?.serviceType, 2);
    assert.equal(result.gtfsEvidence?.supported[0]?.serviceType, 2);
    assert.equal(result.gtfsEvidence?.outsideWindow[0]?.serviceType, 1);
  }
});

test("an exact KMB duplicate may resolve among mapped profiles while retaining no-record candidates", () => {
  const mapped = (serviceType: number, startSeconds: number) => ({
    operator: "KMB" as const,
    code: "EMPTY",
    direction: "O" as const,
    serviceType,
    origin: names("Origin"),
    destination: names("Terminal"),
    stops: ["empty-origin", "empty-terminal"],
    gtfsSchedule: simpleSchedule(
      "KMB",
      `EMPTY-${serviceType}`,
      ["empty-origin", "empty-terminal"],
      startSeconds,
    ),
  });
  const type1 = mapped(1, 6 * 3600);
  const type2 = mapped(2, 8 * 3600);
  const profileless = {
    ...mapped(3, 10 * 3600),
    gtfsSchedule: undefined,
    kmbScheduleStatus: "empty" as const,
  };
  const withoutPositiveProfile = {
    ...mapped(4, 12 * 3600),
    gtfsSchedule: undefined,
    kmbScheduleStatus: "timed-data-present" as const,
  };
  const etaIso = "2026-11-02T06:30:00+08:00";
  const observation = (serviceType: number): Arrival => ({
    service: { kind: "kmb", operator: "KMB", route: "EMPTY", direction: "O", serviceType },
    stop: { operator: "KMB", stopId: "empty-origin" },
    seq: 1,
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "scheduled",
    dataTimestamp: null,
  });
  const first = observation(1);
  const result = resolveDeparture(
    {
      ...first,
      alternatives: [first, observation(2), observation(3), observation(4)],
      journeyAmbiguous: true,
    },
    [type1, type2, profileless, withoutPositiveProfile],
  );

  assert.equal(result.status, "resolved");
  assert.equal(result.resolutionSource, "td-gtfs");
  assert.equal(result.entry, type1);
  assert.deepEqual(result.candidates, [type1, type2, profileless, withoutPositiveProfile]);
  assert.deepEqual(result.gtfsEvidence?.supported, [type1]);
  assert.deepEqual(result.gtfsEvidence?.outsideWindow, [type2]);
  assert.deepEqual(result.gtfsEvidence?.unmapped, [profileless, withoutPositiveProfile]);
  assert.equal(result.gtfsEvidence?.candidateCount, 4);
  assert.equal(result.gtfsEvidence?.evaluatedCount, 2);
});

test("R8 exact origin copies resolve among its unique GTFS profiles while type 3 stays visible as unmapped", () => {
  const r8 = (serviceType: number) =>
    catalogue.find(
      (row) =>
        row.operator === "KMB" &&
        row.code === "R8" &&
        row.direction === "O" &&
        row.serviceType === serviceType,
    )!;
  const type1 = r8(1);
  const type2 = r8(2);
  const type3 = r8(3);
  assert.ok(type1.gtfsSchedule);
  assert.ok(type2.gtfsSchedule);
  assert.equal(type3.gtfsSchedule, undefined);
  const etaIso = "2026-12-01T15:00:00+08:00";
  const observation = (serviceType: number): Arrival => ({
    service: { kind: "kmb", operator: "KMB", route: "R8", direction: "O", serviceType },
    stop: { operator: "KMB", stopId: "E0A5FA73176D78A8" },
    seq: 1,
    etaSeq: 1,
    etaIso,
    destination: names("Lantau Link BBI (Circular)"),
    remark: null,
    state: "scheduled",
    dataTimestamp: null,
  });
  const first = observation(1);
  const result = resolveDeparture(
    {
      ...first,
      alternatives: [first, observation(2), observation(3)],
      journeyAmbiguous: true,
    },
    catalogue,
  );

  assert.equal(result.status, "resolved");
  assert.equal(result.entry, type2);
  assert.equal(result.resolutionSource, "td-gtfs");
  assert.deepEqual(result.candidates, [type1, type2, type3]);
  assert.deepEqual(result.gtfsEvidence?.supported, [type2]);
  assert.deepEqual(result.gtfsEvidence?.outsideWindow, [type1]);
  assert.deepEqual(result.gtfsEvidence?.unmapped, [type3]);
});

test("a mapped KMB profile that is not applicable at the event still blocks resolution", () => {
  const mapped = (serviceType: number, routeId: string, startSeconds: number) => ({
    operator: "KMB" as const,
    code: "NOTAPPLICABLE",
    direction: "O" as const,
    serviceType,
    origin: names("Origin"),
    destination: names("Terminal"),
    stops: ["na-origin", "na-terminal"],
    gtfsSchedule: simpleSchedule("KMB", routeId, ["na-origin", "na-terminal"], startSeconds),
  });
  const type1 = mapped(1, "NA-1", 6 * 3600);
  const type2 = mapped(2, "NA-2", 8 * 3600);
  type2.gtfsSchedule.calls![0] = { sequence: 1, stopId: "different-origin" };
  const etaIso = "2026-11-02T06:30:00+08:00";
  const observation = (serviceType: number): Arrival => ({
    service: { kind: "kmb", operator: "KMB", route: "NOTAPPLICABLE", direction: "O", serviceType },
    stop: { operator: "KMB", stopId: "na-origin" },
    seq: 1,
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  });
  const first = observation(1);
  const result = resolveDeparture({ ...first, alternatives: [first, observation(2)] }, [
    type1,
    type2,
  ]);

  assert.equal(result.status, "ambiguous");
  assert.equal(result.entry, null);
  assert.equal(result.gtfsEvidence?.recommended, null);
  assert.deepEqual(result.gtfsEvidence?.unmapped, []);
});

test("KMB GTFS does not resolve non-identical or mixed-state alternative observations", () => {
  const first = bus(1, "2026-11-02T19:45:00+08:00");
  const later = bus(2, "2026-11-02T19:45:01+08:00");
  const mismatch = resolveDeparture({ ...first, alternatives: [first, later] }, catalogue);
  assert.equal(mismatch.status, "ambiguous");
  assert.equal(mismatch.entry, null);
  assert.equal(mismatch.gtfsEvidence?.recommended, null);

  const scheduled = { ...bus(2, first.etaIso!), state: "scheduled" as const };
  const mixed = resolveDeparture({ ...first, alternatives: [first, scheduled] }, catalogue);
  assert.equal(mixed.status, "ambiguous");
  assert.equal(mixed.entry, null);
  assert.equal(mixed.gtfsEvidence?.recommended, null);
});

test("A31 fixed trips annotate timetable fit but do not resolve same-stop live candidates", () => {
  assert.ok(a31Type1.gtfsSchedule?.services.some((service) => service.windows.length));
  assert.ok(a31Type3.gtfsSchedule?.services.some((service) => service.scheduledTrips?.length));
  const a31Bus = (serviceType: number, etaIso: string, seq = 2): Arrival => {
    const schedule = serviceType === 1 ? a31Type1.gtfsSchedule! : a31Type3.gtfsSchedule!;
    const call = schedule.calls!.find((row) => row.sequence === seq)!;
    return {
      service: { kind: "kmb", operator: "LWB", route: "A31", direction: "O", serviceType },
      stop: { operator: "LWB", stopId: call.stopId },
      etaSeq: 1,
      etaIso,
      destination: names("AIRPORT"),
      remark: null,
      state: "live",
      seq,
      dataTimestamp: null,
    };
  };

  const origin1 = a31Bus(1, "2026-11-02T06:50:00+08:00", 1);
  const origin3 = a31Bus(3, origin1.etaIso!, 1);
  const unique = resolveDeparture(
    { ...origin1, alternatives: [origin1, origin3], journeyAmbiguous: true },
    catalogue,
  );
  assert.equal(unique.status, "ambiguous");
  assert.equal(unique.resolutionSource, undefined);
  assert.equal(unique.entry, null);
  assert.equal(unique.gtfsEvidence?.status, "mixed");
  assert.equal(unique.gtfsEvidence?.recommended, null);

  const intermediate1 = a31Bus(1, "2026-11-02T06:50:00+08:00", 2);
  const intermediate3 = a31Bus(3, intermediate1.etaIso!, 2);
  assert.equal(evaluateGtfsSchedule(a31Type1.gtfsSchedule, intermediate1), "supported");
  assert.equal(evaluateGtfsSchedule(a31Type3.gtfsSchedule, intermediate3), "supported");
  const ambiguous = resolveDeparture(
    {
      ...intermediate1,
      alternatives: [intermediate1, intermediate3],
      journeyAmbiguous: true,
    },
    catalogue,
  );
  assert.equal(ambiguous.status, "ambiguous");
  assert.equal(ambiguous.entry, null);
  assert.deepEqual(
    ambiguous.candidates.map((row) => row.serviceType),
    [1, 3],
  );
  assert.equal(ambiguous.gtfsEvidence?.status, "supported");
  assert.equal(ambiguous.gtfsEvidence?.recommended, null);
});

test("GTFS resolves a unique KMB evening fit but leaves all-outside candidates ambiguous", () => {
  const resolveAt = (time: string) => {
    const peak = bus(1, `2026-11-02T${time}+08:00`);
    const circular = bus(2, peak.etaIso!);
    return resolveDeparture(
      { ...peak, alternatives: [peak, circular], journeyAmbiguous: true },
      catalogue,
    );
  };

  const gap = resolveAt("18:45:00");
  assert.equal(gap.status, "ambiguous");
  assert.equal(gap.gtfsEvidence?.status, "outside-window");
  assert.equal(gap.gtfsEvidence?.recommended, null);

  const atCircularStart = resolveAt("18:57:00");
  assert.equal(atCircularStart.status, "resolved");
  assert.equal(atCircularStart.entry?.serviceType, 2);
  assert.equal(atCircularStart.resolutionSource, "td-gtfs");
  assert.equal(atCircularStart.gtfsEvidence?.status, "mixed");
  assert.equal(atCircularStart.gtfsEvidence?.recommended?.serviceType, 2);
});

test("a unique operator pattern bypasses GTFS even when its own window does not match", () => {
  const result = resolveDeparture(bus(1, "2026-11-02T19:45:00+08:00"), catalogue);
  assert.equal(result.status, "resolved");
  assert.equal(result.resolutionSource, "native");
  assert.equal(result.entry?.serviceType, 1);
  assert.equal(result.gtfsEvidence, undefined);
});

test("operator-native unique matches outrank GTFS for KMB, LWB and CTB patterns", () => {
  const makeEntry = (
    operator: "KMB" | "LWB" | "CTB",
    code: string,
    direction: "O" | "I",
    pattern: number,
    stops: string[],
    windowStart: number,
  ): RouteEntry => ({
    operator,
    code,
    direction,
    origin: names("Start"),
    destination: names("Terminal"),
    stops,
    ...(operator === "CTB"
      ? pattern === 1
        ? {}
        : { variant: pattern - 1 }
      : { serviceType: pattern }),
    gtfsSchedule: simpleSchedule(operator, `${operator}-${code}-${pattern}`, stops, windowStart),
  });
  const kmb = makeEntry("KMB", "101", "O", 1, ["K0", "K-P", "K2"], 8 * 3600);
  const kmbAlternate = makeEntry("KMB", "101", "O", 2, ["K0", "K-Q", "K2"], 6 * 3600);
  const lwb = makeEntry("LWB", "A31", "O", 1, ["L0", "L-P", "L2"], 8 * 3600);
  const lwbAlternate = makeEntry("LWB", "A31", "O", 3, ["L0", "L-Q", "L2"], 6 * 3600);
  const ctb = makeEntry("CTB", "101", "I", 1, ["C0", "C-P", "C2"], 8 * 3600);
  const ctbAlternate = makeEntry("CTB", "101", "I", 2, ["C0", "C-Q", "C-P", "C2"], 6 * 3600);
  const routes = [kmb, kmbAlternate, lwb, lwbAlternate, ctb, ctbAlternate];
  const etaIso = "2026-11-02T06:30:00+08:00";
  const observation = (
    operator: "KMB" | "LWB" | "CTB",
    code: string,
    direction: "O" | "I",
    pattern: number,
    stopId: string,
  ): Arrival => ({
    service:
      operator === "CTB"
        ? { kind: "ctb", operator, route: code, direction }
        : { kind: "kmb", operator, route: code, direction, serviceType: pattern },
    stop: { operator, stopId },
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    seq: 2,
    dataTimestamp: null,
  });
  const cases: Array<{ arrival: Arrival; expected: RouteEntry }> = [
    { arrival: observation("KMB", "101", "O", 1, "K-P"), expected: kmb },
    { arrival: observation("LWB", "A31", "O", 1, "L-P"), expected: lwb },
    { arrival: observation("CTB", "101", "I", 1, "C-P"), expected: ctb },
  ];
  assert.equal(
    jointBoardingKey({ operator: "KMB", kind: "kmb", route: "101", direction: "O" }),
    "101:O",
  );
  assert.equal(
    jointBoardingKey({ operator: "CTB", kind: "ctb", route: "101", direction: "I" }),
    "101:O",
  );
  for (const { arrival, expected } of cases) {
    const result = resolveDeparture(arrival, routes);
    assert.equal(result.status, "resolved");
    assert.equal(result.resolutionSource, "native");
    assert.equal(result.entry, expected);
    assert.equal(result.gtfsEvidence, undefined);
  }
});

test("a joint KMB/CTB timetable cannot resolve an ambiguous native cross-operator identity", () => {
  const kmb: RouteEntry = {
    operator: "KMB",
    code: "101",
    direction: "O",
    serviceType: 1,
    origin: names("Start"),
    destination: names("Terminal"),
    stops: ["K0", "K-P", "K2"],
    gtfsSchedule: simpleSchedule("KMB", "joint-kmb", ["K0", "K-P", "K2"], 8 * 3600),
  };
  const ctb: RouteEntry = {
    operator: "CTB",
    code: "101",
    direction: "I",
    origin: names("Start"),
    destination: names("Terminal"),
    stops: ["C0", "C-P", "C2"],
    gtfsSchedule: simpleSchedule("CTB", "joint-ctb", ["C0", "C-P", "C2"], 6 * 3600),
  };
  const etaIso = "2026-11-02T06:30:00+08:00";
  const kmbArrival: Arrival = {
    service: { kind: "kmb", operator: "KMB", route: "101", direction: "O", serviceType: 1 },
    stop: { operator: "KMB", stopId: "K-P" },
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    seq: 2,
    dataTimestamp: null,
  };
  const ctbArrival: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "101", direction: "I" },
    stop: { operator: "CTB", stopId: "C-P" },
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    seq: 2,
    dataTimestamp: null,
  };
  const resolution = resolveDeparture(
    {
      ...kmbArrival,
      alternatives: [kmbArrival, ctbArrival],
      journeyAmbiguous: true,
    },
    [kmb, ctb],
  );
  assert.equal(resolution.status, "ambiguous");
  assert.equal(resolution.resolutionSource, undefined);
  assert.equal(resolution.entry, null);
  assert.deepEqual(resolution.candidates, [kmb, ctb]);
  assert.equal(resolution.gtfsEvidence?.status, "mixed");
  assert.equal(resolution.gtfsEvidence?.recommended, null);
});

test("GTFS never compares ambiguities from different lines as if they were pattern alternatives", () => {
  const kmb: RouteEntry = {
    operator: "KMB",
    code: "101",
    direction: "O",
    serviceType: 1,
    origin: names("Start"),
    destination: names("Terminal"),
    stops: ["K0", "K-P", "K2"],
    gtfsSchedule: simpleSchedule("KMB", "separate-kmb", ["K0", "K-P", "K2"], 8 * 3600),
  };
  const ctb: RouteEntry = {
    operator: "CTB",
    code: "100",
    direction: "I",
    origin: names("Start"),
    destination: names("Terminal"),
    stops: ["C0", "C-P", "C2"],
    gtfsSchedule: simpleSchedule("CTB", "separate-ctb", ["C0", "C-P", "C2"], 6 * 3600),
  };
  const etaIso = "2026-11-02T06:30:00+08:00";
  const kmbArrival: Arrival = {
    service: { kind: "kmb", operator: "KMB", route: "101", direction: "O", serviceType: 1 },
    stop: { operator: "KMB", stopId: "K-P" },
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    seq: 2,
    dataTimestamp: null,
  };
  const ctbArrival: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "100", direction: "I" },
    stop: { operator: "CTB", stopId: "C-P" },
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    seq: 2,
    dataTimestamp: null,
  };
  const resolution = resolveDeparture(
    {
      ...kmbArrival,
      alternatives: [kmbArrival, ctbArrival],
      journeyAmbiguous: true,
    },
    [kmb, ctb],
  );
  assert.equal(resolution.status, "ambiguous");
  assert.equal(resolution.entry, null);
  assert.equal(resolution.gtfsEvidence, undefined);
});

test("unrelated KMB and LWB observations cannot become one native pattern by catalogue normalization", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "SHARED-CODE",
    direction: "O",
    serviceType: 1,
    origin: names("Start"),
    destination: names("Terminal"),
    stops: ["A", "P", "B"],
    gtfsSchedule: simpleSchedule("KMB", "shared-code-kmb", ["A", "P", "B"], 6 * 3600),
  };
  const etaIso = "2026-11-02T06:30:00+08:00";
  const make = (operator: "KMB" | "LWB"): Arrival => ({
    service: { kind: "kmb", operator, route: "SHARED-CODE", direction: "O", serviceType: 1 },
    stop: { operator, stopId: "P" },
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    seq: 2,
    dataTimestamp: null,
  });
  const kmb = make("KMB");
  const lwb = make("LWB");
  const resolution = resolveDeparture(
    { ...kmb, alternatives: [kmb, lwb], journeyAmbiguous: true },
    [entry],
  );
  assert.equal(resolution.status, "ambiguous");
  assert.equal(resolution.entry, null);
  assert.equal(resolution.gtfsEvidence, undefined);
});

test("intermediate calls use a mapped whole-trip envelope; the terminal uses its exact GTFS offset", () => {
  const type1Call2 = type1.gtfsSchedule!.calls!.find((call) => call.sequence === 2)!;
  const type2Call2 = type2.gtfsSchedule!.calls!.find((call) => call.sequence === 2)!;
  assert.equal(type1Call2.stopId, type2Call2.stopId);
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, {
      ...bus(1, "2026-11-02T10:00:00+08:00", 2),
      stop: { operator: "KMB", stopId: type1Call2.stopId },
    }),
    "supported",
  );
  assert.equal(
    evaluateGtfsSchedule(type2.gtfsSchedule, {
      ...bus(2, "2026-11-02T10:00:00+08:00", 2),
      stop: { operator: "KMB", stopId: type2Call2.stopId },
    }),
    "outside-window",
  );
  assert.equal(
    evaluateGtfsSchedule(type1.gtfsSchedule, {
      ...bus(1, "2026-11-02T10:00:00+08:00", 2),
      stop: { operator: "KMB", stopId: "not-a-mapped-kmb-call" },
    }),
    "not-applicable",
  );
  const terminal = type3.gtfsSchedule!.calls!.find(
    (call) => call.sequence === type3.gtfsSchedule!.terminalSequence,
  )!;
  assert.equal(
    evaluateGtfsSchedule(type3.gtfsSchedule, {
      ...bus(3, "2026-11-02T06:56:00+08:00", terminal.sequence),
      stop: { operator: "KMB", stopId: terminal.stopId },
    }),
    "supported",
  );
});

test("terminal boundaries use each frequency template trip duration, not the service maximum", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-01",
    routeId: "fixture",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "middle" },
      { sequence: 3, stopId: "terminal" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "weekday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds: 21_600,
            endSeconds: 25_200,
            headwaySeconds: 1_200,
            journeyDurationSeconds: 2_400,
          },
          {
            startSeconds: 28_800,
            endSeconds: 32_400,
            headwaySeconds: 1_200,
            journeyDurationSeconds: 1_800,
          },
        ],
        maxJourneyDurationSeconds: 2_400,
      },
    ],
  };
  const fit = (time: string) =>
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: "terminal" },
      seq: 3,
      etaIso: `2026-11-02T${time}+08:00`,
    });
  // The second window starts at 08:00. Its own 30-minute trip duration makes 08:27
  // the padded inclusive edge; applying the service-wide 40-minute maximum would reject it.
  assert.equal(fit("08:26:59"), "outside-window");
  assert.equal(fit("08:27:00"), "supported");
  assert.equal(fit("09:32:59"), "supported");
  assert.equal(fit("09:33:00"), "outside-window");
});

test("a terminal ETA can use the previous service date after midnight, but an origin ETA cannot borrow its trip duration", () => {
  const schedule: GtfsPatternSchedule = {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-01",
    routeId: "overnight",
    directionId: "1",
    origin: { operator: "KMB", stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "terminal" },
    ],
    terminalSequence: 2,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "monday",
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds: 79_200,
            endSeconds: 85_800,
            headwaySeconds: 1_200,
            journeyDurationSeconds: 3_000,
          },
        ],
        maxJourneyDurationSeconds: 3_000,
      },
    ],
  };
  const terminalFit = (time: string) =>
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: "terminal" },
      seq: 2,
      etaIso: `2026-11-03T${time}+08:00`,
    });
  assert.equal(terminalFit("00:42:59"), "supported");
  assert.equal(terminalFit("00:43:00"), "outside-window");
  assert.equal(
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: "origin" },
      seq: 1,
      etaIso: "2026-11-03T00:01:00+08:00",
    }),
    "outside-window",
  );
});

test("intermediate envelope edges stay broad and extend overnight by the maximum route duration", () => {
  const schedule = type2.gtfsSchedule!;
  const middle = schedule.calls!.find((call) => call.sequence === 2)!;
  const fit = (date: string, time: string) =>
    evaluateGtfsSchedule(schedule, {
      stop: { operator: "KMB", stopId: middle.stopId },
      seq: middle.sequence,
      etaIso: `${date}T${time}+08:00`,
    });
  assert.equal(fit("2026-11-02", "18:56:59"), "outside-window");
  assert.equal(fit("2026-11-02", "18:57:00"), "supported");
  assert.equal(fit("2026-11-03", "00:45:59"), "supported");
  assert.equal(fit("2026-11-03", "00:46:00"), "outside-window");
});

test("a unique intermediate route-envelope fit resolves a shared Citybus pattern", () => {
  const schedule = (routeId: string, startSeconds: number): GtfsPatternSchedule => ({
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-10",
    routeId,
    directionId: "1",
    origin: { operator: "CTB", stopId: "ctb-origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "ctb-origin" },
      { sequence: 2, stopId: "ctb-shared-middle" },
      { sequence: 3, stopId: "ctb-terminal" },
    ],
    terminalSequence: 3,
    journeyToleranceFraction: 0.25,
    services: [
      {
        serviceId: routeId,
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [
          {
            startSeconds,
            endSeconds: startSeconds + 3600,
            headwaySeconds: 900,
            journeyDurationSeconds: 1800,
          },
        ],
        maxJourneyDurationSeconds: 1800,
      },
    ],
  });
  const ordinary: RouteEntry = {
    operator: "CTB",
    code: "TEST",
    direction: "O",
    origin: names("Origin"),
    destination: names("Terminal"),
    stops: ["ctb-origin", "ctb-shared-middle", "ctb-terminal"],
    gtfsSchedule: schedule("ctb-ordinary", 6 * 3600),
  };
  const alternate: RouteEntry = {
    ...ordinary,
    variant: 1,
    gtfsSchedule: schedule("ctb-alternate", 8 * 3600),
  };
  const observation: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "TEST", direction: "O" },
    stop: { operator: "CTB", stopId: "ctb-shared-middle" },
    seq: 2,
    etaSeq: 1,
    etaIso: "2026-11-02T06:30:00+08:00",
    destination: names("Terminal"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  const result = resolveDeparture(observation, [ordinary, alternate]);
  assert.equal(result.status, "resolved");
  assert.equal(result.entry, ordinary);
  assert.equal(result.resolutionSource, "td-gtfs");
  assert.deepEqual(result.candidates, [ordinary, alternate]);
  assert.equal(result.gtfsEvidence?.basis, "route-envelope");
  assert.equal(result.gtfsEvidence?.status, "mixed");
  assert.equal(result.gtfsEvidence?.recommended, ordinary);
});

test("a unique complete intermediate stop-time fit resolves a shared Citybus pattern", () => {
  const schedule = (
    routeId: string,
    startSeconds: number,
    callStart: number,
  ): GtfsPatternSchedule => ({
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-18",
    routeId,
    directionId: "1",
    origin: { operator: "CTB", stopId: "ctb-origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "ctb-origin" },
      { sequence: 2, stopId: "ctb-shared-middle" },
      { sequence: 3, stopId: "ctb-terminal" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 60,
    services: [
      {
        serviceId: routeId,
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [{ startSeconds, endSeconds: startSeconds + 1800, headwaySeconds: 900 }],
        maxJourneyDurationSeconds: 7200,
        stopTimeWindows: [
          {
            sequence: 2,
            complete: true,
            windows: [{ startSeconds: callStart, endSeconds: callStart + 1200 }],
          },
        ],
      },
    ],
  });
  const ordinary: RouteEntry = {
    operator: "CTB",
    code: "TIMED",
    direction: "O",
    origin: names("Origin"),
    destination: names("Terminal"),
    stops: ["ctb-origin", "ctb-shared-middle", "ctb-terminal"],
    gtfsSchedule: schedule("timed-ordinary", 6 * 3600, 6 * 3600 + 600),
  };
  const alternate: RouteEntry = {
    ...ordinary,
    variant: 1,
    gtfsSchedule: schedule("timed-alternate", 8 * 3600, 8 * 3600 + 600),
  };
  const observation: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "TIMED", direction: "O" },
    stop: { operator: "CTB", stopId: "ctb-shared-middle" },
    seq: 2,
    etaSeq: 1,
    etaIso: "2026-11-02T06:15:00+08:00",
    destination: names("Terminal"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  const result = resolveDeparture(observation, [ordinary, alternate]);
  assert.equal(result.status, "resolved");
  assert.equal(result.resolutionSource, "td-gtfs");
  assert.equal(result.entry, ordinary);
  assert.deepEqual(result.candidates, [ordinary, alternate]);
  assert.equal(result.gtfsEvidence?.basis, "stop-window");
  assert.equal(result.gtfsEvidence?.supported[0], ordinary);
  assert.equal(result.gtfsEvidence?.outsideWindow[0], alternate);
  assert.equal(result.gtfsEvidence?.recommended, ordinary);
});

test("a unique intermediate-envelope fit selects one of two same-route 84M live candidates", () => {
  const type1Call2 = type1.gtfsSchedule!.calls!.find((call) => call.sequence === 2)!;
  const type2Call2 = type2.gtfsSchedule!.calls!.find((call) => call.sequence === 2)!;
  const first = {
    ...bus(1, "2026-11-02T10:00:00+08:00", 2),
    stop: { operator: "KMB" as const, stopId: type1Call2.stopId },
  };
  const second = {
    ...bus(2, first.etaIso!, 2),
    stop: { operator: "KMB" as const, stopId: type2Call2.stopId },
  };
  const result = resolveDeparture(
    { ...first, alternatives: [first, second], journeyAmbiguous: true },
    catalogue,
  );
  assert.equal(result.status, "resolved");
  assert.equal(result.resolutionSource, "td-gtfs");
  assert.equal(result.entry?.serviceType, 1);
  assert.deepEqual(
    result.candidates.map((row) => row.serviceType),
    [1, 2],
  );
  assert.equal(result.gtfsEvidence?.basis, "route-envelope");
  assert.equal(result.gtfsEvidence?.status, "mixed");
  assert.equal(result.gtfsEvidence?.recommended?.serviceType, 1);
});
