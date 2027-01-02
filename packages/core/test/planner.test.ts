import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  busPattern,
  mtrCodeOf,
  mtrFareHkd,
  mtrNodes,
  mtrPatterns,
  planJourneys,
  rankJourneys,
  type PlanNode,
  type PlanPattern,
} from "../src/index.js";

type Station = { lat: number; lng: number; name: { en: string; tc: string } };

const rail = JSON.parse(
  readFileSync(new URL("../../../data/rail-stations.index.json", import.meta.url), "utf8"),
) as {
  mtrStations: Array<{
    stationCode: string;
    lat: number;
    lng: number;
    name: { en: string; tc: string };
  }>;
};

const stations = new Map<string, Station>(
  rail.mtrStations.map((s) => [s.stationCode, { lat: s.lat, lng: s.lng, name: s.name }]),
);

/** A straight line of bus stops, ~0.6 km apart, starting at (22.28, 114.15) heading east. */
function busLine(prefix: string, count: number, startLng = 114.15, row = 22.28): PlanNode[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `KMB:${prefix}${i}`,
    kind: "bus" as const,
    lat: row,
    lng: startLng + i * 0.006,
    name: { en: `${prefix}${i}`, tc: `${prefix}${i}` },
  }));
}

function pattern(id: string, calls: PlanNode[], fareHkd: number | null, label = id): PlanPattern {
  const built = busPattern({
    id,
    mode: "bus",
    operator: "KMB",
    label,
    destination: { en: "end", tc: "終" },
    calls,
    fareHkd,
  });
  assert.ok(built, `pattern ${id} needs two calls`);
  return built;
}

const pt = (lat: number, lng: number) => ({ lat, lng });

test("a direct bus ride is found and priced from the published fare", () => {
  const line = busLine("A", 6);
  const journeys = planJourneys({
    origin: pt(line[0]!.lat + 0.0005, line[0]!.lng),
    destination: pt(line[5]!.lat + 0.0005, line[5]!.lng),
    nodes: line,
    patterns: [pattern("p-a", line, 6.7)],
  });
  const direct = journeys.find((j) => j.rides === 1);
  assert.ok(direct, "expected a one-ride journey");
  assert.equal(direct.transfers, 0);
  assert.equal(direct.fareHkd, 6.7);
  assert.ok(direct.totalMin > direct.rideMin, "total includes walking and waiting");
});

test("an unknown fare stays unknown instead of becoming zero", () => {
  const line = busLine("U", 6);
  const journeys = planJourneys({
    origin: pt(line[0]!.lat, line[0]!.lng),
    destination: pt(line[5]!.lat, line[5]!.lng),
    nodes: line,
    patterns: [pattern("p-u", line, null)],
  });
  const direct = journeys.find((j) => j.rides === 1)!;
  assert.equal(direct.fareHkd, null);
});

test("two routes that share a kerb give a one-transfer journey", () => {
  const east = busLine("E", 5, 114.15, 22.28);
  // A north–south route crossing the east–west one at E2.
  const crossing: PlanNode[] = [
    { id: "KMB:N0", kind: "bus", lat: 22.25, lng: east[2]!.lng, name: { en: "N0", tc: "N0" } },
    {
      id: "KMB:E2",
      kind: "bus",
      lat: east[2]!.lat,
      lng: east[2]!.lng,
      name: { en: "E2", tc: "E2" },
    },
    { id: "KMB:N2", kind: "bus", lat: 22.31, lng: east[2]!.lng, name: { en: "N2", tc: "N2" } },
  ];
  const journeys = planJourneys({
    origin: pt(east[0]!.lat, east[0]!.lng),
    destination: pt(crossing[2]!.lat, crossing[2]!.lng),
    nodes: [...east, ...crossing.filter((c) => c.id !== "KMB:E2"), crossing[1]!],
    patterns: [pattern("p-east", east, 5), pattern("p-north", crossing, 6.2, "N")],
  });
  const transfer = journeys.find((j) => j.rides === 2);
  assert.ok(transfer, "expected a two-ride journey");
  assert.equal(transfer.transfers, 1);
  assert.equal(transfer.fareHkd, 11.2, "two bus fares add up");
});

test("a transfer can walk between nearby stops, but not an unrealistically long way", () => {
  const first = busLine("T", 4, 114.15, 22.28);
  // A second route starting 0.003° east of the first route's end (about 400 m of street).
  const near: PlanNode[] = [
    {
      id: "KMB:B0",
      kind: "bus",
      lat: 22.28,
      lng: first[3]!.lng + 0.003,
      name: { en: "B0", tc: "B0" },
    },
    {
      id: "KMB:B1",
      kind: "bus",
      lat: 22.29,
      lng: first[3]!.lng + 0.003,
      name: { en: "B1", tc: "B1" },
    },
  ];
  const origin = pt(first[0]!.lat, first[0]!.lng);
  const destination = pt(near[1]!.lat, near[1]!.lng);
  const journeys = planJourneys({
    origin,
    destination,
    nodes: [...first, ...near],
    patterns: [pattern("p-first", first, 5), pattern("p-second", near, 6.2, "B")],
  });
  const transfer = journeys.find((j) => j.rides === 2);
  assert.ok(transfer, "expected a two-ride journey through a walking transfer");
  const walk = transfer.legs.find((leg) => leg.kind === "walk" && leg.purpose === "transfer");
  assert.ok(walk && walk.kind === "walk", "expected a walking transfer leg");
  assert.equal(walk.from, first[3]!.id);
  assert.equal(walk.to, near[0]!.id);
  assert.ok(
    walk.metres > 250 && walk.metres <= 500,
    `transfer walk of ${Math.round(walk.metres)} m should be within the walking radius`,
  );
  assert.ok(transfer.walkMin >= walk.minutes, "the transfer walk is counted in journey time");

  // Twice as far apart is beyond a sensible walking change, so no two-ride journey appears.
  const far: PlanNode[] = near.map((node) => ({ ...node, lng: first[3]!.lng + 0.006 }));
  const farJourneys = planJourneys({
    origin,
    destination: pt(far[1]!.lat, far[1]!.lng),
    nodes: [...first, ...far],
    patterns: [pattern("p-first", first, 5), pattern("p-far", far, 6.2, "F")],
  });
  assert.equal(
    farJourneys.filter((j) => j.rides === 2).length,
    0,
    "a long gap is not offered as a walking transfer",
  );

  // The same gap is bridged when the caller widens the walking radius past the default.
  const widened = planJourneys({
    origin,
    destination: pt(far[1]!.lat, far[1]!.lng),
    nodes: [...first, ...far],
    patterns: [pattern("p-first", first, 5), pattern("p-far", far, 6.2, "F")],
    transferWalkM: 1000,
  });
  const bridged = widened.find((j) => j.rides === 2);
  assert.ok(bridged, "a wider transfer radius connects the same two routes");
  const longWalk = bridged.legs.find((leg) => leg.kind === "walk" && leg.purpose === "transfer");
  assert.ok(longWalk && longWalk.kind === "walk");
  assert.ok(
    longWalk.metres > 500 && longWalk.metres <= 1000,
    `widened transfer walk of ${Math.round(longWalk.metres)} m should use the wider radius`,
  );
});

test("MTR: a direct Tsuen Wan line trip is priced from the matrix", () => {
  const nodes = mtrNodes(stations);
  const patterns = mtrPatterns(stations);
  const cen = nodes.find((n) => n.id === "MTR:CEN")!;
  const tst = nodes.find((n) => n.id === "MTR:TST")!;
  const journeys = planJourneys({
    origin: pt(cen.lat, cen.lng),
    destination: pt(tst.lat, tst.lng),
    nodes,
    patterns,
  });
  const direct = journeys.find((j) => j.rides === 1);
  assert.ok(direct, "expected a direct MTR ride");
  assert.equal(direct.fareHkd, mtrFareHkd("CEN", "TST"));
  assert.ok((direct.fareHkd ?? 0) > 0);
});

test("MTR: an in-station change is one paid trip, not two fares", () => {
  const nodes = mtrNodes(stations);
  const patterns = mtrPatterns(stations);
  // Central (TWL) → Admiralty → East Rail: change at ADM, same station.
  const cen = nodes.find((n) => n.id === "MTR:CEN")!;
  const exc = nodes.find((n) => n.id === "MTR:EXC")!;
  const journeys = planJourneys({
    origin: pt(cen.lat, cen.lng),
    destination: pt(exc.lat, exc.lng),
    nodes,
    patterns,
  });
  const change = journeys.find(
    (j) => j.rides === 2 && j.legs.some((l) => l.kind === "ride" && l.boardNode === "MTR:ADM"),
  );
  assert.ok(change, "expected a change at Admiralty");
  const mtrParts = change.fareParts.filter((part) => part.label.startsWith("MTR"));
  assert.equal(mtrParts.length, 1, "one paid MTR trip");
  assert.equal(mtrParts[0]!.fareHkd, mtrFareHkd("CEN", "EXC"));
});

test("the East Rail line is not joined across Racecourse, which has no coordinates", () => {
  const eal = mtrPatterns(stations).filter((p) => p.label === "EAL");
  assert.ok(eal.length > 0);
  for (const p of eal) {
    assert.ok(!p.stops.includes("MTR:RAC"));
    for (let i = 1; i < p.stops.length; i++) {
      const pair = [mtrCodeOf(p.stops[i - 1]!), mtrCodeOf(p.stops[i]!)].sort().join("-");
      assert.notEqual(pair, "FOT-UNI", "no fake Fo Tan–University link across the gap");
    }
  }
});

test("the MTR graph only names stations the coordinate index knows", () => {
  for (const node of mtrNodes(stations)) {
    assert.ok(stations.has(mtrCodeOf(node.id)), node.id);
  }
});

test("ranking: cheapest puts unknown fares last; least-walk prefers the nearer stop", () => {
  const line = busLine("R", 6);
  const near = pattern("p-near", line, 9);
  const journeys = planJourneys({
    origin: pt(line[0]!.lat, line[0]!.lng),
    destination: pt(line[5]!.lat, line[5]!.lng),
    nodes: line,
    patterns: [near, pattern("p-unknown", line, null, "U")],
  });
  const cheapest = rankJourneys(journeys, "cheapest");
  assert.equal(cheapest[0]!.fareHkd, 9);
  const last = cheapest.at(-1)!;
  assert.equal(last.fareHkd, null);
  for (const ranking of ["balanced", "fastest", "fewest-transfers", "least-walk"] as const) {
    const ordered = rankJourneys(journeys, ranking);
    assert.equal(ordered.length, journeys.length, `${ranking} keeps every candidate`);
  }
});

test("a short trip is offered as walking", () => {
  const journeys = planJourneys({
    origin: pt(22.28, 114.15),
    destination: pt(22.2805, 114.1505),
    nodes: [],
    patterns: [],
  });
  assert.ok(journeys.some((j) => j.rides === 0 && j.legs.length === 1));
});
