import { test } from "node:test";
import assert from "node:assert/strict";

import { TRACE_HORIZON_MS, traceDeparture } from "../src/timeline.js";

/** Whole-window matches must be forced; a plausible timestamp alone is not bus identity. */

const minutes = (base: number, offset: number) => base + offset * 60_000;
const T0 = Date.parse("2026-11-02T15:00:00+08:00");

test("multiple windows cannot prove bus identity from equal ranks or maximum overlap", () => {
  // Three predictions per stop do not establish which rolling-window vehicles overlap.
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
    [null, null, minutes(T0, 22), null, null],
    "partial window overlap can describe another set of buses; do not claim a vehicle identity",
  );
  assert.equal(traced[2]?.state, "anchor");
  assert.deepEqual(
    traced.filter((s) => s.state === "traced").map((s) => s.seq),
    [],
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
  assert.equal(traced[1]?.atMs, null, "20 or 30 can match 40: do not guess which bus is present");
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

test("whole windows do not select the bus ahead merely because its next ETA is after the anchor", () => {
  const stops = [
    { seq: 1, times: [minutes(T0, 5), minutes(T0, 15)] },
    { seq: 2, times: [minutes(T0, 17), minutes(T0, 27)] },
  ];
  assert.equal(traceDeparture(stops, 1, minutes(T0, 15))[1]?.atMs, null);
  assert.equal(traceDeparture(stops, 2, minutes(T0, 27))[0]?.atMs, null);
});

test("two plausible counterparts are unknown, not an earliest or nearest-time guess", () => {
  const traced = traceDeparture(
    [
      { seq: 1, times: [T0] },
      { seq: 2, times: [minutes(T0, 2), minutes(T0, 12)] },
    ],
    1,
    T0,
  );
  assert.equal(traced[1]?.atMs, null);
});

test("a unique possible edge is rejected when another optimum can skip the selected bus", () => {
  const traced = traceDeparture(
    [
      { seq: 1, times: [T0, minutes(T0, 10)] },
      { seq: 2, times: [minutes(T0, 15)] },
    ],
    1,
    minutes(T0, 10),
  );
  assert.equal(traced[1]?.atMs, null);
});

test("ambiguity ends that direction rather than reacquiring an unrelated later prediction", () => {
  const traced = traceDeparture(
    [
      { seq: 1, times: [T0] },
      { seq: 2, times: [minutes(T0, 2), minutes(T0, 12)] },
      { seq: 3, times: [minutes(T0, 20)] },
    ],
    1,
    T0,
  );
  assert.deepEqual(
    traced.map((s) => s.atMs),
    [T0, null, null],
  );
});

test("a refreshed anchor without the selected timestamp clears every ETA rather than freezing it", () => {
  const traced = traceDeparture(
    [
      { seq: 1, times: [minutes(T0, 5)] },
      { seq: 2, times: [minutes(T0, 9)] },
    ],
    1,
    T0,
  );
  assert.ok(traced.every((s) => s.atMs === null && s.state === "no-prediction"));
});

test("an empty or failed anchor cannot create a trace from the remembered selection", () => {
  assert.ok(
    traceDeparture(
      [
        { seq: 1, times: [] },
        { seq: 2, times: [minutes(T0, 5)] },
      ],
      1,
      T0,
    ).every((s) => s.atMs === null),
  );
});

test("an expired anchor retires through the common clock grace", () => {
  const stops = [
    { seq: 1, times: [T0] },
    { seq: 2, times: [minutes(T0, 5)] },
  ];
  assert.equal(traceDeparture(stops, 1, T0, TRACE_HORIZON_MS, minutes(T0, 3))[0]?.atMs, T0);
  assert.ok(
    traceDeparture(stops, 1, T0, TRACE_HORIZON_MS, minutes(T0, 3) + 1).every(
      (s) => s.atMs === null,
    ),
  );
});

test("invalid times and invalid anchors never become a traced ETA", () => {
  const stops = [
    { seq: 1, times: [T0, NaN, Infinity] },
    { seq: 2, times: [minutes(T0, 5), NaN] },
  ];
  assert.equal(traceDeparture(stops, 1, T0)[1]?.atMs, minutes(T0, 5));
  assert.ok(traceDeparture(stops, 1, NaN).every((s) => s.atMs === null));
});

test("unambiguous single-bus windows still match in both directions", () => {
  const stops = [1, 5, 9].map((minute, i) => ({ seq: i + 1, times: [minutes(T0, minute)] }));
  assert.deepEqual(
    traceDeparture(stops, 2, minutes(T0, 5)).map((s) => s.atMs),
    stops.map((s) => s.times[0]),
  );
});

test("equal-sized rolling windows must not silently shift to a bus that already passed the anchor", () => {
  const stops = [
    { seq: 1, times: [minutes(T0, 15), minutes(T0, 25), minutes(T0, 35)] },
    { seq: 2, times: [minutes(T0, 17), minutes(T0, 27), minutes(T0, 37)] },
  ];
  // Downstream 17 can be a bus already gone from this stop; equal counts prove no phase.
  for (const time of stops[0]!.times) assert.equal(traceDeparture(stops, 1, time)[1]?.atMs, null);
});

test("forced matches agree with exhaustive maximal associations for small windows", () => {
  const windows = Array.from({ length: 15 }, (_, mask) =>
    [0, 2, 4, 6].filter((_, i) => (mask + 1) & (1 << i)),
  )
    .filter((list) => list.length <= 3)
    .map((list) => list.map((n) => minutes(T0, n)));
  for (const forward of [true, false])
    for (const from of windows)
      for (const to of windows) {
        const edges: Array<{ i: number; j: number }> = [];
        for (let i = 0; i < from.length; i++)
          for (let j = 0; j < to.length; j++) {
            if (forward ? to[j]! >= from[i]! : to[j]! <= from[i]!) edges.push({ i, j });
          }
        const chains: (typeof edges)[] = [];
        const visit = (chain: typeof edges) => {
          const last = chain.at(-1);
          chains.push(chain);
          for (const edge of edges)
            if (!last || (edge.i > last.i && edge.j > last.j)) visit([...chain, edge]);
        };
        visit([]);
        const maximal = chains.filter(
          (chain) =>
            !edges.some(
              (edge) =>
                !chain.includes(edge) &&
                chain.every(
                  (one) => (one.i < edge.i && one.j < edge.j) || (one.i > edge.i && one.j > edge.j),
                ),
            ),
        );
        for (let selected = 0; selected < from.length; selected++) {
          const partners = maximal.map(
            (chain) => chain.find((edge) => edge.i === selected)?.j ?? null,
          );
          const expected =
            partners[0] !== null && partners.every((j) => j === partners[0])
              ? to[partners[0]!]!
              : null;
          const actual = forward
            ? traceDeparture(
                [
                  { seq: 1, times: from },
                  { seq: 2, times: to },
                ],
                1,
                from[selected]!,
              )[1]?.atMs
            : traceDeparture(
                [
                  { seq: 1, times: to },
                  { seq: 2, times: from },
                ],
                2,
                from[selected]!,
              )[0]?.atMs;
          assert.equal(actual, expected, JSON.stringify({ from, to, selected, forward }));
        }
      }
});
