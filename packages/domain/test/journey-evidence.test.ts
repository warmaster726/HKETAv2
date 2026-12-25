import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLines, dropCopies, onePerTime, type DepartureLike } from "../src/lines.js";
import { isSpecialDeparture } from "../src/specials.js";
const bus = (type: number, minute: number, over: Partial<DepartureLike> = {}): DepartureLike => ({
  service: { kind: "kmb", operator: "KMB", route: "TEST", direction: "O", serviceType: type },
  stop: { operator: "KMB", stopId: "A" },
  seq: 1,
  etaIso: new Date(Date.UTC(2026, 10, 1, 2, minute)).toISOString(),
  state: "live",
  destination: { en: "Z", tc: "Z" },
  ...over,
});
test("copy reconciliation is immutable and idempotent and preserves native evidence", () => {
  const raw = [bus(1, 0), bus(1, 20), bus(2, 0), bus(2, 20)];
  const before = JSON.stringify(raw);
  const result = dropCopies(raw);
  assert.equal(result.length, 2);
  assert.equal(result[0]!.alternatives?.length, 2);
  assert.equal(result[0]!.journeyAmbiguous, true);
  assert.deepEqual(dropCopies(result), result);
  assert.equal(JSON.stringify(raw), before);
});
test("matching time lists never reconcile neighbouring poles, opposite bounds, or different destinations", () => {
  const base = bus(1, 0);
  for (const other of [
    bus(2, 0, { stop: { operator: "KMB", stopId: "B" } }),
    bus(2, 0, { service: { ...base.service, serviceType: 2, direction: "I" } }),
    bus(2, 0, { destination: { en: "Y", tc: "Y" } }),
  ]) {
    assert.equal(dropCopies([base, other]).length, 2);
    assert.equal(onePerTime([base, other]).length, 2);
  }
});
test("one near-but-not-equal prediction is not enough evidence to fold a type-2 departure into type 1", () => {
  const standard = bus(1, 0);
  const eta = Date.parse(standard.etaIso!);
  const nearby = { ...bus(2, 0), etaIso: new Date(eta + 30_000).toISOString() };
  const exact = { ...nearby, etaIso: standard.etaIso };
  assert.equal(dropCopies([standard, nearby]).length, 2);
  assert.equal(
    dropCopies([standard, exact]).length,
    1,
    "an exact single-time re-publication can still be folded",
  );
});
test("different visits and final/boarding roles survive even if the ETA timestamp is identical", () => {
  const first = bus(1, 0);
  const final = bus(1, 0, { seq: 12, arrivalOnly: true });
  assert.equal(onePerTime([first, final]).length, 2);
  assert.equal(onePerTime([first, { ...first, arrivalOnly: true }]).length, 2);
  const repeated = [first, final, bus(2, 0), bus(2, 0, { seq: 12 })];
  assert.equal(dropCopies(repeated).length, 4);
});
test("separate operator ETA ranks at the same timestamp are not timestamp-only duplicates", () => {
  const first = { ...bus(1, 0), etaSeq: 1 };
  const next = { ...first, etaSeq: 2 };
  assert.equal(onePerTime([first, next]).length, 2);
});
test("same-bound different destinations share one row for every bus feed, destinations intact", () => {
  for (const kind of ["kmb", "ctb", "nlb"] as const) {
    const a = { ...bus(1, 0), service: { ...bus(1, 0).service, kind } };
    const b = { ...a, destination: { en: "Y", tc: "Y" } };
    const rows = buildLines({ departures: [a, b] });
    assert.equal(rows.length, 1, `${kind}: one line and direction is one row`);
    assert.deepEqual(
      rows[0]!.arrivals.map((arrival) => arrival.destination.en).sort(),
      ["Y", "Z"],
      `${kind}: grouping must not discard either pattern's destination`,
    );
    assert.equal(rows[0]!.destination?.en, "Z", `${kind}: the row names the earliest departure`);
  }
});
test("a copied representative cannot lend an explicit special remark to another possible journey", () => {
  const first = bus(1, 0);
  const second = bus(2, 0, { remark: { en: "Special Departure" } });
  const combined = dropCopies([first, second])[0]!;
  assert.equal(isSpecialDeparture(combined), false);
  assert.equal(
    isSpecialDeparture({
      ...combined,
      alternatives: [{ ...first, remark: { en: "Special Departure" } }, second],
    }),
    true,
  );
});

test("copied alternate schedules reconcile even when the baseline has a different timetable", () => {
  const raw = [bus(1, 0), bus(1, 20), bus(2, 5), bus(2, 25), bus(3, 5), bus(3, 25)];
  const result = dropCopies(raw);
  assert.equal(result.length, 4);
  const alternate = result.filter((a) => a.service.serviceType === 2);
  assert.equal(alternate.length, 2);
  assert.ok(alternate.every((a) => a.alternatives?.length === 2 && a.journeyAmbiguous));
  assert.ok(alternate.every(isSpecialDeparture));
  assert.deepEqual(dropCopies(result), result);
  assert.equal(raw.length, 6);
});
