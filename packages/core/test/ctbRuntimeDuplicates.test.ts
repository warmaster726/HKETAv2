import assert from "node:assert/strict";
import test from "node:test";
import { expandRouteRow } from "../src/catalogue.js";
import {
  ctbRuntimeDuplicateTargets,
  findCtbRuntimeUnresolvedDuplicates,
} from "../src/ctbRuntimeDuplicates.js";
import type { RawRouteRow } from "../src/catalogue.js";
import type { Arrival, GtfsPatternSchedule, RouteEntry } from "../src/types.js";

const names = (en: string) => ({ en, tc: en, sc: null });
const etaIso = "2026-11-10T06:30:00+08:00";

function raw(
  code: string,
  direction: "O" | "I",
  variant: number | undefined,
  stops: string[],
): RawRouteRow {
  return {
    o: "CTB",
    code,
    dir: direction,
    orig: ["Origin", "Origin", "Origin"],
    dest: ["Terminal", "Terminal", "Terminal"],
    ...(variant === undefined ? {} : { v: variant }),
    stops,
  };
}

function entries(withSchedules: "none" | "overlap" | "unique" = "none"): RouteEntry[] {
  const rows = [
    raw("TEST", "O", undefined, ["S", "P", "T"]),
    raw("TEST", "O", 1, ["Q", "S", "P", "T"]),
  ];
  return rows.map((row, index) => {
    const entry = expandRouteRow(row);
    if (withSchedules === "none") return entry;
    const startSeconds = withSchedules === "unique" && index === 1 ? 10 * 3600 : 6 * 3600;
    const schedule: GtfsPatternSchedule = {
      source: "td-pt-headway-gtfs",
      revisionDate: "2026-11-01",
      routeId: `gtfs-${index}`,
      directionId: "0",
      origin: {
        operator: "CTB",
        stopId: entry.stops![0]!,
        sequence: 1,
      },
      calls: entry.stops!.map((stopId, callIndex) => ({
        sequence: callIndex + 1,
        stopId,
      })),
      terminalSequence: entry.stops!.length,
      toleranceSeconds: 0,
      services: [
        {
          serviceId: `daily-${index}`,
          days: [0, 1, 2, 3, 4, 5, 6],
          startDate: "20260101",
          endDate: "20271231",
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
    };
    return { ...entry, gtfsSchedules: [schedule] };
  });
}

function observation(seq: number | null, over: Partial<Arrival> = {}): Arrival {
  return {
    service: { kind: "ctb", operator: "CTB", route: "TEST", direction: "O" },
    stop: { operator: "CTB", stopId: "S" },
    seq,
    etaSeq: 1,
    etaIso,
    destination: names("Terminal"),
    remark: null,
    state: "live",
    dataTimestamp: "2026-11-10T06:00:00+08:00",
    ...over,
  };
}

test("Citybus targets are real shared-stop/route queries and rotating shards cover every bound", () => {
  const rows = [
    raw("TEST", "O", undefined, ["S", "P", "T"]),
    raw("TEST", "O", 1, ["Q", "S", "P", "T"]),
    raw("TEST", "I", undefined, ["S", "P", "T"]),
    raw("TEST", "I", 1, ["Q", "S", "P", "T"]),
    raw("SINGLE", "O", undefined, ["S", "T"]),
  ];
  const all = ctbRuntimeDuplicateTargets(rows);
  assert.equal(all.availableBounds, 2);
  assert.deepEqual(all.targetBounds, ["TEST:I", "TEST:O"]);
  assert.equal(all.queries.length, 3, "only shared S/P/T calls are queried, not variant-only Q");
  assert.deepEqual(all.queries[0], {
    route: "TEST",
    stopId: "P",
    directions: ["I", "O"],
  });
  assert.deepEqual(all.coverageLimits, []);

  const first = ctbRuntimeDuplicateTargets(rows, 0, 2);
  const second = ctbRuntimeDuplicateTargets(rows, 1, 2);
  assert.deepEqual(first.targetBounds, ["TEST:I"]);
  assert.deepEqual(second.targetBounds, ["TEST:O"]);
  assert.deepEqual([...first.targetBounds, ...second.targetBounds].sort(), all.targetBounds);
  assert.equal(first.queries[0]!.directions.length, 1);
  assert.throws(() => ctbRuntimeDuplicateTargets(rows, 2, 2), /shard/);
  assert.throws(() => ctbRuntimeDuplicateTargets(rows, 0, 0), /shards/);
});

test("a catalogue-proven lack of shared calls is out of scope, not incomplete evidence", () => {
  const targets = ctbRuntimeDuplicateTargets([
    raw("DISJOINT", "O", undefined, ["A", "B"]),
    raw("DISJOINT", "O", 1, ["C", "D"]),
  ]);
  assert.equal(targets.queries.length, 0);
  assert.equal(targets.coverageLimits.length, 1);
  assert.equal(targets.coverageLimits[0]!.status, "out-of-scope");
  assert.match(targets.coverageLimits[0]!.reason, /no stop is published in at least two patterns/);
});

test("duplicate finder keeps actual seq/destination evidence and reports final ambiguity", () => {
  const events = findCtbRuntimeUnresolvedDuplicates(
    [observation(1), observation(2, { etaSeq: 2 })],
    entries("overlap"),
  );
  assert.equal(events.length, 1);
  const event = events[0]!;
  assert.equal(event.resolutionStatus, "ambiguous");
  assert.deepEqual(
    event.observations.map((row) => row.seq),
    [1, 2],
  );
  assert.deepEqual(
    event.observations.map((row) => row.etaSeq),
    [1, 2],
  );
  assert.ok(event.observations.every((row) => row.destination.en === "Terminal"));
  assert.equal(event.candidatePatterns.length, 2);
  assert.equal(event.gtfsOverlap, true);
  assert.equal(event.gtfsSupportedPatternKeys.length, 2);
  assert.deepEqual(event.gtfsNotApplicablePatternKeys, []);
});

test("destination and seq stay together as resolver evidence, not as a duplicate shortcut", () => {
  const first = raw("TEST", "O", undefined, ["S", "T"]);
  const second = {
    ...raw("TEST", "O", 1, ["S", "U"]),
    dest: ["Other", "Other", "Other"] as [string, string, string],
  };
  const catalogue = [first, second].map(expandRouteRow);
  const at = (destination: string, etaSeq: number) =>
    observation(1, { destination: names(destination), etaSeq });

  const differentDestinations = findCtbRuntimeUnresolvedDuplicates(
    [at("Terminal", 1), at("Other", 2)],
    catalogue,
  );
  assert.equal(differentDestinations.length, 1);
  assert.deepEqual(
    differentDestinations[0]!.observations.map((row) => row.seq),
    [1, 1],
  );
  assert.deepEqual(
    differentDestinations[0]!.observations.map((row) => row.destination.en),
    ["Terminal", "Other"],
  );

  assert.equal(
    findCtbRuntimeUnresolvedDuplicates([at("Terminal", 1), at("Terminal", 2)], catalogue).length,
    0,
    "the same seq and destination identify the same individual candidate set",
  );
});

test("duplicate finder excludes single rows, same-identity copies, and GTFS-resolved groups", () => {
  const catalogue = entries("none");
  assert.equal(findCtbRuntimeUnresolvedDuplicates([observation(null)], catalogue).length, 0);
  assert.equal(
    findCtbRuntimeUnresolvedDuplicates([observation(1), observation(1, { etaSeq: 2 })], catalogue)
      .length,
    0,
    "two rows with the same individual candidate set are not distinct announced patterns",
  );
  assert.equal(
    findCtbRuntimeUnresolvedDuplicates(
      [observation(1), observation(2, { etaSeq: 2 })],
      entries("unique"),
    ).length,
    0,
    "one supported and one outside-window profile resolve the combined Citybus observation",
  );
});

test("duplicate finder reports unknown rather than dropping contradictory call evidence", () => {
  const events = findCtbRuntimeUnresolvedDuplicates(
    [observation(1), observation(99, { etaSeq: 2 })],
    entries("none"),
  );
  assert.equal(events.length, 1);
  assert.equal(events[0]!.resolutionStatus, "unknown");
  assert.deepEqual(
    events[0]!.observations.map((row) => row.seq),
    [1, 99],
  );
});

test("exact event grouping retains data timestamp and remark scope", () => {
  const differentTimestamp = findCtbRuntimeUnresolvedDuplicates(
    [
      observation(1),
      observation(2, {
        etaSeq: 2,
        dataTimestamp: "2026-11-10T06:00:01+08:00",
      }),
    ],
    entries("overlap"),
  );
  assert.equal(differentTimestamp.length, 0);

  const remark = { en: "Special", tc: "Special", sc: null };
  const differentRemark = findCtbRuntimeUnresolvedDuplicates(
    [observation(1), observation(2, { etaSeq: 2, remark })],
    entries("overlap"),
  );
  assert.equal(differentRemark.length, 0);

  const simplifiedChineseOnlyDifference = findCtbRuntimeUnresolvedDuplicates(
    [
      observation(1, { remark: { en: "", tc: "", sc: "一" } }),
      observation(2, { etaSeq: 2, remark: { en: "", tc: "", sc: "二" } }),
    ],
    entries("overlap"),
  );
  assert.equal(
    simplifiedChineseOnlyDifference.length,
    1,
    "grouping matches the browser's English/Traditional-Chinese remark key",
  );
  assert.deepEqual(
    simplifiedChineseOnlyDifference[0]!.observations.map((row) => row.remark?.sc),
    ["一", "二"],
    "grouping does not erase the actual per-row remark evidence",
  );
});
