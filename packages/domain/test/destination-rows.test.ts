import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLines, onePerTime, type DepartureLike } from "../src/lines.js";

/*
 * Regression coverage for the row split introduced in “Fix non-baseline violet labels and native-pattern departure following”,
 * kept as its own file so the
 * rule can be reasoned about without the pattern-label and Following machinery that shipped
 * in the same commit.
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

test("a line advertising different destinations is more than one row", () => {
  const rows = buildLines({
    departures: [
      bus("Chevalier Garden", "2026-11-10T14:05:00+08:00"),
      bus("Lok Fu", "2026-11-10T14:05:00+08:00"),
      bus("Chevalier Garden", "2026-11-10T14:20:00+08:00"),
    ],
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.destination?.en).sort(), ["Chevalier Garden", "Lok Fu"]);
  const chevalier = rows.find((row) => row.destination?.en === "Chevalier Garden")!;
  assert.equal(
    chevalier.arrivals.length,
    2,
    "equal clock times must not fold different destinations",
  );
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
