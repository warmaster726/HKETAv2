import { test } from "node:test";
import assert from "node:assert/strict";
import { clusterNearbyStops, clusterForStop, haversineMeters, canMergePoles } from "../src/geo.js";
import { buildPoleEvidence, jointBoardingKey } from "../src/poleEvidence.js";
import { stopPoleQueries } from "../src/stopScope.js";
import { searchStops } from "../src/search.js";
import type { StopInfo } from "../src/types.js";

const stop = (
  id: string,
  metres = 0,
  heading?: number,
  operator: StopInfo["operator"] = "KMB",
): StopInfo => ({
  operator,
  stopId: id,
  name: { en: "Test Street", tc: "測試街", sc: null },
  lat: 22.3 + metres / 111195,
  lng: 114.17,
  pole: heading === undefined ? {} : { heading },
});
const groups = (stops: StopInfo[]) =>
  clusterNearbyStops(stops, stops[0]!, { maxClusters: 100, maxMeters: 500 });

test("same coordinates, names and headings do not prove a cross-operator physical pole", () => {
  assert.equal(groups([stop("a", 0, 0), stop("b", 0, 0, "CTB")]).length, 2);
  const a = stop("a", 0, 0),
    b = stop("b", 1, 0, "CTB");
  a.pole!.sharedPoleId = b.pole!.sharedPoleId = "explicit-source-pole";
  assert.equal(groups([a, b]).length, 1);
  b.pole!.heading = 180;
  assert.equal(
    groups([a, b]).length,
    1,
    "geometric headings no longer split confirmed physical poles",
  );
  a.pole!.terminal = b.pole!.terminal = true;
  assert.equal(
    groups([a, b]).length,
    1,
    "explicit physical-pole evidence still permits the cross-operator group",
  );
});

test("unknown headings, opposite headings and distance do not split matching full-name poles", () => {
  for (const pair of [
    [stop("a"), stop("b", 1)],
    [stop("a", 0, 0), stop("b", 1, 180)],
    [stop("a", 0, 0), stop("b", 400, 0)],
  ])
    assert.equal(groups(pair).length, 1);
  const other = { ...stop("b", 1), name: { en: "Other Street", tc: "另一街", sc: null } };
  assert.equal(groups([stop("a"), other]).length, 2);
});

test("40m neighbour chains extend beyond 40m overall without losing capped poles", () => {
  const stops = [stop("a", 0, 0), stop("b", 30, 0), stop("c", 60, 0), stop("d", 90, 0)];
  const clusters = groups(stops);
  assert.deepEqual(
    clusters.map((c) => c.poles.map((p) => p.stopId)),
    [["a", "b", "c", "d"]],
  );
  assert.ok(haversineMeters(stops[0]!, stops[3]!) > 40, "no overall-span cap");
  const capped = clusterNearbyStops(stops, stops[0]!, { maxPoles: 1, maxClusters: 100 });
  assert.equal(capped.flatMap((c) => c.poles).length, 4);
});

test("same-operator confirmed terminal exception is independent of platform distance", () => {
  const a = stop("a", 0, 0),
    b = stop("b", 20, 180);
  a.pole!.terminal = b.pole!.terminal = true;
  assert.equal(groups([a, b]).length, 1);
  assert.equal(groups([a, { ...b, operator: "CTB" }]).length, 2);
  assert.equal(groups([a, { ...b, lat: stop("c", 410).lat }]).length, 1);
});

test("explicit compass wording is direction evidence; unrelated unknown stops are not", () => {
  const a = stop("a"),
    b = stop("b", 2);
  a.name.en = b.name.en = "Road northbound";
  assert.ok(canMergePoles(a, b));
  b.name.en = "Road southbound";
  b.name.tc = "";
  assert.ok(!canMergePoles(a, b));
});

test("search and direct navigation select the requested scoped cluster, not the closest other operator", () => {
  const stops = [stop("a", 0, 0, "CTB"), stop("b", 0, 0), stop("c", 10, 0), stop("d", 15, 180)];
  assert.deepEqual(
    clusterForStop(stops, stops[1]!)!.poles.map((p) => p.stopId),
    ["b", "c", "d"],
  );
  const hits = searchStops(stops, "Test Street", stops[0]!, 20);
  assert.equal(hits.length, 2);
  assert.ok(hits.every((hit) => hit.cluster.operators.length === 1));
  for (const hit of hits)
    assert.deepEqual(
      new Set(hit.cluster.poles.map((p) => p.stopId)),
      new Set(clusterForStop(stops, hit.cluster.poles[0]!)!.poles.map((p) => p.stopId)),
    );
});

test("joint partner scope works in both directions, without a guessed heading or unrelated route", () => {
  const a = stop("a"),
    b = stop("b", 10, 0, "CTB"),
    c = stop("c", 5, 0, "CTB"),
    d = stop("d", 8, 180, "CTB");
  a.pole!.joint = b.pole!.joint = ["101:O"];
  a.pole!.jointPartners = { "101:O": ["CTB:b"] };
  b.pole!.jointPartners = { "101:O": ["KMB:a"] };
  d.pole!.jointPartners = { "101:O": ["KMB:a"] };
  c.pole!.joint = ["101:I"];
  d.pole!.joint = ["101:O"];
  // The known opposite roadside is excluded when both headings are available.
  const plan = stopPoleQueries(clusterForStop([a, b, c], a)!, [a, b, c]);
  assert.deepEqual(
    plan.map((q) => [q.pole.stopId, q.own, q.jointKeys]),
    [
      ["a", true, []],
      ["b", false, ["101:O"]],
    ],
  );
  assert.ok(
    stopPoleQueries(clusterForStop([a, b], b)!, [a, b]).some(
      (q) => q.pole.stopId === "a" && !q.own,
    ),
  );
  a.pole!.heading = 0;
  a.pole!.jointPartners = { "101:O": ["CTB:d"] };
  assert.ok(!stopPoleQueries(clusterForStop([a, d], a)!, [a, d]).some((q) => !q.own));
  a.pole!.jointPartners = { "101:O": ["CTB:b"] };
  b.lat = stop("x", 41).lat;
  assert.equal(stopPoleQueries(clusterForStop([a, b], a)!, [a, b]).length, 1);
});

test("joint key respects the published reversed 101 bounds and rejects ambiguous 110 inverses", () => {
  const key = (operator: "CTB" | "KMB", route: string, direction: "O" | "I") =>
    jointBoardingKey({ operator, kind: operator === "CTB" ? "ctb" : "kmb", route, direction });
  assert.equal(key("KMB", "101", "O"), key("CTB", "101", "I"));
  assert.notEqual(key("KMB", "101", "O"), key("CTB", "101", "O"));
  assert.equal(key("KMB", "1", "O"), null);
  assert.equal(key("CTB", "110", "O"), "110:O");
  assert.equal(key("CTB", "110", "I"), null);
});

test("published sequences produce headings; contradictory routes, sharp bends and roadside endpoints do not invent a direction", () => {
  const stops = [stop("a", 0), stop("b", 100), stop("c", 200)];
  const forward = {
    operator: "KMB" as const,
    code: "1",
    direction: "O" as const,
    stops: ["a", "b", "c"],
  };
  const evidence = buildPoleEvidence(stops, [forward]);
  assert.equal(evidence.get("KMB:b")?.heading, 0);
  assert.equal(
    evidence.get("KMB:a")?.terminal,
    undefined,
    "one roadside endpoint is not a terminus",
  );
  const reverse = { ...forward, code: "2", stops: ["c", "b", "a"] };
  assert.equal(buildPoleEvidence(stops, [forward, reverse]).get("KMB:b")?.heading, undefined);
  const bend = [stops[0]!, stops[1]!, { ...stops[2]!, lat: stops[0]!.lat, lng: 114.171 }];
  assert.equal(buildPoleEvidence(bend, [forward]).get("KMB:b")?.heading, undefined);
  stops[0]!.name.en = "Test Bus Terminus";
  assert.equal(buildPoleEvidence(stops, [forward]).get("KMB:a")?.terminal, true);
  assert.ok([...evidence.values()].every((p) => !p.sharedPoleId));
});

test("a chain has the same canonical partition from every nearby, search and direct-navigation origin", () => {
  const stops = Array.from({ length: 15 }, (_, i) =>
    stop(`p${String(i).padStart(2, "0")}`, i * 20, 0),
  );
  const all = groups(stops);
  for (const selected of stops) {
    const direct = clusterForStop(stops, selected)!;
    const nearby = clusterNearbyStops(stops, selected, { maxMeters: 1, maxClusters: 100 })[0]!;
    const expected = all.find((cluster) =>
      cluster.poles.some((p) => p.stopId === selected.stopId),
    )!;
    assert.equal(direct.id, expected.id);
    assert.equal(nearby.id, expected.id);
    assert.deepEqual(
      new Set(direct.poles.map((p) => p.stopId)),
      new Set(expected.poles.map((p) => p.stopId)),
    );
  }
});

test("a confirmed physical-pole association does not require agreeing compass headings", () => {
  const a = stop("a"),
    b = stop("b", 1, undefined, "CTB");
  a.pole!.sharedPoleId = b.pole!.sharedPoleId = "source-confirmed";
  a.name.en = "Test Street northbound";
  b.name.en = "Test Street southbound";
  assert.ok(canMergePoles(a, b));
});

test("compatible-name matching accepts operator street suffixes and interchange abbreviations, not arbitrary nearby names", () => {
  const a = stop("a"),
    b = stop("b", 1, 0, "CTB");
  a.pole!.joint = b.pole!.joint = ["101:O"];
  a.pole!.jointPartners = { "101:O": ["CTB:b"] };
  b.pole!.jointPartners = { "101:O": ["KMB:a"] };
  a.name.en = "CROSS HARBOUR TUNNEL BBI (HH506)";
  a.name.tc = "";
  b.name.en = "Cross Harbour Tunnel Bus-Bus Interchange";
  b.name.tc = "";
  assert.equal(stopPoleQueries(clusterForStop([a, b], a)!, [a, b]).length, 2);
  b.name.en = "A different stop";
  assert.equal(stopPoleQueries(clusterForStop([a, b], a)!, [a, b]).length, 1);
});

test("multiple short-working endpoints do not relabel a through roadside pole as a terminal", () => {
  const stops = [stop("a", 0), stop("b", 100), stop("c", 200)];
  const journeys = [
    { operator: "KMB" as const, code: "1", direction: "O" as const, stops: ["a", "b", "c"] },
    { operator: "KMB" as const, code: "2", direction: "O" as const, stops: ["a", "b"] },
    { operator: "KMB" as const, code: "3", direction: "O" as const, stops: ["b", "c"] },
  ];
  assert.equal(buildPoleEvidence(stops, journeys).get("KMB:b")?.terminal, undefined);
});

test("joint partners must be directly within 40m of an own chain member, not chained through another partner", () => {
  const own = [stop("a", 0, 0), stop("b", 30, 0), stop("c", 60, 0)];
  const partners = [stop("p", 90, 0, "CTB"), stop("q", 120, 0, "CTB")];
  const directory = [...own, ...partners];
  for (const pole of directory) pole.pole!.joint = ["101:O"];
  own[2]!.pole!.jointPartners = { "101:O": ["CTB:p"] };
  partners[0]!.pole!.jointPartners = { "101:O": ["KMB:c"] };
  partners[1]!.pole!.jointPartners = { "101:O": ["CTB:p"] };
  const cluster = clusterForStop(directory, own[0]!)!;
  assert.equal(cluster.poles.length, 3);
  const plan = stopPoleQueries(cluster, directory);
  assert.deepEqual(
    plan.filter((query) => !query.own).map((query) => query.pole.stopId),
    ["p"],
  );
});
