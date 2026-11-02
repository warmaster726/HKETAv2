import { test } from "node:test";
import assert from "node:assert/strict";

import { TRACE_HORIZON_MS, traceDeparture } from "../src/timeline.js";

/**
 * Following one departure down a route.
 *
 * There is no vehicle id anywhere in the three feeds, so the bus is identified by
 * consistency: it cannot reach stop 12 before stop 11, and at each stop the earliest
 * prediction that is not before the previous stop is the same bus. These tests pin that
 * rule — including the cases where it must give up and say "no prediction" instead of
 * inventing a time.
 */

const minutes = (base: number, offset: number) => base + offset * 60_000;
const T0 = Date.parse("2026-11-02T15:00:00+08:00");

test("the chain follows the same bus forwards and backwards from the tapped stop", () => {
  // Three buses on the route, 10 minutes apart. At stop 3 the rider taps the 15:20 bus.
  const stops = [
    { seq: 1, times: [minutes(T0, 5), minutes(T0, 15), minutes(T0, 25)] },
    { seq: 2, times: [minutes(T0, 8), minutes(T0, 18), minutes(T0, 28)] },
    { seq: 3, times: [minutes(T0, 12), minutes(T0, 22), minutes(T0, 32)] },
    { seq: 4, times: [minutes(T0, 16), minutes(T0, 26), minutes(T0, 36)] },
    { seq: 5, times: [minutes(T0, 20), minutes(T0, 30), minutes(T0, 40)] },
  ];
  const traced = traceDeparture(stops, 3, minutes(T0, 22));

  assert.deepEqual(
    traced.map((s) => s.atMs),
    [minutes(T0, 15), minutes(T0, 18), minutes(T0, 22), minutes(T0, 26), minutes(T0, 30)],
    "the 15:20-at-stop-3 bus, not the next or the previous one",
  );
  assert.equal(traced[2]?.state, "anchor");
  assert.deepEqual(
    traced.filter((s) => s.state === "traced").map((s) => s.seq),
    [1, 2, 4, 5],
  );
});

test("a stop with nothing to match is reported empty, and the chain carries on", () => {
  const stops = [
    { seq: 1, times: [minutes(T0, 0)] },
    // The operator publishes nothing for stop 2 right now.
    { seq: 2, times: [] as number[] },
    { seq: 3, times: [minutes(T0, 9)] },
  ];
  const traced = traceDeparture(stops, 1, minutes(T0, 0));
  assert.equal(traced[1]?.atMs, null, "no prediction rather than an invented time");
  assert.equal(traced[1]?.state, "no-prediction");
  assert.equal(traced[2]?.atMs, minutes(T0, 9), "the bus is still traceable past the gap");
});

test("a stop whose only candidate is hours away is not this bus", () => {
  const stops = [
    { seq: 1, times: [minutes(T0, 0)] },
    { seq: 2, times: [minutes(T0, 0) + TRACE_HORIZON_MS + 60_000] },
  ];
  const traced = traceDeparture(stops, 1, minutes(T0, 0));
  assert.equal(traced[1]?.atMs, null, "outside the horizon, so unreachable for this departure");
});

test("predictions in the past at a downstream stop are skipped, not shown", () => {
  const stops = [
    { seq: 1, times: [minutes(T0, 0)] },
    // A prediction earlier than the bus has already left — another bus, already gone.
    { seq: 2, times: [minutes(T0, -5), minutes(T0, 7)] },
  ];
  const traced = traceDeparture(stops, 1, minutes(T0, 0));
  assert.equal(traced[1]?.atMs, minutes(T0, 7));
});

test("unordered and duplicated prediction lists are handled", () => {
  const stops = [
    { seq: 1, times: [minutes(T0, 30), minutes(T0, 10), minutes(T0, 10), minutes(T0, 20)] },
    { seq: 2, times: [minutes(T0, 40), minutes(T0, 14)] },
  ];
  const traced = traceDeparture(stops, 1, minutes(T0, 20));
  assert.equal(traced[0]?.atMs, minutes(T0, 20));
  assert.equal(traced[1]?.atMs, minutes(T0, 40), "the 14-minute bus left before ours did");
});

test("an anchor the stop list does not know traces nothing", () => {
  const stops = [
    { seq: 1, times: [minutes(T0, 0)] },
    { seq: 2, times: [minutes(T0, 5)] },
  ];
  const traced = traceDeparture(stops, 9, minutes(T0, 0));
  assert.deepEqual(
    traced.map((s) => s.atMs),
    [null, null],
  );
  assert.ok(traced.every((s) => s.state === "no-prediction"));
});
