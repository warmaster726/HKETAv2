import { test } from "node:test";
import assert from "node:assert/strict";
import { canMergePoles, clusterNearbyStops, sameBoardingDirection } from "../src/geo.js";
import { routeDirectionEvidence } from "../src/poleDirection.js";
import { buildPoleEvidence, type PoleJourney } from "../src/poleEvidence.js";
import { stopPoleQueries } from "../src/stopScope.js";
import type { StopInfo } from "../src/types.js";

type Routes = NonNullable<NonNullable<StopInfo["pole"]>["routes"]>;
const route = (bounds: ("O" | "I")[], destinations = ["Airport"]) => ({ bounds, destinations });
const pole = (id: string, routes: Routes, heading?: number): StopInfo => ({
  operator: "KMB",
  stopId: id,
  name: { en: "Test Street", tc: "測試街", sc: null },
  lat: 22.3,
  lng: 114.17,
  pole: { routes, ...(heading === undefined ? {} : { heading }) },
});

test("partial shared-route overlap supplies primary direction evidence without needing every route to match", () => {
  const a = pole("a", { "KMB:1": route(["O"]), "KMB:2": route(["I"]) });
  const b = pole("b", { "KMB:1": route(["O"]), "KMB:3": route(["O"]) });
  assert.equal(routeDirectionEvidence(a, b), "same");
  assert.ok(canMergePoles(a, b), "unknown bearings do not block published matching directions");
});

test("opposite published destinations/bounds veto matching geometric headings", () => {
  const a = pole("a", { "KMB:1": route(["O"], ["Airport"]) }, 0);
  const b = pole("b", { "KMB:1": route(["I"], ["City"]) }, 0);
  assert.equal(routeDirectionEvidence(a, b), "opposite");
  assert.ok(!canMergePoles(a, b));
});

test("matching published route directions take priority over geometric estimates", () => {
  const a = pole("a", { "KMB:1": route(["O"]) }, 0);
  const b = pole("b", { "KMB:1": route(["O"]) }, 180);
  assert.ok(sameBoardingDirection(a, b));
});

test("a service calling at either pole in both directions is ignored, not an opposite-direction veto", () => {
  const a = pole("a", { "KMB:1": route(["O", "I"], ["Airport", "City"]), "KMB:2": route(["O"]) });
  const b = pole("b", { "KMB:1": route(["I"], ["City"]), "KMB:2": route(["O"]) });
  assert.equal(routeDirectionEvidence(a, b), "same");
  assert.ok(canMergePoles(a, b));
  b.pole!.routes!["KMB:2"] = route(["I"], ["City"]);
  assert.equal(routeDirectionEvidence(a, b), "opposite");
  assert.ok(!canMergePoles(a, b), "other unambiguous routes can still establish opposition");
});

test("ambiguous-only shared routes do not impose a heading requirement", () => {
  const a = pole("a", { "KMB:1": route(["O", "I"]) });
  const b = pole("b", { "KMB:1": route(["O"]) });
  assert.equal(routeDirectionEvidence(a, b), "unknown");
  assert.ok(canMergePoles(a, b));
  a.pole!.heading = 359;
  b.pole!.heading = 1;
  assert.ok(canMergePoles(a, b));
  b.pole!.heading = 180;
  assert.ok(canMergePoles(a, b), "headings are not grouping constraints");
});

test("conflicting unambiguous shared routes stay separate rather than taking a majority vote", () => {
  const a = pole("a", { "KMB:1": route(["O"]), "KMB:2": route(["O"]), "KMB:3": route(["O"]) }, 0);
  const b = pole(
    "b",
    { "KMB:1": route(["O"]), "KMB:2": route(["O"]), "KMB:3": route(["I"], ["City"]) },
    0,
  );
  assert.equal(routeDirectionEvidence(a, b), "conflict");
  assert.ok(!canMergePoles(a, b));
});

test("identical route numbers at unrelated operators are not shared route evidence", () => {
  const a = pole("a", { "KMB:1": route(["O"]) });
  const b = pole("b", { "CTB:1": route(["O"]) });
  assert.equal(routeDirectionEvidence(a, b), "unknown");
});

test("same-destination opposite bounds and different short-working termini are inconclusive, not opposition", () => {
  const a = pole("a", { "KMB:1": route(["O"]) }, 0);
  const b = pole("b", { "KMB:1": route(["I"]) }, 0);
  assert.equal(routeDirectionEvidence(a, b), "unknown");
  assert.ok(sameBoardingDirection(a, b));
  b.pole!.routes!["KMB:1"] = route(["O"], ["Short Working Terminus"]);
  assert.equal(routeDirectionEvidence(a, b), "unknown");
  assert.ok(sameBoardingDirection(a, b));
});

const named = (id: string, name: string, operator: StopInfo["operator"] = "KMB"): StopInfo => ({
  ...pole(id, {}),
  operator,
  name: { en: name, tc: "", sc: null },
});
const enrich = (stops: StopInfo[], journeys: PoleJourney[]) => {
  const evidence = buildPoleEvidence(stops, journeys);
  return stops.map((stop) => ({ ...stop, pole: evidence.get(`${stop.operator}:${stop.stopId}`) }));
};

test("the builder records both bounds at the same pole, with published destinations", () => {
  const stops = [
    named("x", "City"),
    named("a", "Test Street"),
    named("b", "Test Street"),
    named("z", "Airport"),
  ];
  const rows = enrich(stops, [
    { operator: "KMB", code: "1", direction: "O", stops: ["x", "a", "b", "z"] },
    { operator: "KMB", code: "1", direction: "I", stops: ["z", "a", "x"] },
    { operator: "KMB", code: "2", direction: "O", stops: ["x", "a", "b", "z"] },
  ]);
  const a = rows[1]!,
    b = rows[2]!;
  assert.deepEqual(a.pole!.routes!["KMB:1"]!.bounds, ["I", "O"]);
  assert.deepEqual(a.pole!.routes!["KMB:1"]!.destinations, ["AIRPORT", "CITY"]);
  assert.equal(routeDirectionEvidence(a, b), "same", "route 1 is ambiguous; route 2 decides");
});

test("circular and repeated-stop patterns cannot supply a false route-direction match", () => {
  const stops = [
    named("x", "City"),
    named("a", "Test Street"),
    named("b", "Test Street"),
    named("z", "Airport"),
  ];
  for (const ids of [
    ["x", "a", "b", "x"],
    ["x", "a", "b", "a", "z"],
  ]) {
    const rows = enrich(stops, [{ operator: "KMB", code: "1", direction: "O", stops: ids }]);
    assert.equal(rows[1]!.pole!.routes!["KMB:1"]!.ambiguous, true);
    assert.equal(routeDirectionEvidence(rows[1]!, rows[2]!), "unknown");
  }
});

test("joint-route metadata canonicalizes reversed operator bounds and retains the 40 m partner limit", () => {
  const stops = [
    named("x", "City"),
    named("a", "Test Street"),
    named("z", "Airport"),
    named("cx", "City", "CTB"),
    named("b", "Test Street", "CTB"),
    named("cz", "Airport", "CTB"),
  ];
  const rows = enrich(stops, [
    { operator: "KMB", code: "101", direction: "O", stops: ["x", "a", "z"] },
    { operator: "CTB", code: "101", direction: "I", stops: ["cx", "b", "cz"] },
  ]);
  const a = rows[1]!,
    b = rows[4]!;
  assert.equal(routeDirectionEvidence(a, b), "same");
  b.lat = a.lat + 39.9 / 111195;
  const cluster = clusterNearbyStops([a, b], a, { maxClusters: 10 }).find(
    (c) => c.operators[0] === "KMB",
  )!;
  assert.equal(stopPoleQueries(cluster, [a, b]).length, 2);
  b.lat = a.lat + 40.1 / 111195;
  assert.equal(stopPoleQueries(cluster, [a, b]).length, 1);
});

test("compatible poles merge without a chain of nearby neighbours", () => {
  const a = pole("a", { "KMB:1": route(["O"]) }),
    b = pole("b", { "KMB:1": route(["O"]) }),
    c = pole("c", { "KMB:1": route(["O"]) });
  b.lat += 10 / 111195;
  c.lat += 20 / 111195;
  assert.equal(clusterNearbyStops([a, b, c], a, { maxClusters: 10 }).length, 1);
  c.lat = a.lat + 40.1 / 111195;
  assert.equal(
    clusterNearbyStops([a, b, c], a, { maxClusters: 10 }).length,
    1,
    "middle pole connects the endpoints",
  );
  c.lat = a.lat + 60 / 111195;
  assert.equal(
    clusterNearbyStops([a, b, c], a, { maxClusters: 10 }).length,
    1,
    "a 50m gap is not a grouping barrier",
  );
  // An isolated location is also allowed when its full name and route evidence qualify.
  b.lat = a.lat + 55 / 111195;
  c.lat = a.lat + 1 / 111195;
  assert.equal(clusterNearbyStops([a, b, c], a, { maxClusters: 10 }).length, 1);
});

test("the builder prefers a published journey destination over the last stop display name", () => {
  const stops = [named("x", "City"), named("a", "Test Street"), named("z", "Airport Platform 2")];
  const rows = enrich(stops, [
    {
      operator: "KMB",
      code: "1",
      direction: "O",
      stops: ["x", "a", "z"],
      destination: { en: "Airport", tc: "機場", sc: null },
    },
  ]);
  assert.deepEqual(rows[1]!.pole!.routes!["KMB:1"]!.destinations, ["AIRPORT", "機場"]);
});

test("legacy grouping-radius options no longer restrict compatible membership", () => {
  const a = pole("a", { "KMB:1": route(["O"]) }),
    b = pole("b", { "KMB:1": route(["O"]) });
  b.lat += 55 / 111195;
  assert.equal(
    clusterNearbyStops([a, b], a, { withinM: 1, sameNameM: 1, maxClusters: 10 }).length,
    1,
  );
});

test("partner scope compares the matching joint services, not an unrelated opposite service at a mixed-direction pole", () => {
  const a = pole("a", { "joint:101": route(["O"]), "joint:112": route(["O"]) });
  const b = {
    ...pole("b", { "joint:101": route(["O"]), "joint:112": route(["I"], ["City"]) }),
    operator: "CTB" as const,
  };
  a.pole!.joint = ["101:O", "112:O"];
  b.pole!.joint = ["101:O", "112:I"];
  a.pole!.jointPartners = { "101:O": ["CTB:b"] };
  b.pole!.jointPartners = { "101:O": ["KMB:a"] };
  const cluster = clusterNearbyStops([a, b], a, { maxClusters: 10 }).find(
    (c) => c.operators[0] === "KMB",
  )!;
  const partner = stopPoleQueries(cluster, [a, b]).find((q) => !q.own);
  assert.deepEqual(partner?.jointKeys, ["101:O"]);
});
