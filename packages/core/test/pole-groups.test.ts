import { test } from "node:test";
import assert from "node:assert/strict";
import { optimalPoleGroups } from "../src/poleGroups.js";
import {
  clusterNearbyStops,
  clusterForStop,
  haversineMeters,
  compatiblePoleEvidence,
} from "../src/geo.js";
import { searchStops } from "../src/search.js";
import type { StopInfo } from "../src/types.js";

const stop = (id: string, north: number, east = 0, heading = 0): StopInfo => ({
  operator: "KMB",
  stopId: id,
  name: { en: "Test Road", tc: "測試路", sc: null },
  lat: 22.3 + north / 111195,
  lng: 114.17 + east / (111195 * Math.cos((22.3 * Math.PI) / 180)),
  pole: { heading },
});
const groups = (stops: StopInfo[]) =>
  clusterNearbyStops(stops, stops[0]!, { maxMeters: 1000, maxClusters: 100 });
const ids = (clusters: ReturnType<typeof groups>) =>
  clusters
    .map((c) =>
      c.poles
        .map((p) => p.stopId)
        .sort()
        .join(","),
    )
    .sort();

test("a connected 40m chain forms the largest group even when endpoints are farther apart", () => {
  const stops = [stop("a", 30), stop("b", 60), stop("c", 0), stop("d", 90)];
  const actual = groups(stops);
  assert.deepEqual(ids(actual), ["a,b,c,d"]);
  assert.ok(haversineMeters(stops[2]!, stops[3]!) > 40);
  for (const cluster of actual)
    for (const a of cluster.poles)
      for (const b of cluster.poles) assert.ok(compatiblePoleEvidence(a, b));
});

test("equal-size-profile partitions prefer closer poles when non-distance incompatibility prevents a larger group", () => {
  const stops = [stop("a", 0, 0), stop("b", 35, 0), stop("c", 0, 25), stop("d", 35, 25)];
  const graph = [new Set([1, 2]), new Set([0, 3]), new Set([0, 3]), new Set([1, 2])];
  const partition = optimalPoleGroups(stops, graph, 12, haversineMeters);
  assert.deepEqual(
    partition
      .map((group) =>
        group
          .map((p) => p.stopId)
          .sort()
          .join(","),
      )
      .sort(),
    ["a,c", "b,d"],
  );
});

test("operators stay separate while headings do not restrict a qualifying subset", () => {
  const stops = [
    stop("a", 0),
    stop("b", 5),
    stop("c", 8, 0, 180),
    { ...stop("d", 10), operator: "CTB" as const },
  ];
  assert.deepEqual(ids(groups(stops)), ["a,b,c", "d"]);
});

test("optimal partial groups are canonical across input order, nearby, search and direct navigation", () => {
  const stops = [stop("a", 30), stop("b", 60), stop("c", 0), stop("d", 90)];
  const expected = ids(groups(stops));
  assert.deepEqual(ids(groups([...stops].reverse())), expected);
  const hits = searchStops(stops, "Test Road", stops[0]!, 20);
  assert.deepEqual(ids(hits.map((hit) => hit.cluster)), expected);
  for (const selected of stops) {
    const direct = clusterForStop(stops, selected)!;
    const nearby = clusterNearbyStops(stops, selected, { maxMeters: 1, maxClusters: 100 })[0]!;
    assert.equal(direct.id, nearby.id);
    assert.deepEqual(
      new Set(direct.poles.map((p) => p.stopId)),
      new Set(nearby.poles.map((p) => p.stopId)),
    );
  }
});

/** Independent exhaustive assignment oracle (not the implementation's subset recurrence). */
function oracle(
  graph: readonly ReadonlySet<number>[],
  capacity: number,
  distance: (a: number, b: number) => number,
  links: readonly ReadonlySet<number>[] = graph,
): { sizes: number[]; cost: number } {
  let best: { sizes: number[]; cost: number } | undefined;
  const buckets: number[][] = [];
  const visit = (vertex: number, cost: number): void => {
    if (vertex === graph.length) {
      for (const bucket of buckets) {
        const reachable = new Set([bucket[0]!]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const a of bucket)
            for (const b of bucket)
              if (reachable.has(a) && links[a]!.has(b) && !reachable.has(b)) {
                reachable.add(b);
                changed = true;
              }
        }
        if (reachable.size !== bucket.length) return;
      }
      const sizes = buckets.map((bucket) => bucket.length).sort((a, b) => b - a);
      let order = 0;
      if (best)
        for (let i = 0; i < Math.max(sizes.length, best.sizes.length); i++) {
          order = (sizes[i] ?? 0) - (best.sizes[i] ?? 0);
          if (order) break;
        }
      if (!best || order > 0 || (order === 0 && cost < best.cost)) best = { sizes, cost };
      return;
    }
    for (const bucket of buckets)
      if (bucket.length < capacity && bucket.every((other) => graph[vertex]!.has(other))) {
        const extra = bucket.reduce((sum, other) => sum + distance(vertex, other), 0);
        bucket.push(vertex);
        visit(vertex + 1, cost + extra);
        bucket.pop();
      }
    buckets.push([vertex]);
    visit(vertex + 1, cost);
    buckets.pop();
  };
  visit(0, 0);
  return best!;
}

test("optimizer matches an independent largest-cluster and distance oracle for every five-pole compatibility graph", () => {
  const stops = Array.from({ length: 5 }, (_, i) => stop(String(i), i * 5));
  const pairs = stops.flatMap((_, a) => stops.flatMap((_, b) => (b > a ? [[a, b] as const] : [])));
  const distance = (a: number, b: number) => Math.abs(a - b) + ((a + b) % 3) / 10;
  for (let edges = 0; edges < 1 << pairs.length; edges++)
    for (const capacity of [3, 5]) {
      const graph = stops.map(() => new Set<number>());
      pairs.forEach(([a, b], bit) => {
        if (edges & (1 << bit)) {
          graph[a]!.add(b);
          graph[b]!.add(a);
        }
      });
      const expected = oracle(graph, capacity, distance);
      const actual = optimalPoleGroups(stops, graph, capacity, (a, b) =>
        distance(Number(a.stopId), Number(b.stopId)),
      );
      const cost = actual.reduce(
        (sum, group) =>
          sum +
          group.reduce(
            (subtotal, a, i) =>
              subtotal +
              group
                .slice(i + 1)
                .reduce((n, b) => n + distance(Number(a.stopId), Number(b.stopId)), 0),
            0,
          ),
        0,
      );
      assert.deepEqual(
        actual.map((group) => group.length).sort((a, b) => b - a),
        expected.sizes,
        `size profile: graph ${edges}, cap ${capacity}`,
      );
      assert.ok(Math.abs(cost - expected.cost) < 1e-6, `distance: graph ${edges}, cap ${capacity}`);
      assert.equal(
        new Set(actual.flat().map((p) => p.stopId)).size,
        5,
        "all poles preserved exactly once",
      );
      for (const group of actual)
        for (const a of group)
          for (const b of group) {
            if (a !== b) assert.ok(graph[Number(a.stopId)]!.has(Number(b.stopId)));
          }
    }
});

test("largest clusters take priority over fewer rows when non-distance compatibility restricts groups", () => {
  const stops = Array.from({ length: 6 }, (_, i) => stop(String(i), i));
  const graph = [
    new Set([1, 2, 3]),
    new Set([0, 2, 4]),
    new Set([0, 1, 5]),
    new Set([0]),
    new Set([1]),
    new Set([2]),
  ];
  const actual = optimalPoleGroups(stops, graph, 12, haversineMeters);
  assert.deepEqual(
    actual.map((group) => group.map((p) => p.stopId).join(",")),
    ["0,1,2", "3", "4", "5"],
  );
});

test("a largest valid cluster is found even when it does not contain the first pole", () => {
  const stops = Array.from({ length: 5 }, (_, i) => stop(String(i), i));
  const graph = stops.map(
    (_, i) => new Set(stops.flatMap((_, j) => (i > 0 && j > 0 && i !== j ? [j] : []))),
  );
  assert.deepEqual(
    optimalPoleGroups(stops, graph, 12, haversineMeters)
      .map((c) => c.length)
      .sort((a, b) => b - a),
    [4, 1],
  );
});

test("connected-subset optimizer matches the independent oracle across all five-pole compatibility graphs", () => {
  const stops = Array.from({ length: 5 }, (_, i) => stop(String(i), i * 5));
  const pairs = stops.flatMap((_, a) => stops.flatMap((_, b) => (b > a ? [[a, b] as const] : [])));
  const distance = (a: number, b: number) => Math.abs(a - b) + ((a + b) % 3) / 10;
  for (let edges = 0; edges < 1 << pairs.length; edges++)
    for (const capacity of [3, 5])
      for (const wrap of [false, true]) {
        const graph = stops.map(() => new Set<number>());
        pairs.forEach(([a, b], bit) => {
          if (edges & (1 << bit)) {
            graph[a]!.add(b);
            graph[b]!.add(a);
          }
        });
        const links = graph.map(
          (row, i) =>
            new Set(
              [...row].filter((j) => Math.abs(i - j) === 1 || (wrap && Math.abs(i - j) === 4)),
            ),
        );
        const expected = oracle(graph, capacity, distance, links);
        const actual = optimalPoleGroups(
          stops,
          graph,
          capacity,
          (a, b) => distance(Number(a.stopId), Number(b.stopId)),
          links,
        );
        const cost = actual.reduce(
          (sum, group) =>
            sum +
            group.reduce(
              (subtotal, a, i) =>
                subtotal +
                group
                  .slice(i + 1)
                  .reduce((n, b) => n + distance(Number(a.stopId), Number(b.stopId)), 0),
              0,
            ),
          0,
        );
        assert.deepEqual(
          actual.map((group) => group.length).sort((a, b) => b - a),
          expected.sizes,
          `connected sizes: graph ${edges}, cap ${capacity}`,
        );
        assert.ok(
          Math.abs(cost - expected.cost) < 1e-6,
          `connected distance: graph ${edges}, cap ${capacity}`,
        );
        assert.equal(new Set(actual.flat().map((p) => p.stopId)).size, 5);
      }
});

test("differing geometric headings no longer split otherwise compatible poles", () => {
  const stops = [stop("a", 0, 0, 0), stop("b", 30, 0, 30), stop("c", 60, 0, 60)];
  const actual = groups(stops);
  assert.equal(actual.length, 1);
  assert.equal(actual[0]!.poles.length, 3);
  for (const group of actual)
    for (const a of group.poles)
      for (const b of group.poles) assert.ok(compatiblePoleEvidence(a, b));
});

test("a distance chain cannot dilute the compatible-name requirement between its endpoints", () => {
  const stops = [stop("a", 0), stop("b", 30), stop("c", 60)];
  stops[0]!.name = { en: "One Road", tc: "第一路", sc: null };
  stops[1]!.name = { en: "One Road", tc: "第二路", sc: null };
  stops[2]!.name = { en: "Other Road", tc: "第二路", sc: null };
  assert.equal(groups(stops).length, 2);
});

test("an opposite geometric heading and a distance gap are no longer barriers", () => {
  const stops = [stop("a", 0), stop("b", 30, 0, 180), stop("c", 60)];
  assert.equal(groups(stops).length, 1);
});

test("an opposing shared route between distant endpoints still vetoes a chained group", () => {
  const stops = [stop("a", 0), stop("b", 30), stop("c", 60)];
  const route = (bound: "O" | "I", dest: string) => ({ bounds: [bound], destinations: [dest] });
  stops[0]!.pole!.routes = { "KMB:1": route("O", "Town"), "KMB:3": route("O", "Airport") };
  stops[1]!.pole!.routes = { "KMB:1": route("O", "Town"), "KMB:2": route("O", "City") };
  stops[2]!.pole!.routes = { "KMB:2": route("O", "City"), "KMB:3": route("I", "Other") };
  assert.equal(groups(stops).length, 2);
});

test("a group cannot use a distance bridge that belongs to another group", () => {
  const stops = Array.from({ length: 3 }, (_, i) => stop(String(i), i));
  const graph = [new Set([1, 2]), new Set([0, 2]), new Set([0, 1])];
  const links = [new Set([2]), new Set([2]), new Set([0, 1])];
  const actual = optimalPoleGroups(
    stops,
    graph,
    2,
    (a, b) => (Number(a.stopId) < 2 && Number(b.stopId) < 2 ? 1 : 100),
    links,
  );
  assert.ok(
    !actual.some(
      (group) => group.some((p) => p.stopId === "0") && group.some((p) => p.stopId === "1"),
    ),
  );
  assert.equal(actual.flat().length, 3);
});

test("disconnected partial candidates are still considered when a later pole can connect them", () => {
  const stops = Array.from({ length: 4 }, (_, i) => stop(String(i), i));
  const graph = [new Set([1, 2]), new Set([0, 2]), new Set([0, 1]), new Set<number>()];
  const links = [new Set([2]), new Set([2]), new Set([0, 1]), new Set<number>()];
  const actual = optimalPoleGroups(stops, graph, 12, haversineMeters, links);
  assert.deepEqual(
    actual.map((group) => group.map((p) => p.stopId)),
    [["0", "1", "2"], ["3"]],
  );
});

test("streamed cost bounds preserve the exact oracle on larger complete graphs and uneven capacities", () => {
  const stops = Array.from({ length: 7 }, (_, i) => stop(String(i), i));
  const graph = stops.map((_, i) => new Set(stops.flatMap((_, j) => (i === j ? [] : [j]))));
  for (let seed = 1; seed <= 20; seed++)
    for (const capacity of [3, 4, 6]) {
      const distance = (a: number, b: number) =>
        a === b ? 0 : 1 + ((Math.min(a, b) * 31 + Math.max(a, b) * 17 + seed * 13) % 43);
      const expected = oracle(graph, capacity, distance);
      const actual = optimalPoleGroups(stops, graph, capacity, (a, b) =>
        distance(Number(a.stopId), Number(b.stopId)),
      );
      const cost = actual.reduce(
        (sum, group) =>
          sum +
          group.reduce(
            (n, a, i) =>
              n +
              group
                .slice(i + 1)
                .reduce((m, b) => m + distance(Number(a.stopId), Number(b.stopId)), 0),
            0,
          ),
        0,
      );
      assert.deepEqual(
        actual.map((group) => group.length).sort((a, b) => b - a),
        expected.sizes,
      );
      assert.equal(cost, expected.cost, `seed ${seed}, capacity ${capacity}`);
    }
});
