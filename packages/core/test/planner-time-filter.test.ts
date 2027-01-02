import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_TRANSPORT,
  busPattern,
  nodeAllowed,
  patternAllowed,
  planJourneys,
  planJourneysArriveBy,
  transportKeyOf,
  type PlanNode,
  type PlanPattern,
  type TransportFilter,
} from "../src/index.js";

const pt = (lat: number, lng: number) => ({ lat, lng });

/** Six stops ~0.6 km apart along one row, with the operator prefix the app uses for node ids. */
function line(operator: string, row: number, count = 6): PlanNode[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${operator}:${operator}${i}`,
    kind: "bus" as const,
    lat: row,
    lng: 114.15 + i * 0.006,
    name: { en: `${operator}${i}`, tc: `${operator}${i}` },
  }));
}

function pattern(id: string, operator: string, calls: PlanNode[]): PlanPattern {
  const built = busPattern({
    id,
    mode: operator === "GMB" ? "minibus" : "bus",
    operator,
    label: id,
    destination: { en: "end", tc: "終" },
    calls,
    fareHkd: 6.7,
  });
  assert.ok(built, `pattern ${id} needs two calls`);
  return built;
}

const kmbStops = line("KMB", 22.28);
const ctbStops = line("CTB", 22.2805);
const origin = pt(kmbStops[0]!.lat + 0.0005, kmbStops[0]!.lng);
const destination = pt(kmbStops[5]!.lat + 0.0005, kmbStops[5]!.lng);

function search(extra: Partial<Parameters<typeof planJourneys>[0]> = {}) {
  return planJourneys({
    origin,
    destination,
    nodes: [...kmbStops, ...ctbStops],
    patterns: [pattern("kmb-1", "KMB", kmbStops), pattern("ctb-1", "CTB", ctbStops)],
    ...extra,
  });
}

test("a journey that leaves later carries that departure and its arrival", () => {
  const now = search();
  const later = search({ startMin: 30 });
  const first = now.find((j) => j.rides === 1)!;
  const delayed = later.find((j) => j.rides === 1)!;
  assert.equal(now[0]!.departMin, 0);
  assert.equal(delayed.departMin, 30);
  assert.equal(delayed.arriveMin, 30 + delayed.totalMin);
  assert.equal(delayed.totalMin, first.totalMin, "the trip itself takes the same time");
});

test("a means of transport that is switched off is never ridden", () => {
  const kmbOff: TransportFilter = new Set(["ctb", "nlb", "mtr", "minibus"]);
  const journeys = search({ transport: kmbOff });
  assert.ok(
    journeys.every((j) =>
      j.legs.every((leg) => leg.kind !== "ride" || leg.pattern.operator !== "KMB"),
    ),
  );
  assert.ok(
    journeys.some(
      (j) =>
        j.rides === 1 &&
        j.legs.some((leg) => leg.kind === "ride" && leg.pattern.operator === "CTB"),
    ),
  );
});

test("with every means of transport off except one, only that operator's rides remain", () => {
  const ctbOnly: TransportFilter = new Set(["ctb"]);
  const journeys = search({ transport: ctbOnly });
  const rides = journeys.flatMap((j) => j.legs.filter((leg) => leg.kind === "ride"));
  assert.ok(rides.length > 0);
  assert.ok(rides.every((leg) => leg.kind === "ride" && leg.pattern.operator === "CTB"));
});

test("LWB routes are KMB for the filter, so one KMB choice covers both", () => {
  assert.equal(transportKeyOf("LWB"), "kmb");
  assert.equal(transportKeyOf("KMB"), "kmb");
  assert.equal(transportKeyOf("GMB"), "minibus");
  assert.equal(transportKeyOf("MTR"), "mtr");
  assert.equal(transportKeyOf("XYZ"), null);
  const kmbOnly: TransportFilter = new Set(["kmb"]);
  assert.ok(patternAllowed(pattern("p", "LWB", kmbStops), kmbOnly));
  assert.ok(!patternAllowed(pattern("q", "CTB", ctbStops), kmbOnly));
});

test("a stop of a switched-off operator is not a node the search can use", () => {
  assert.equal(nodeAllowed("CTB:CTB0", ALL_TRANSPORT), true);
  assert.equal(nodeAllowed("CTB:CTB0", new Set(["kmb"])), false);
  assert.equal(nodeAllowed("MTR:CEN", new Set(["kmb"])), false);
  assert.equal(nodeAllowed("MTR:CEN", new Set(["mtr"])), true);
});

test("arriving by a deadline returns only journeys that arrive in time", () => {
  const deadline = 60;
  const journeys = planJourneysArriveBy({
    origin,
    destination,
    nodes: [...kmbStops, ...ctbStops],
    patterns: [pattern("kmb-1", "KMB", kmbStops), pattern("ctb-1", "CTB", ctbStops)],
    arriveByMin: deadline,
  });
  assert.ok(journeys.length > 0);
  for (const journey of journeys) {
    assert.ok(journey.arriveMin <= deadline + 1e-9, `arrives at ${journey.arriveMin}`);
    assert.ok(journey.departMin >= 0);
    assert.equal(journey.arriveMin, journey.departMin + journey.totalMin);
  }
});

test("arriving by a deadline takes the latest departure that still makes it", () => {
  const deadline = 60;
  const journeys = planJourneysArriveBy({
    origin,
    destination,
    nodes: [...kmbStops, ...ctbStops],
    patterns: [pattern("kmb-1", "KMB", kmbStops)],
    arriveByMin: deadline,
    stepMin: 10,
  });
  const direct = journeys.find((j) => j.rides === 1)!;
  assert.ok(direct, "a direct bus should be found");
  // Departures are tried every 10 minutes, so the chosen one is the latest 10-minute step that
  // still arrives in time: no later step would make the deadline.
  assert.ok(direct.departMin + 10 + direct.totalMin > deadline, "a later departure was possible");
});

test("a deadline that no ride can meet gives no ride journeys", () => {
  const journeys = planJourneysArriveBy({
    origin,
    destination,
    nodes: [...kmbStops, ...ctbStops],
    patterns: [pattern("kmb-1", "KMB", kmbStops)],
    arriveByMin: 2,
  });
  assert.ok(journeys.every((j) => j.rides === 0));
});
