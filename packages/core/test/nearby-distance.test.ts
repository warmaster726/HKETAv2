import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clusterForStop,
  clusterNearbyStops,
  haversineMeters,
  limitNearbyClusters,
  type StopCluster,
} from "../src/geo.js";
import { searchStops } from "../src/search.js";
import type { StopInfo } from "../src/types.js";

const origin = { lat: 22.3, lng: 114.17 };

/** A stop `metres` north of the origin. Distinct names, so poles never group together. */
const stopAt = (stopId: string, metres: number, en = `Stop ${stopId}`): StopInfo => ({
  operator: "KMB",
  stopId,
  name: { en, tc: "", sc: null },
  lat: origin.lat + metres / 111_195,
  lng: origin.lng,
});

const nearStops = (count: number, stepM: number, id = "s") =>
  Array.from({ length: count }, (_, i) => stopAt(`${id}${i}`, i * stepM));

/* ------------------------------------------------------------ clusterForStop */

/*
 * The stop detail header prints a cluster's `distanceM` as how far away the stop is, so
 * it has to be measured from the rider. Projecting from the selected stop instead put
 * that pole at 0 m and every other pole at its distance from it — the opened stop always
 * looked like it was at the rider's feet.
 */
test("clusterForStop with an origin measures every pole from the rider, not the stop", () => {
  const a = stopAt("a", 1_000, "Shared Road");
  const b = stopAt("b", 1_020, "Shared Road");
  const stops = [a, b];

  const cluster = clusterForStop(stops, b, origin)!;
  assert.equal(cluster.poles.length, 2, "both poles of the kerb are in the cluster");
  assert.ok(
    Math.abs(cluster.distanceM - haversineMeters(origin, a)) < 1,
    `distance is the nearest pole from the rider, got ${cluster.distanceM}`,
  );
  assert.ok(cluster.distanceM > 900, "not the 0 m a self-projection reports");
  assert.deepEqual(
    cluster.poles.map((p) => p.stopId),
    ["a", "b"],
    "poles are ordered by distance from the rider",
  );
  assert.ok(
    cluster.poles.every((p) => Math.abs(p.distanceM - haversineMeters(origin, p)) < 1),
    "pole distances are from the rider too, not from the selected pole",
  );

  // The old self-relative projection is still there for callers that only need the scope.
  const selfRelative = clusterForStop(stops, b)!;
  assert.equal(selfRelative.distanceM, 0, "without an origin the selected pole is at 0 m");
  assert.deepEqual(
    new Set(selfRelative.poles.map((p) => p.stopId)),
    new Set(cluster.poles.map((p) => p.stopId)),
    "the group itself does not depend on the origin",
  );
});

/* ------------------------------------------------------- variable nearby count */

/*
 * The nearby list used to cut at a fixed count even when the ninth, tenth… stops were
 * metres beyond the eighth. Past the baseline it now extends while the next stop is
 * still the same walk, and stops at the first notable jump in distance.
 */
test("nearby list extends past the baseline count while distances stay close", () => {
  const clusters = clusterNearbyStops(nearStops(14, 20), origin, {
    maxMeters: 500,
    maxClusters: 8,
    hardMaxClusters: 20,
  });
  assert.equal(clusters.length, 14, "every stop within the close run is shown, not just eight");
  assert.ok(
    clusters.every((c, i) => i === 0 || c.distanceM >= clusters[i - 1]!.distanceM),
    "still nearest first",
  );
});

test("nearby list stops at a notable jump in distance past the baseline", () => {
  const stops = [...nearStops(8, 20, "a"), stopAt("b8", 300), stopAt("b9", 320)];
  const clusters = clusterNearbyStops(stops, origin, {
    maxMeters: 500,
    maxClusters: 8,
    hardMaxClusters: 20,
  });
  assert.equal(clusters.length, 8, "the stop 160 m beyond the eighth is not shown");
});

test("nearby extension keeps the original 500 m radius — it only ever extends the count", () => {
  // The app's original limits: 500 m radius, baseline eight. Stops every 30 m out to
  // 570 m, so seventeen fall inside the radius and four fall outside it. The variable
  // count may show the seventeen (every step is small), but never one past 500 m.
  const clusters = clusterNearbyStops(nearStops(20, 30), origin, {
    maxMeters: 500,
    maxClusters: 8,
    hardMaxClusters: 20,
  });
  assert.equal(clusters.length, 17, "all seventeen stops inside the original radius");
  assert.ok(
    clusters.every((c) => c.distanceM <= 500),
    "no stop beyond the original radius, however small its step from the previous one",
  );
});

test("nearby extension is bounded by the hard ceiling where every step is small", () => {
  const clusters = clusterNearbyStops(nearStops(30, 10), origin, {
    maxMeters: 500,
    maxClusters: 8,
    hardMaxClusters: 20,
  });
  assert.equal(clusters.length, 20);
});

test("without a hard ceiling the baseline count remains a hard slice", () => {
  const clusters = clusterNearbyStops(nearStops(14, 20), origin, {
    maxMeters: 500,
    maxClusters: 8,
  });
  assert.equal(clusters.length, 8, "existing callers keep the exact count they asked for");
});

test("limitNearbyClusters applies the same cut to an already-sorted list", () => {
  const cluster = (distanceM: number): StopCluster =>
    ({
      id: `KMB:${distanceM}`,
      name: { en: "", tc: "", sc: null },
      lat: 0,
      lng: 0,
      distanceM,
      members: [],
      poles: [],
      operators: ["KMB"],
    }) as StopCluster;
  const sorted = [0, 10, 20, 30, 40, 50, 60, 70, 80, 400].map(cluster);
  assert.deepEqual(
    limitNearbyClusters(sorted, { maxClusters: 8, hardMaxClusters: 20 }).map((c) => c.distanceM),
    [0, 10, 20, 30, 40, 50, 60, 70, 80],
    "the 400 m cluster is past a notable jump from the 80 m one",
  );
  assert.deepEqual(
    limitNearbyClusters(sorted, { maxClusters: 8 }).map((c) => c.distanceM),
    [0, 10, 20, 30, 40, 50, 60, 70],
    "no ceiling, no extension",
  );
  assert.deepEqual(
    limitNearbyClusters(sorted, { maxClusters: 0, hardMaxClusters: 20 }),
    [],
    "a zero baseline shows nothing, ceiling or not",
  );
});

/* ------------------------------------------------------------- search ordering */

/*
 * Search used to rank by name score first and distance only inside one score, so an
 * exact namesake across the harbour outranked a stop the rider could walk to. Stops in
 * search are now sorted by distance first; the score only breaks ties.
 */
test("searchStops puts the nearest matching stop first, ahead of a better name match", () => {
  const near = stopAt("near", 100, "Man Central Street");
  const far = stopAt("far", 5_000, "Central");
  const hits = searchStops([far, near], "central", origin, 12);
  assert.deepEqual(
    hits.map((h) => h.cluster.poles[0]?.stopId),
    ["near", "far"],
    "the walkable substring match leads the exact match 5 km away",
  );
  assert.ok(hits[0]!.cluster.distanceM < hits[1]!.cluster.distanceM);
});

test("searchStops selects nearest matches for the rows it has, not the best names anywhere", () => {
  // Fifteen exact "Central" stops far away would fill a score-first list of five and
  // crowd the one match the rider can actually walk to out of it entirely.
  const farExact = Array.from({ length: 15 }, (_, i) =>
    stopAt(`far${i}`, 5_000 + i * 100, `Central ${i}`),
  );
  const near = stopAt("near", 100, "Man Central Street");
  const hits = searchStops([...farExact, near], "central", origin, 5);
  assert.equal(hits.length, 5);
  assert.equal(hits[0]!.cluster.poles[0]?.stopId, "near", "the near match makes the cut, first");
});

test("searchStops breaks a distance tie by name score", () => {
  const exact = stopAt("exact", 100, "Central");
  const prefix = stopAt("prefix", 100, "Central Ferry Piers");
  const hits = searchStops([prefix, exact], "central", origin, 12);
  assert.deepEqual(
    hits.map((h) => h.cluster.poles[0]?.stopId),
    ["exact", "prefix"],
    "at the same distance the exact name still leads",
  );
});

test("searchStops measures a hit cluster's distance from the rider", () => {
  const a = stopAt("a", 1_000, "Shared Road");
  const b = stopAt("b", 1_020, "Shared Road");
  const hits = searchStops([a, b], "shared road", origin, 12);
  assert.equal(hits.length, 1, "one row for the kerb");
  assert.ok(hits[0]!.cluster.distanceM > 900, "not measured from the stop itself");
  assert.equal(
    hits[0]!.cluster.distanceM,
    hits[0]!.cluster.poles[0]!.distanceM,
    "the row's distance is its nearest pole's distance from the rider",
  );
});

test("searchStops returns shown stops in ascending distance", () => {
  const stops = [
    stopAt("far", 2_000, "Central Road"),
    stopAt("mid", 500, "Central Street"),
    stopAt("near", 50, "Central Avenue"),
  ];
  const hits = searchStops(stops, "central", origin, 12);
  assert.equal(hits.length, 3);
  assert.ok(
    hits.every((h, i) => i === 0 || h.cluster.distanceM >= hits[i - 1]!.cluster.distanceM),
    "distance first, top to bottom",
  );
});
