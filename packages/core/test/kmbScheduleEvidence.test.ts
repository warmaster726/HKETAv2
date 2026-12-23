import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluateKmbScheduleEvidence } from "../src/kmbScheduleEvidence.js";
import { resolveDeparture } from "../src/departureResolution.js";
import { findKmbRuntimeUnresolvedDuplicates } from "../src/kmbRuntimeDuplicates.js";
import type {
  Arrival,
  GtfsPatternSchedule,
  KmbScheduleEvidenceProfile,
  RouteEntry,
} from "../src/types.js";

const names = (en: string) => ({ en, tc: en, sc: null });
const profile = (over: Partial<KmbScheduleEvidenceProfile> = {}): KmbScheduleEvidenceProfile => ({
  source: "kmb-getschedule",
  capturedAt: "2026-12-01T03:26:03.004Z",
  gtfsRevision: "2026-11-18",
  originStopId: "A",
  coverageComplete: true,
  entries: [
    {
      dayType: "D",
      kind: "window",
      startSeconds: 10 * 3600,
      endSeconds: 10 * 3600 + 1800,
      headway: "15",
      time: "10:00-10:30",
      signature: "D:window:600:630",
    },
  ],
  ...over,
});
const route = (serviceType: number, over: Partial<RouteEntry> = {}): RouteEntry => ({
  operator: "KMB",
  code: "TEST",
  direction: "O",
  serviceType,
  origin: names("A"),
  destination: names("Z"),
  stops: ["A", "Z"],
  ...over,
});
const bus = (serviceType: number, etaIso: string): Arrival => ({
  service: { kind: "kmb", operator: "KMB", route: "TEST", direction: "O", serviceType },
  stop: { operator: "KMB", stopId: "A" },
  seq: 1,
  etaSeq: 1,
  etaIso,
  destination: names("Z"),
  remark: null,
  state: "live",
  dataTimestamp: null,
});

const gtfsWindowSchedule = (
  routeId: string,
  startSeconds: number,
  endSeconds: number,
  calls: Array<{ sequence: number; stopId: string }> = [
    { sequence: 1, stopId: "A" },
    { sequence: 2, stopId: "Z" },
  ],
): GtfsPatternSchedule => ({
  source: "td-pt-headway-gtfs",
  revisionDate: "2026-11-18",
  routeId,
  directionId: "0",
  origin: { operator: "KMB", stopId: calls[0]!.stopId, sequence: 1 },
  calls,
  terminalSequence: calls.at(-1)!.sequence,
  toleranceSeconds: 60,
  services: [
    {
      serviceId: "weekdays",
      days: [1, 2, 3, 4, 5],
      startDate: "20260101",
      endDate: "20271231",
      windows: [{ startSeconds, endSeconds, headwaySeconds: 900 }],
    },
  ],
});

test("KMB gap timing supports only the exact origin call and never makes a negative fit", () => {
  const gap = profile();
  assert.equal(
    evaluateKmbScheduleEvidence(gap, {
      stop: { operator: "KMB", stopId: "A" },
      seq: 1,
      etaIso: "2026-11-29T10:10:00+08:00",
    }).fit,
    "supported",
  );
  assert.equal(
    evaluateKmbScheduleEvidence(gap, {
      stop: { operator: "KMB", stopId: "A" },
      seq: 2,
      etaIso: "2026-11-29T10:10:00+08:00",
    }).fit,
    "not-applicable",
  );
  assert.equal(
    evaluateKmbScheduleEvidence(gap, {
      stop: { operator: "KMB", stopId: "OTHER" },
      seq: 1,
      etaIso: "2026-11-29T10:10:00+08:00",
    }).fit,
    "not-applicable",
  );
  assert.equal(
    evaluateKmbScheduleEvidence(gap, {
      stop: { operator: "KMB", stopId: "A" },
      seq: 1,
      etaIso: "2026-11-29T12:00:00+08:00",
    }).fit,
    "not-applicable",
  );
});

test("KMB day classes and overnight service dates use the Hong Kong calendar", () => {
  const mf = profile({
    entries: [
      {
        dayType: "MF",
        kind: "fixed",
        startSeconds: 7 * 3600,
        endSeconds: 7 * 3600,
        headway: null,
        time: "07:00",
        signature: "mf:420",
      },
    ],
  });
  const holiday = profile({
    entries: [
      {
        dayType: "H",
        kind: "fixed",
        startSeconds: 7 * 3600,
        endSeconds: 7 * 3600,
        headway: null,
        time: "07:00",
        signature: "h:420",
      },
    ],
  });
  const daily = profile({
    entries: [
      {
        dayType: "D",
        kind: "window",
        startSeconds: 24 * 3600,
        endSeconds: 25 * 3600,
        headway: "30",
        time: "24:00-25:00",
        signature: "d:1440:1500",
      },
    ],
  });
  assert.equal(
    evaluateKmbScheduleEvidence(mf, {
      stop: { operator: "KMB", stopId: "A" },
      seq: 1,
      etaIso: "2026-11-30T07:00:00+08:00",
    }).fit,
    "supported",
  );
  assert.equal(
    evaluateKmbScheduleEvidence(mf, {
      stop: { operator: "KMB", stopId: "A" },
      seq: 1,
      etaIso: "2026-11-29T07:00:00+08:00",
    }).fit,
    "not-applicable",
  );
  assert.equal(
    evaluateKmbScheduleEvidence(holiday, {
      stop: { operator: "KMB", stopId: "A" },
      seq: 1,
      etaIso: "2026-11-29T07:00:00+08:00",
    }).fit,
    "not-applicable",
  );
  assert.equal(
    evaluateKmbScheduleEvidence(daily, {
      stop: { operator: "KMB", stopId: "A" },
      seq: 1,
      etaIso: "2026-11-29T00:20:00+08:00",
    }).fit,
    "supported",
  );
});

test("KMB unique positive gap evidence is decisive even when a record-backed peer remains unresolved", () => {
  const one = route(1, { kmbScheduleEvidence: profile() });
  const three = route(3, {
    stops: ["A", "C"],
    kmbScheduleEvidence: profile({
      entries: [
        {
          dayType: "D",
          kind: "window",
          startSeconds: 11 * 3600,
          endSeconds: 11 * 3600 + 1800,
          headway: "15",
          time: "11:00-11:30",
          signature: "D:window:660:690",
        },
      ],
    }),
  });
  const four = route(4, { stops: ["A", "C"], kmbScheduleStatus: "empty" });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const second = { ...bus(3, first.etaIso!), seq: 1 };
  const fourth = { ...bus(4, first.etaIso!), seq: 1 };
  const result = resolveDeparture({ ...first, alternatives: [first, second, fourth] }, [
    one,
    three,
    four,
  ]);
  assert.equal(result.status, "resolved");
  assert.equal(result.entry, one);
  assert.equal(result.resolutionSource, "kmb-getschedule");
  assert.deepEqual(result.candidates, [one, three, four]);
  assert.deepEqual(result.kmbScheduleEvidence?.supported, [one]);
  assert.deepEqual(result.kmbScheduleEvidence?.excludedByGtfs, []);
  assert.deepEqual(result.kmbScheduleEvidence?.unresolved, [three]);
});

test("KMB unique positive gap evidence ignores a no-record peer only in schedule comparison", () => {
  const one = route(1, { kmbScheduleEvidence: profile() });
  const three = route(3, {
    stops: ["A", "C"],
    kmbScheduleStatus: "empty",
  });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const second = { ...bus(3, first.etaIso!), seq: 1 };
  const result = resolveDeparture({ ...first, alternatives: [first, second] }, [one, three]);
  assert.equal(result.status, "resolved");
  assert.equal(result.entry, one);
  assert.equal(result.resolutionSource, "kmb-getschedule");
  assert.deepEqual(result.candidates, [one, three]);
  assert.deepEqual(result.kmbScheduleEvidence?.supported, [one]);
  assert.deepEqual(result.kmbScheduleEvidence?.excludedByGtfs, []);
  assert.deepEqual(result.kmbScheduleEvidence?.unresolved, []);
  assert.equal(result.kmbScheduleEvidence?.candidateCount, 2);
  assert.equal(result.kmbScheduleEvidence?.evaluatedCount, 1);
});

test("multiple positive KMB gap fits remain ambiguous", () => {
  const one = route(1, { kmbScheduleEvidence: profile() });
  const three = route(3, { stops: ["A", "C"], kmbScheduleEvidence: profile() });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const second = { ...bus(3, first.etaIso!), seq: 1 };
  const result = resolveDeparture({ ...first, alternatives: [first, second] }, [one, three]);
  assert.equal(result.status, "ambiguous");
  assert.equal(result.entry, null);
  assert.equal(result.kmbScheduleEvidence?.recommended, null);
  assert.deepEqual(result.kmbScheduleEvidence?.supported, [one, three]);
  assert.deepEqual(result.kmbScheduleEvidence?.unresolved, []);
});

test("no positive KMB gap fit remains ambiguous", () => {
  const late = profile({
    entries: [
      {
        dayType: "D",
        kind: "window",
        startSeconds: 11 * 3600,
        endSeconds: 11 * 3600 + 1800,
        headway: "15",
        time: "11:00-11:30",
        signature: "D:window:660:690",
      },
    ],
  });
  const one = route(1, { kmbScheduleEvidence: late });
  const three = route(3, { stops: ["A", "C"], kmbScheduleEvidence: late });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const second = { ...bus(3, first.etaIso!), seq: 1 };
  const result = resolveDeparture({ ...first, alternatives: [first, second] }, [one, three]);
  assert.equal(result.status, "ambiguous");
  assert.equal(result.entry, null);
  assert.equal(result.kmbScheduleEvidence?.recommended, null);
  assert.deepEqual(result.kmbScheduleEvidence?.supported, []);
  assert.deepEqual(result.kmbScheduleEvidence?.unresolved, [one, three]);
});

test("KMB positive gap evidence can combine with a complete GTFS exclusion", () => {
  const one = route(1, { kmbScheduleEvidence: profile() });
  const three = route(3, {
    stops: ["A", "C"],
    gtfsSchedule: {
      source: "td-pt-headway-gtfs",
      revisionDate: "2026-11-18",
      routeId: "gtfs-three",
      directionId: "0",
      origin: { operator: "KMB", stopId: "A", sequence: 1 },
      calls: [
        { sequence: 1, stopId: "A" },
        { sequence: 2, stopId: "C" },
      ],
      terminalSequence: 2,
      toleranceSeconds: 60,
      services: [
        {
          serviceId: "weekdays",
          days: [1, 2, 3, 4, 5],
          startDate: "20260101",
          endDate: "20271231",
          windows: [{ startSeconds: 5 * 3600, endSeconds: 6 * 3600, headwaySeconds: 900 }],
        },
      ],
    },
  });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const second = { ...bus(3, first.etaIso!), seq: 1 };
  const result = resolveDeparture({ ...first, alternatives: [first, second] }, [one, three]);
  assert.equal(result.status, "resolved");
  assert.equal(result.entry, one);
  assert.equal(result.resolutionSource, "kmb-getschedule");
  assert.deepEqual(result.kmbScheduleEvidence?.excludedByGtfs, [three]);
});

test("a unique gap fit cannot override a different GTFS-supported candidate", () => {
  // GTFS supports type 1, type 3 is mapped but not-applicable at this call (so the GTFS
  // comparison is incomplete and Step 7 cannot select), and type 4 is unmapped by GTFS but
  // uniquely gap-supported. GTFS priority blocks the type-4 gap fit.
  const one = route(1, {
    gtfsSchedule: gtfsWindowSchedule("gtfs-one", 10 * 3600, 11 * 3600),
  });
  const three = route(3, {
    stops: ["A", "C"],
    gtfsSchedule: gtfsWindowSchedule("gtfs-three", 10 * 3600, 11 * 3600, [
      { sequence: 1, stopId: "X" },
      { sequence: 2, stopId: "C" },
    ]),
  });
  const four = route(4, { stops: ["A", "C"], kmbScheduleEvidence: profile() });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const result = resolveDeparture(
    {
      ...first,
      alternatives: [
        first,
        { ...bus(3, first.etaIso!), seq: 1 },
        { ...bus(4, first.etaIso!), seq: 1 },
      ],
    },
    [one, three, four],
  );
  assert.equal(result.status, "ambiguous");
  assert.equal(result.entry, null);
  assert.equal(result.gtfsEvidence?.recommended, null);
  assert.deepEqual(result.gtfsEvidence?.supported, [one]);
  assert.deepEqual(result.kmbScheduleEvidence?.supported, [four]);
  assert.equal(result.kmbScheduleEvidence?.recommended, null);
  assert.deepEqual(result.kmbScheduleEvidence?.unresolved, [one, three]);
});

test("a unique gap fit tie-breaks among GTFS-supported candidates", () => {
  // GTFS supports both candidates (overlap, so Step 7 cannot select); only type 1 also has a
  // positive getschedule fit at the origin, so Step 9 selects it.
  const one = route(1, {
    gtfsSchedule: gtfsWindowSchedule("gtfs-one", 10 * 3600, 11 * 3600),
    kmbScheduleEvidence: profile(),
  });
  const three = route(3, {
    stops: ["A", "C"],
    gtfsSchedule: gtfsWindowSchedule("gtfs-three", 10 * 3600, 11 * 3600, [
      { sequence: 1, stopId: "A" },
      { sequence: 2, stopId: "C" },
    ]),
  });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const result = resolveDeparture(
    { ...first, alternatives: [first, { ...bus(3, first.etaIso!), seq: 1 }] },
    [one, three],
  );
  assert.equal(result.status, "resolved");
  assert.equal(result.entry, one);
  assert.equal(result.resolutionSource, "kmb-getschedule");
  assert.deepEqual(result.gtfsEvidence?.supported, [one, three]);
  assert.deepEqual(result.kmbScheduleEvidence?.supported, [one]);
});

test("the committed gap map preserves held overlaps, distinct service types, and unique assignments", () => {
  const root = new URL("../../../data/kmb-getschedule-gap-fills.json", import.meta.url);
  const evidence = JSON.parse(readFileSync(root, "utf8"));
  assert.equal(evidence.review.uniqueGapAssignments, 354);
  assert.equal(evidence.review.held272ARegularSignatures, 6);
  assert.equal(evidence.review.unassignedHolidayCandidates, 1);
  assert.equal(evidence.review.emptyPatterns, 86);
  assert.equal(evidence.assessments["KMB:34:I:2"].scheduleStatus, "empty");
  assert.equal(evidence.assessments["KMB:34:I:2"].reviewDisposition, "ignored-by-user");
  assert.equal(evidence.review.hardcoded272AOverlapAssignments, 0);
  assert.equal(evidence.patterns["KMB:272A:O:4"], undefined);
  const signatures = Object.values(evidence.patterns).flatMap((pattern: any) =>
    pattern.entries.map((entry: any) => entry.signature),
  );
  assert.equal(new Set(signatures).size, signatures.length);
  assert.ok(evidence.patterns["KMB:98A:O:1"]);
  assert.ok(evidence.patterns["KMB:98A:O:3"]);
  assert.ok(evidence.heldSignatures.some((row: any) => row.signature.includes("272A")));
});

test("runtime unresolved monitoring excludes a duplicate resolved by elevated KMB gap evidence", () => {
  const one = route(1, { kmbScheduleEvidence: profile() });
  const three = route(3, {
    stops: ["A", "C"],
    gtfsSchedule: {
      source: "td-pt-headway-gtfs",
      revisionDate: "2026-11-18",
      routeId: "gtfs-three",
      directionId: "0",
      origin: { operator: "KMB", stopId: "A", sequence: 1 },
      calls: [
        { sequence: 1, stopId: "A" },
        { sequence: 2, stopId: "C" },
      ],
      terminalSequence: 2,
      toleranceSeconds: 60,
      services: [
        {
          serviceId: "weekdays",
          days: [1, 2, 3, 4, 5],
          startDate: "20260101",
          endDate: "20271231",
          windows: [{ startSeconds: 5 * 3600, endSeconds: 6 * 3600, headwaySeconds: 900 }],
        },
      ],
    },
  });
  const first = bus(1, "2026-11-30T10:10:00+08:00");
  const second = { ...bus(3, first.etaIso!), seq: 1 };
  const resolved = resolveDeparture({ ...first, alternatives: [first, second] }, [one, three]);
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.resolutionSource, "kmb-getschedule");
  assert.deepEqual(findKmbRuntimeUnresolvedDuplicates([first, second], [one, three]), []);
});
