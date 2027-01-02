import assert from "node:assert/strict";
import { test } from "node:test";
import {
  busPattern,
  nextDeparture,
  planJourneys,
  serviceDeparturesOn,
  type GtfsPatternSchedule,
  type PlanNode,
  type PlanPattern,
} from "../src/index.js";

const pt = (lat: number, lng: number) => ({ lat, lng });

function line(prefix: string, row: number, count = 6): PlanNode[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `KMB:${prefix}${i}`,
    kind: "bus" as const,
    lat: row,
    lng: 114.15 + i * 0.006,
    name: { en: `${prefix}${i}`, tc: `${prefix}${i}` },
  }));
}

const stops = line("A", 22.28);
const origin = pt(stops[0]!.lat + 0.0005, stops[0]!.lng);
const destination = pt(stops[5]!.lat + 0.0005, stops[5]!.lng);

function bus(id: string, departuresMin?: number[]): PlanPattern {
  const built = busPattern({
    id,
    mode: "bus",
    operator: "KMB",
    label: id,
    destination: { en: "end", tc: "終" },
    calls: stops,
    fareHkd: 6.7,
  })!;
  return departuresMin ? { ...built, departuresMin } : built;
}

const HK_CLOCK_10 = 600; // 10:00 Hong Kong, as minutes after midnight

/** One service: weekdays, a 06:00–07:00 window every 20 minutes. */
function schedule(
  extra: Partial<GtfsPatternSchedule["services"][number]> = {},
): GtfsPatternSchedule {
  return {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-18",
    routeId: "1",
    directionId: "1",
    origin: { operator: "KMB", stopId: "KMB:A0", sequence: 1 },
    toleranceSeconds: 180,
    services: [
      {
        serviceId: "w",
        days: [1, 2, 3, 4, 5],
        startDate: "20200101",
        endDate: "20991231",
        windows: [{ startSeconds: 21600, endSeconds: 25200, headwaySeconds: 1200 }],
        ...extra,
      },
    ],
  };
}

test("a headway window expands into its departures, end excluded", () => {
  // 06:00 to 07:00 every 20 minutes: 06:00, 06:20, 06:40.
  assert.deepEqual(serviceDeparturesOn([schedule()], "20270104", 1), [360, 380, 400]);
});

test("a weekday service does not run at weekends unless the date is added", () => {
  assert.deepEqual(serviceDeparturesOn([schedule()], "20270103", 0), [], "Sunday");
  const sundayAdded = schedule({ exceptions: [{ date: "20270103", exceptionType: 1 }] });
  assert.equal(serviceDeparturesOn([sundayAdded], "20270103", 0).length, 3);
});

test("a removed date has no service even on a weekday", () => {
  const removed = schedule({ exceptions: [{ date: "20270104", exceptionType: 2 }] });
  assert.deepEqual(serviceDeparturesOn([removed], "20270104", 1), []);
});

test("a date outside the calendar's range has no service", () => {
  const expired = schedule({ endDate: "20261231" });
  assert.deepEqual(serviceDeparturesOn([expired], "20270104", 1), []);
});

test("fixed trips are departures too, without repeats", () => {
  const fixed = schedule({
    scheduledTrips: [
      { departureSeconds: 360 * 60, terminalSeconds: 0 },
      { departureSeconds: 30600, terminalSeconds: 0 },
    ],
  });
  // 06:00 is already in the window and is not counted twice; 08:30 is added.
  assert.deepEqual(serviceDeparturesOn([fixed], "20270104", 1), [360, 380, 400, 510]);
});

test("the next departure is the first one at or after the time asked", () => {
  const list = [360, 380, 400];
  assert.equal(nextDeparture(list, 300), 360);
  assert.equal(nextDeparture(list, 381), 400);
  assert.equal(nextDeparture(list, 400), 400);
  assert.equal(nextDeparture(list, 401), null);
  assert.equal(nextDeparture([], 0), null);
});

test("a boarding waits for the next published departure", () => {
  // Origin clock 10:00; the next bus leaves 10:05 and the one after 10:20.
  const journeys = planJourneys({
    origin,
    destination,
    nodes: stops,
    patterns: [bus("timed", [605, 620])],
    clockBaseMin: HK_CLOCK_10,
  });
  const direct = journeys.find((j) => j.rides === 1)!;
  const access = direct.legs[0]!;
  assert.equal(access.kind, "walk");
  const ride = direct.legs.find((leg) => leg.kind === "ride")!;
  // The rider reaches the kerb after the access walk, then waits for the 10:05 bus.
  assert.equal(ride.kind === "ride" && Math.abs(ride.waitMin - (5 - access.minutes)) < 1e-9, true);
});

test("with no departure left today the bus is not offered", () => {
  // Last bus at 05:00; it is 10:00 now.
  const journeys = planJourneys({
    origin,
    destination,
    nodes: stops,
    patterns: [bus("early", [300])],
    clockBaseMin: HK_CLOCK_10,
  });
  assert.ok(journeys.every((j) => j.rides === 0));
});

test("a later journey can still use a bus that has a departure left", () => {
  const journeys = planJourneys({
    origin,
    destination,
    nodes: stops,
    patterns: [bus("early", [300]), bus("late", [660])],
    clockBaseMin: HK_CLOCK_10,
  });
  const rides = journeys.flatMap((j) => j.legs.filter((leg) => leg.kind === "ride"));
  assert.ok(rides.length > 0);
  assert.ok(rides.every((leg) => leg.kind === "ride" && leg.pattern.id === "late"));
});

test("a route with no published timing is estimated, and reported as unchecked", () => {
  const journeys = planJourneys({
    origin,
    destination,
    nodes: stops,
    patterns: [bus("untimed")],
    clockBaseMin: HK_CLOCK_10,
  });
  const direct = journeys.find((j) => j.rides === 1)!;
  assert.deepEqual(direct.serviceUnchecked, ["bus"]);
});

test("a timed route is not reported as unchecked", () => {
  const journeys = planJourneys({
    origin,
    destination,
    nodes: stops,
    patterns: [bus("timed", [605])],
    clockBaseMin: HK_CLOCK_10,
  });
  assert.deepEqual(journeys.find((j) => j.rides === 1)!.serviceUnchecked, []);
});
