import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  boardingHeading,
  canMergePoles,
  clusterForStop,
  clusterNearbyStops,
  compatibleGroupingNames,
  compatibleStopNames,
  compatiblePoleEvidence,
} from "../src/geo.js";
import { stopPoleQueries, JOINT_PARTNER_WITHIN_M } from "../src/stopScope.js";
import type { StopInfo } from "../src/types.js";

const route = (bound: "O" | "I", dest = "Airport") => ({ bounds: [bound], destinations: [dest] });
const pole = (id: string, north: number, heading?: number): StopInfo => ({
  operator: "KMB",
  stopId: id,
  name: { en: "Test Street", tc: "測試街", sc: null },
  lat: 22.3 + north / 111195,
  lng: 114.17,
  pole: { ...(heading === undefined ? {} : { heading }) },
});
const groups = (stops: readonly StopInfo[]) =>
  clusterNearbyStops(stops, stops[0]!, { maxClusters: 100, maxMeters: 1e8 });
const ids = (stops: readonly StopInfo[]) =>
  groups(stops)
    .map((c) =>
      c.poles
        .map((p) => p.stopId)
        .sort()
        .join(","),
    )
    .sort();

test("matching full names merge across arbitrary distance without a connecting chain", () => {
  const stops = [pole("a", 0), pole("b", 5000), pole("c", 20000)];
  assert.deepEqual(ids(stops), ["a,b,c"]);
  assert.ok(canMergePoles(stops[0]!, stops[2]!));
});

test("unknown, opposite and conflicting geometric headings are not grouping constraints", () => {
  const stops = [pole("a", 0), pole("b", 1, 0), pole("c", 2, 180), pole("d", 3, 90)];
  assert.deepEqual(ids(stops), ["a,b,c,d"]);
  assert.equal(boardingHeading(groups(stops)[0]!.poles.find((p) => p.stopId === "a")!), undefined);
});

test("shared-line opposition and conflicting published directions still veto grouping", () => {
  const a = pole("a", 0, 0),
    b = pole("b", 1, 0);
  a.pole!.routes = { "KMB:1": route("O") };
  b.pole!.routes = { "KMB:1": route("I", "City") };
  assert.ok(!canMergePoles(a, b));
  a.pole!.routes["KMB:2"] = b.pole!.routes["KMB:2"] = route("O");
  assert.ok(!canMergePoles(a, b));
});

test("matching published directions remain compatible regardless of heading or separation", () => {
  const a = pole("a", 0, 0),
    b = pole("b", 10000, 180);
  a.pole!.routes = b.pole!.routes = { "KMB:1": route("O") };
  assert.ok(canMergePoles(a, b));
});

test("ambiguous, inconclusive, disjoint and missing route lists do not require headings", () => {
  for (const type of ["ambiguous", "shortwork", "disjoint", "missing"]) {
    const a = pole("a", 0),
      b = pole("b", 1000, 180);
    if (type === "ambiguous") {
      a.pole!.routes = { "KMB:1": { bounds: ["O", "I"], destinations: ["Airport", "City"] } };
      b.pole!.routes = { "KMB:1": route("O") };
    }
    if (type === "shortwork") {
      a.pole!.routes = { "KMB:1": route("O", "Short Work") };
      b.pole!.routes = { "KMB:1": route("O") };
    }
    if (type === "disjoint") {
      a.pole!.routes = { "KMB:1": route("O") };
      b.pole!.routes = { "KMB:2": route("O") };
    }
    assert.ok(canMergePoles(a, b), type);
  }
});

test("every pair is checked so an unrelated-line pole cannot bridge published opposition", () => {
  const stops = [pole("a", 0), pole("b", 3000), pole("c", 6000)];
  stops[0]!.pole!.routes = { "KMB:1": route("O") };
  stops[1]!.pole!.routes = { "KMB:2": route("O") };
  stops[2]!.pole!.routes = { "KMB:1": route("I", "City") };
  assert.equal(groups(stops).length, 2);
  for (const group of groups(stops))
    for (const a of group.poles)
      for (const b of group.poles) assert.ok(compatiblePoleEvidence(a, b));
});

test("full-location names ignore pole codes, case, punctuation and interchange abbreviations", () => {
  const a = pole("a", 0),
    b = pole("b", 5000);
  a.name = { en: "Example BBI (WT211)", tc: "", sc: null };
  b.name = { en: "EXAMPLE Bus-Bus Interchange (WT214)", tc: "", sc: null };
  assert.ok(compatibleGroupingNames(a, b));
  assert.ok(canMergePoles(a, b));
});

test("a shared road prefix cannot merge distinct named landmarks", () => {
  const a = pole("a", 0),
    b = pole("b", 5);
  a.name = { en: "Clear Water Bay Road, near School", tc: "清水灣道，近學校", sc: null };
  b.name = { en: "Clear Water Bay Road, near Market", tc: "清水灣道，近街市", sc: null };
  assert.ok(compatibleStopNames(a, b), "legacy local partner-feed alias matching is separate");
  assert.ok(!compatibleGroupingNames(a, b));
  assert.equal(groups([a, b]).length, 2);
});

test("full-name matching requires all pairs, not a chain of aliases across languages", () => {
  const stops = [pole("a", 0), pole("b", 1), pole("c", 2)];
  stops[0]!.name = { en: "One", tc: "第一", sc: null };
  stops[1]!.name = { en: "One", tc: "第二", sc: null };
  stops[2]!.name = { en: "Other", tc: "第二", sc: null };
  assert.equal(groups(stops).length, 2);
});

test("operators and stop kinds stay separate without explicit physical-pole confirmation", () => {
  const a = pole("a", 0),
    b = pole("b", 0);
  b.operator = "CTB";
  assert.ok(!canMergePoles(a, b));
  a.pole!.sharedPoleId = b.pole!.sharedPoleId = "confirmed";
  assert.ok(canMergePoles(a, b));
  b.name = { en: "Other physical-pole label", tc: "其他標示", sc: null };
  b.lat += 0.1;
  assert.equal(
    groups([a, b]).length,
    1,
    "the non-spatial index includes explicit shared physical poles",
  );
  b.operator = "GMB";
  assert.ok(!canMergePoles(a, b));
});

test("confirmed terminal platforms retain the same-operator published-direction exception", () => {
  const a = pole("a", 0),
    b = pole("b", 10000);
  a.pole!.routes = { "KMB:1": route("O") };
  b.pole!.routes = { "KMB:1": route("I", "City") };
  a.pole!.terminal = b.pole!.terminal = true;
  assert.ok(canMergePoles(a, b));
  b.operator = "CTB";
  a.pole!.sharedPoleId = b.pole!.sharedPoleId = "confirmed";
  assert.ok(!canMergePoles(a, b));
});

test("the twelve-pole cap preserves every member and retains the largest size profile", () => {
  const stops = Array.from({ length: 13 }, (_, i) => pole(String(i).padStart(2, "0"), i * 1000));
  assert.deepEqual(
    groups(stops)
      .map((c) => c.poles.length)
      .sort((a, b) => b - a),
    [12, 1],
  );
  assert.equal(new Set(groups(stops).flatMap((c) => c.poles.map((p) => p.stopId))).size, 13);
});

test("nearby radius filters groups, not individual members of a qualifying canonical group", () => {
  const stops = [pole("a", 0), pole("b", 10000)];
  const near = clusterNearbyStops(stops, stops[0]!, {
    maxMeters: 10,
    maxClusters: 100,
    withinM: 1,
    sameNameM: 1,
  });
  assert.equal(near.length, 1);
  assert.equal(near[0]!.poles.length, 2);
  assert.equal(clusterNearbyStops(stops, { lat: 0, lng: 0 }, { maxMeters: 10 }).length, 0);
});

test("grouping stays canonical across input order, navigation and partial search pools", () => {
  const stops = [pole("a", 0), pole("b", 3000, 180), pole("c", 6000)];
  assert.deepEqual(ids(stops), ids([...stops].reverse()));
  const partial = clusterNearbyStops(stops, stops[1]!, { pool: [stops[1]!], maxClusters: 10 });
  assert.equal(partial[0]!.poles.length, 3);
  assert.equal(clusterForStop(stops, stops[2]!)!.id, partial[0]!.id);
});

test("joint-route partner feeds retain their separate direct 40m radius", () => {
  assert.equal(JOINT_PARTNER_WITHIN_M, 40);
  const a = pole("a", 0),
    b = pole("b", 39.9),
    c = pole("c", 40.1);
  b.operator = c.operator = "CTB";
  a.pole!.joint = b.pole!.joint = c.pole!.joint = ["101:O"];
  a.pole!.jointPartners = { "101:O": ["CTB:b"] };
  b.pole!.jointPartners = { "101:O": ["KMB:a"] };
  const directory = [a, b, c],
    cluster = clusterForStop(directory, a)!;
  assert.deepEqual(
    stopPoleQueries(cluster, directory)
      .filter((q) => !q.own)
      .map((q) => q.pole.stopId),
    ["b"],
  );
});

test("WT211, WT213, WT214 and WT215 now form one canonical KMB group", () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../../data/stops.index.json", import.meta.url), "utf8"),
  );
  const directory: StopInfo[] = raw.stops.map((s: any) => ({
    operator: s.o,
    stopId: s.id,
    name: { en: s.n[0], tc: s.n[1], sc: s.n[2] },
    lat: s.lat,
    lng: s.lng,
    pole: s.p,
  }));
  const codes = ["WT211", "WT213", "WT214", "WT215"];
  for (const code of codes) {
    const target = directory.find(
      (s) => s.operator === "KMB" && s.name.en.includes("(" + code + ")"),
    )!;
    assert.deepEqual(
      clusterForStop(directory, target)!
        .poles.map((p) => p.name.en.match(/\((WT\d+)\)/)![1])
        .sort(),
      codes,
    );
  }
});
