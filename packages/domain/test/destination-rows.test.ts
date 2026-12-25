import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLines, onePerTime, type DepartureLike } from "../src/lines.js";

/*
 * Regression coverage for the stop-row grouping rule, kept as its own file so the rule can be
 * reasoned about without the pattern-label and Following machinery around it: patterns of one
 * line travelling one direction are one row, however different their termini, and the row
 * prints the earliest departure's destination until a screen re-reads it off the first upcoming
 * departure. Copy reconciliation still happens only inside one destination — grouping the row
 * must never fold two patterns' announcements into one another.
 */

const names = (en: string) => ({ en, tc: en, sc: null });
const bus = (
  destination: string,
  time: string,
  extra: Partial<DepartureLike> = {},
): DepartureLike => ({
  service: { kind: "kmb", operator: "KMB", route: "84M", direction: "O", serviceType: 2 },
  stop: { operator: "KMB", stopId: "36D7B643B6B5680A" },
  destination: names(destination),
  routeDescription: null,
  remark: null,
  etaIso: time,
  state: "live",
  seq: 1,
  ...extra,
});

test("a line advertising different destinations in one direction is one row", () => {
  const rows = buildLines({
    departures: [
      bus("Chevalier Garden", "2026-11-10T14:05:00+08:00"),
      bus("Lok Fu", "2026-11-10T14:05:00+08:00"),
      bus("Chevalier Garden", "2026-11-10T14:20:00+08:00"),
    ],
  });
  assert.equal(rows.length, 1, "same line, same direction: one row, not one row per terminus");
  // The row names the earliest departure's destination; the Lok Fu bus at the same minute
  // stays in the row with its own destination on its own arrival.
  assert.equal(rows[0]!.destination?.en, "Chevalier Garden");
  assert.deepEqual(
    rows[0]!.arrivals.map((arrival) => arrival.destination.en),
    ["Chevalier Garden", "Lok Fu", "Chevalier Garden"],
    "equal clock times must not fold different destinations",
  );
});

test("at a given clock the row is named by its first upcoming departure, not an expired one", () => {
  const departures = [
    bus("Chevalier Garden", "2026-11-10T14:05:00+08:00"),
    bus("Lok Fu", "2026-11-10T14:20:00+08:00", {
      service: { kind: "kmb", operator: "KMB", route: "84M", direction: "O", serviceType: 1 },
    }),
  ];
  const at1420 = buildLines({ departures, now: Date.parse("2026-11-10T14:10:00+08:00") });
  assert.equal(at1420[0]!.destination?.en, "Lok Fu", "the 14:05 bus has left (past grace)");
  assert.equal(at1420[0]!.service.serviceType, 1, "the row's identity follows the next bus");
  const earlier = buildLines({ departures, now: Date.parse("2026-11-10T14:06:00+08:00") });
  assert.equal(
    earlier[0]!.destination?.en,
    "Chevalier Garden",
    "inside grace the 14:05 bus is still the next bus",
  );
  const noClock = buildLines({ departures });
  assert.equal(noClock[0]!.destination?.en, "Chevalier Garden", "no clock: earliest published");
});

test("the opposite direction is a different row, however the termini line up", () => {
  const inbound = bus("Chevalier Garden", "2026-11-10T14:10:00+08:00", {
    service: { kind: "kmb", operator: "KMB", route: "84M", direction: "I", serviceType: 1 },
  });
  const rows = buildLines({
    departures: [bus("Lok Fu", "2026-11-10T14:05:00+08:00"), inbound],
  });
  assert.equal(rows.length, 2, "grouping is by direction, never across it");
});

test("two service types publishing one destination stay one row, and the copy is reconciled", () => {
  const rows = buildLines({
    departures: [
      bus("Chevalier Garden", "2026-11-10T14:05:00+08:00"),
      bus("Chevalier Garden", "2026-11-10T14:05:00+08:00", {
        service: { kind: "kmb", operator: "KMB", route: "84M", direction: "O", serviceType: 1 },
      }),
    ],
  });
  assert.equal(rows.length, 1);
  // Copied KMB schedules are still reconciled to one departure; what the row split changed is
  // that this can only ever happen inside one destination.
  assert.equal(rows[0]!.arrivals.length, 1);
});

test("patterns published at the kerb with no prediction share one row per direction", () => {
  const listed = (destination: string, arrivalOnly = false) => ({
    service: {
      kind: "nlb" as const,
      operator: "NLB" as const,
      route: "11",
      direction: "O" as const,
      routeId: 1,
    },
    stop: { operator: "NLB", stopId: "S1" },
    destination: names(destination),
    arrivalOnly,
  });
  // No departures: the row type is pinned explicitly so `listed` is not inferred against never.
  const rows = buildLines<DepartureLike>({
    departures: [],
    listed: [listed("Tung Chung"), listed("Shui Hau"), listed("Tung Chung", true)],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.destination?.en, "Tung Chung");
  assert.equal(rows[0]!.arrivalOnly, false, "one boarding pattern keeps the row a boarding row");
});

test("a joint row prints the earliest departure's destination, whichever company runs it", () => {
  const ctbBus = bus("Shek Tong Tsui", "2026-11-10T14:02:00+08:00", {
    service: { kind: "ctb", operator: "CTB", route: "84M", direction: "I" },
  });
  const rows = buildLines({
    departures: [bus("Kennedy Town", "2026-11-10T14:05:00+08:00"), ctbBus],
    jointTable: {
      has: () => true,
      bound: (_code, _operator, bound) => (bound === "O" ? "I" : "O"),
    },
  });
  assert.equal(rows.length, 1, "one joint line in one direction");
  assert.equal(rows[0]!.destination?.en, "Shek Tong Tsui");
  assert.equal(rows[0]!.operator, "CTB", "the earliest bus's company is the row's identity");
});

test("onePerTime folds only within one destination, call and pole", () => {
  const departures = [
    bus("Chevalier Garden", "2026-11-10T14:05:00+08:00"),
    bus("Lok Fu", "2026-11-10T14:05:00+08:00"),
    bus("Chevalier Garden", "2026-11-10T14:05:00+08:00", { seq: 2 }),
  ];
  assert.equal(onePerTime(departures).length, 3);
});

test("onePerTime still folds an identical same-destination, same-call duplicate", () => {
  const departures = [
    bus("Chevalier Garden", "2026-11-10T14:05:00+08:00"),
    bus("Chevalier Garden", "2026-11-10T14:05:00+08:00"),
  ];
  assert.equal(onePerTime(departures).length, 1);
});
