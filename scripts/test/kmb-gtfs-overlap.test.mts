import { test } from "node:test";
import assert from "node:assert/strict";
import type { Arrival, Operator, RawRouteRow, RouteEntry } from "../../packages/core/src/index.ts";
import {
  findKmbGtfsOverlaps,
  findKmbRuntimeUnresolvedDuplicates,
  kmbGtfsOverlapTargets,
  shardKmbGtfsOverlapTargets,
} from "../lib/kmb-gtfs-overlap.mts";

const raw = (
  code: string,
  dir: "O" | "I",
  serviceType: number,
  operator: Operator = "KMB",
): RawRouteRow => ({
  o: operator,
  code,
  dir,
  st: serviceType,
  orig: ["Origin", "起點", "起点"],
  dest: ["Terminal", "終點", "终点"],
});

test("targets only KMB bounds with multiple service types", () => {
  const targets = kmbGtfsOverlapTargets([
    raw("80", "O", 1),
    raw("80", "O", 2),
    raw("80", "I", 1),
    raw("A31", "O", 1, "LWB"),
    raw("1", "O", 1),
    raw("1", "I", 1),
  ]);
  assert.deepEqual(targets.multiPatternBounds, ["80:O"]);
  assert.deepEqual(targets.routeTypes, [
    { route: "80", serviceType: 1 },
    { route: "80", serviceType: 2 },
  ]);
});

test("hourly shards are exhaustive, non-overlapping, and keep a route code together", () => {
  const rows: RawRouteRow[] = [];
  for (let i = 0; i < 18; i++) {
    const code = `R${String(i).padStart(2, "0")}`;
    rows.push(raw(code, "O", 1), raw(code, "O", 2));
    if (i % 3 === 0) rows.push(raw(code, "I", 1), raw(code, "I", 2));
  }
  const targets = kmbGtfsOverlapTargets(rows);
  const shards = Array.from({ length: 6 }, (_, index) =>
    shardKmbGtfsOverlapTargets(targets, index, 6),
  );
  const joined = shards
    .flatMap((shard) => shard.routeTypes.map((row) => `${row.route}:${row.serviceType}`))
    .sort();
  const expected = targets.routeTypes.map((row) => `${row.route}:${row.serviceType}`).sort();
  assert.deepEqual(joined, expected);
  for (const shard of shards) {
    const routes = new Set(shard.routeTypes.map((row) => row.route));
    assert.equal(
      shard.multiPatternBounds.every((bound) => routes.has(bound.slice(0, bound.lastIndexOf(":")))),
      true,
    );
  }
});

function entry(serviceType: number, startSeconds: number): RouteEntry {
  return {
    operator: "KMB",
    code: "TEST",
    direction: "O",
    serviceType,
    origin: { en: "Origin", tc: "起點", sc: null },
    destination: { en: "Terminal", tc: "終點", sc: null },
    stops: ["S", "T"],
    gtfsSchedule: {
      source: "td-pt-headway-gtfs",
      revisionDate: "2026-11-18",
      routeId: `gtfs-${serviceType}`,
      directionId: "1",
      origin: { operator: "KMB", stopId: "S", sequence: 1 },
      calls: [
        { sequence: 1, stopId: "S" },
        { sequence: 2, stopId: "T" },
      ],
      terminalSequence: 2,
      toleranceSeconds: 0,
      services: [
        {
          serviceId: `weekday-${serviceType}`,
          days: [1],
          startDate: "20260101",
          endDate: "20991231",
          windows: [
            {
              startSeconds,
              endSeconds: startSeconds + 3600,
              headwaySeconds: 900,
              journeyDurationSeconds: 600,
            },
          ],
          maxJourneyDurationSeconds: 600,
        },
      ],
    },
  };
}

function observation(serviceType: number, etaIso = "2026-11-02T06:30:00+08:00"): Arrival {
  return {
    service: { kind: "kmb", operator: "KMB", route: "TEST", direction: "O", serviceType },
    stop: { operator: "KMB", stopId: "S" },
    etaSeq: 1,
    etaIso,
    seq: 1,
    destination: { en: "Terminal", tc: "終點", sc: null },
    remark: null,
    state: "live",
    dataTimestamp: "snapshot",
  };
}

test("flags a duplicate ETA only when at least two of its candidate schedules support it", () => {
  const routes = [entry(1, 6 * 3600), entry(2, 6 * 3600)];
  const overlaps = findKmbGtfsOverlaps([observation(1), observation(2)], routes);
  assert.equal(overlaps.length, 1);
  assert.deepEqual(overlaps[0]!.observedServiceTypes, [1, 2]);
  assert.deepEqual(overlaps[0]!.gtfsSupportedServiceTypes, [1, 2]);
  assert.equal(overlaps[0]!.basis, "origin-window");
});

test("does not report a schedule-unique duplicate as a GTFS overlap", () => {
  const routes = [entry(1, 6 * 3600), entry(2, 8 * 3600)];
  assert.deepEqual(findKmbGtfsOverlaps([observation(1), observation(2)], routes), []);
});

test("runtime monitor catches duplicate ETA patterns that remain ambiguous in production resolution", () => {
  const routes = [entry(1, 6 * 3600), entry(2, 6 * 3600)];
  const findings = findKmbRuntimeUnresolvedDuplicates([observation(1), observation(2)], routes);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.resolutionStatus, "ambiguous");
  assert.deepEqual(findings[0]!.observedServiceTypes, [1, 2]);
  assert.deepEqual(findings[0]!.candidateServiceTypes, [1, 2]);
  assert.equal(findings[0]!.gtfsOverlap, true);
  assert.deepEqual(findings[0]!.gtfsSupportedServiceTypes, [1, 2]);
});

test("runtime monitor excludes duplicate ETA patterns already resolved by the production resolver", () => {
  const routes = [entry(1, 6 * 3600), entry(2, 8 * 3600)];
  assert.deepEqual(
    findKmbRuntimeUnresolvedDuplicates([observation(1), observation(2)], routes),
    [],
  );
});
