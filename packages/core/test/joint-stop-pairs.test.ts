import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPoleEvidence, type PoleJourney } from "../src/poleEvidence.js";
import { buildJointStopPartners } from "../src/jointStopPairs.js";
import { clusterForStop } from "../src/geo.js";
import { stopPoleQueries } from "../src/stopScope.js";
import type { StopInfo } from "../src/types.js";

const stop = (
  operator: StopInfo["operator"],
  stopId: string,
  en: string,
  metres: number,
): StopInfo => ({
  operator,
  stopId,
  name: { en, tc: "", sc: null },
  lat: 22.3 + metres / 111195,
  lng: 114.17,
});
const enriched = (stops: StopInfo[], journeys: PoleJourney[]) => {
  const evidence = buildPoleEvidence(stops, journeys);
  return stops.map((stop) => ({ ...stop, pole: evidence.get(`${stop.operator}:${stop.stopId}`) }));
};
const journeys: PoleJourney[] = [
  { operator: "KMB", code: "103", direction: "I", stops: ["terminus", "roadside", "end"] },
  { operator: "CTB", code: "103", direction: "O", stops: ["cterminus", "croadside", "cend"] },
];
const fixture = () => [
  stop("KMB", "terminus", "Example Road Bus Terminus", 0),
  stop("KMB", "roadside", "Example Road", 30),
  stop("KMB", "end", "Other End", 1000),
  stop("CTB", "cterminus", "Example Road", 2),
  stop("CTB", "croadside", "Example Road, Another Road", 32),
  stop("CTB", "cend", "Other End", 1002),
];

test("published call order separates a starting terminus from its nearby following stop", () => {
  const stops = enriched(fixture(), journeys);
  const first = stops[0]!,
    road = stops[1]!,
    cfirst = stops[3]!,
    croad = stops[4]!;
  assert.deepEqual(first.pole?.jointPartners?.["103:I"], ["CTB:cterminus"]);
  assert.deepEqual(road.pole?.jointPartners?.["103:I"], ["CTB:croadside"]);
  assert.deepEqual(cfirst.pole?.jointPartners?.["103:I"], ["KMB:terminus"]);
  assert.deepEqual(croad.pole?.jointPartners?.["103:I"], ["KMB:roadside"]);
  for (const [own, partner] of [
    [first, cfirst],
    [road, croad],
    [cfirst, first],
    [croad, road],
  ]) {
    const plan = stopPoleQueries(clusterForStop(stops, own!)!, stops);
    assert.deepEqual(
      plan.filter((q) => !q.own).map((q) => `${q.pole.operator}:${q.pole.stopId}`),
      [`${partner!.operator}:${partner!.stopId}`],
    );
  }
});

test("a lone nearby through stop cannot be paired with the other company starting call", () => {
  const stops = [
    stop("KMB", "a", "Same Road", 0),
    stop("KMB", "b", "Same Road", 1),
    stop("KMB", "end", "End", 1000),
    stop("CTB", "x", "Different Place", -100),
    stop("CTB", "y", "Same Road", 2),
    stop("CTB", "z", "End", 1002),
  ];
  const pairs = buildJointStopPartners(stops, [
    { operator: "KMB", key: "103:I", stops: ["a", "b", "end"] },
    { operator: "CTB", key: "103:I", stops: ["x", "y", "z"] },
  ]);
  assert.equal(pairs.get("KMB:a")?.["103:I"], undefined);
  assert.deepEqual(pairs.get("KMB:b")?.["103:I"], ["CTB:y"]);
});

test("equally optimal counterparts and conflicting pattern mappings are not guessed", () => {
  const stops = [
    stop("KMB", "a", "Start", 0),
    stop("KMB", "b", "Same Road", 100),
    stop("KMB", "end", "End", 1000),
    stop("CTB", "x", "Start", 1),
    stop("CTB", "y", "Same Road", 100),
    stop("CTB", "y2", "Same Road", 100),
    stop("CTB", "z", "End", 1001),
  ];
  const one = { operator: "KMB" as const, key: "103:I", stops: ["a", "b", "end"] };
  const two = { operator: "CTB" as const, key: "103:I", stops: ["x", "y", "y2", "z"] };
  const tied = buildJointStopPartners(stops, [one, two]);
  assert.equal(tied.get("KMB:b"), undefined);
  assert.equal(tied.get("CTB:y"), undefined);
  assert.deepEqual(tied.get("KMB:a")?.["103:I"], ["CTB:x"]);
  const conflicting = buildJointStopPartners(stops, [
    one,
    { ...two, stops: ["x", "y", "z"] },
    { ...two, stops: ["x", "y2", "z"] },
  ]);
  assert.equal(conflicting.get("KMB:b"), undefined);
});

test("pairing is order-independent, local, and never borrows arrival-only final calls", () => {
  const source = fixture(),
    baseline = buildJointStopPartners(
      source,
      journeys.map((j) => ({ ...j, key: "103:I" })),
    );
  const shuffled = buildJointStopPartners(
    [...source].reverse(),
    journeys.map((j) => ({ ...j, key: "103:I" })).reverse(),
  );
  const serialize = (map: typeof baseline) =>
    JSON.stringify([...map].sort(([a], [b]) => a.localeCompare(b)));
  assert.equal(serialize(baseline), serialize(shuffled));
  assert.equal(baseline.has("KMB:end"), false);
  source[4]!.lat += 100 / 111195;
  assert.equal(
    buildJointStopPartners(
      source,
      journeys.map((j) => ({ ...j, key: "103:I" })),
    ).get("KMB:roadside"),
    undefined,
  );
});

test("missing, one-sided, ambiguous and stale pairing evidence fails closed", () => {
  const stops = enriched(fixture(), journeys),
    own = stops[1]!,
    partner = stops[4]!;
  const plan = () => stopPoleQueries(clusterForStop(stops, own)!, stops).filter((q) => !q.own);
  assert.equal(plan().length, 1);
  const original = own.pole!.jointPartners;
  delete own.pole!.jointPartners;
  assert.equal(plan().length, 0);
  own.pole!.jointPartners = original;
  partner.pole!.jointPartners = {};
  assert.equal(plan().length, 0);
  partner.pole!.jointPartners = { "103:I": ["KMB:roadside", "KMB:terminus"] };
  assert.equal(plan().length, 0);
  partner.pole!.jointPartners = { "103:I": ["KMB:roadside"] };
  partner.lat += 100 / 111195;
  assert.equal(plan().length, 0);
});

test("the published Pokfield Road index links each company to the corresponding call, not both stops", () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../../data/stops.index.json", import.meta.url), "utf8"),
  );
  const stops: StopInfo[] = raw.stops.map((s: any) => ({
    operator: s.o,
    stopId: s.id,
    name: { en: s.n[0], tc: s.n[1], sc: s.n[2] },
    lat: s.lat,
    lng: s.lng,
    pole: s.p,
  }));
  for (const [operator, id, expected] of [
    ["KMB", "9C4295A3DD992F0E", "CTB:001115"],
    ["KMB", "8A8E1370026F639C", "CTB:001111"],
    ["CTB", "001115", "KMB:9C4295A3DD992F0E"],
    ["CTB", "001111", "KMB:8A8E1370026F639C"],
  ]) {
    const own = stops.find((s) => s.operator === operator && s.stopId === id)!;
    const plan = stopPoleQueries(clusterForStop(stops, own)!, stops);
    const sources = plan
      .filter((q) => !q.own && q.jointKeys.includes("103:I"))
      .map((q) => `${q.pole.operator}:${q.pole.stopId}`);
    assert.deepEqual(sources, [expected]);
  }
});

test("reciprocal singleton candidates still need proof: optional crossing matches are rejected", () => {
  const stops = [
    stop("KMB", "s", "Start", 0),
    stop("KMB", "a", "Alpha", 100),
    stop("KMB", "b", "Beta", 100),
    stop("KMB", "e", "End", 1000),
    stop("CTB", "t", "Start", 1),
    stop("CTB", "x", "Beta", 100),
    stop("CTB", "y", "Alpha", 100),
    stop("CTB", "z", "End", 1001),
  ];
  const pairs = buildJointStopPartners(stops, [
    { operator: "KMB", key: "103:I", stops: ["s", "a", "b", "e"] },
    { operator: "CTB", key: "103:I", stops: ["t", "x", "y", "z"] },
  ]);
  assert.deepEqual(pairs.get("KMB:s")?.["103:I"], ["CTB:t"]);
  assert.equal(pairs.has("KMB:a"), false);
  assert.equal(pairs.has("KMB:b"), false);
});
