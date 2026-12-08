import { test } from "node:test";
import assert from "node:assert/strict";
import { followDepartureBestEffort, refreshDepartureTime } from "../src/bestEffortTimeline.js";

const T = Date.parse("2026-11-01T20:00:00+08:00");
const at = (n: number) => T + n * 60_000;
const windows = (times: number[][]) =>
  times.map((list, i) => ({ seq: i + 1, times: list.map(at) }));
const options = (now = 0) => ({ now: at(now), observedAt: at(now) });

test("local departure IDs persist through followed predictions and the in-memory session", () => {
  const id = "local-departure:short-working-at-pattern-origin";
  const result = followDepartureBestEffort(
    [
      { seq: 42, times: [at(5)] },
      { seq: 43, times: [at(9)] },
      { seq: 44, times: [at(13)] },
    ],
    42,
    at(5),
    { ...options(), departureInstanceId: id },
  );
  assert.equal(result.session.departureInstanceId, id);
  assert.equal(result.stops.find((stop) => stop.seq === 42)?.departureInstanceId, id);
  assert.ok(result.stops.some((stop) => stop.seq === 43 && stop.departureInstanceId === id));
  const next = followDepartureBestEffort(
    [
      { seq: 42, times: [at(5.2)] },
      { seq: 43, times: [at(9.2)] },
      { seq: 44, times: [at(13.2)] },
    ],
    42,
    at(5),
    { ...options(), now: at(0.2), previous: result.session },
  );
  assert.equal(next.session.departureInstanceId, id);
  assert.ok(next.stops.every((stop) => stop.atMs === null || stop.departureInstanceId === id));
});

test("traces the followed bus continuously through a normal multi-bus chain", () => {
  const data = windows([
    [5, 15, 25],
    [8, 18, 28],
    [12, 22, 32],
    [16, 26, 36],
    [20, 30, 40],
  ]);
  const result = followDepartureBestEffort(data, 3, at(22), options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [15, 18, 22, 26, 30].map(at),
  );
  assert.deepEqual(
    result.stops.map((s) => s.state),
    ["inferred", "inferred", "anchor", "inferred", "inferred"],
  );
});

test("the anchor may update and continue forward with clearly inferred times", () => {
  const result = followDepartureBestEffort(
    windows([
      [1.5, 11.5],
      [5.5, 15.5],
      [9.5, 19.5],
    ]),
    2,
    at(5),
    {
      ...options(),
      initialWindow: [at(5), at(15)],
    },
  );
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [1.5, 5.5, 9.5].map(at),
  );
  assert.equal(result.stops[1]?.state, "anchor");
  assert.equal(result.session.anchorAtMs, at(5.5));
});

test("gradual refreshes use updated evidence instead of staying locked to the original selected time", () => {
  const first = followDepartureBestEffort(
    windows([
      [5.5, 15.5],
      [9.5, 19.5],
    ]),
    1,
    at(5),
    {
      ...options(),
      initialWindow: [at(5), at(15)],
    },
  );
  const second = followDepartureBestEffort(
    windows([
      [5.75, 15.75],
      [9.75, 19.75],
    ]),
    1,
    at(5),
    {
      ...options(1),
      previous: first.session,
    },
  );
  assert.equal(second.session.anchorAtMs, at(5.75));
  assert.equal(second.stops[1]?.atMs, at(9.75));
});

test("temporal refresh rejects ties, large drift and the next bus rather than rolling silently", () => {
  assert.equal(refreshDepartureTime(at(5), [at(5), at(15)], [at(4.5), at(5.5)]), null);
  assert.equal(refreshDepartureTime(at(5), [at(5), at(15)], [at(9), at(19)]), null);
  assert.equal(refreshDepartureTime(at(5), [at(5), at(6)], [at(6)]), null);
  assert.equal(refreshDepartureTime(at(5), [at(5)], [at(7)]), null);
  assert.equal(refreshDepartureTime(at(5), [at(5)], [at(5.5)]), at(5.5));
});

test("a missing call does not end subsequent information", () => {
  const result = followDepartureBestEffort(windows([[0], [], [9]]), 1, T, options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [T, null, at(9)],
  );
});

test("a call with several buses is resolved from the nearest chronological evidence", () => {
  const result = followDepartureBestEffort(windows([[0], [2, 12], [9]]), 1, T, options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [T, at(2), at(9)],
  );
});

test("a low-confidence fork without a pace reading stays a gap", () => {
  /*
   * One bus at the tapped call, two at the next and no segment pace yet: the same-rank slot
   * could be either of this departure or the one behind it, and a wrong static pick is shown
   * as this departure forever. Rank alone is not evidence, so the mid stop is a gap; when a
   * later bracket singleton or the forced alignment can name exactly one candidate it stands.
   */
  const result = followDepartureBestEffort(windows([[0], [2, 12]]), 1, T, options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [T, null],
  );
  assert.equal(result.stops[1]?.state, "no-prediction");
});

test("recent matched call memory resolves a later ambiguous prediction window", () => {
  const first = followDepartureBestEffort(windows([[5], [9]]), 1, at(5), options());
  const second = followDepartureBestEffort(windows([[5.2], [9.2, 19.2]]), 1, at(5), {
    ...options(1),
    previous: first.session,
  });
  assert.equal(second.stops[1]?.atMs, at(9.2));
  assert.equal(second.stops[1]?.state, "inferred");
});

test("a middle-stop tap also traces future ETAs at earlier calls the departure has not reached", () => {
  const result = followDepartureBestEffort(windows([[1], [5], [9], [13]]), 2, at(5), options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(1), at(5), at(9), at(13)],
  );
  assert.deepEqual(
    result.stops.map((stop) => stop.state),
    ["inferred", "anchor", "inferred", "inferred"],
  );
});

test("earlier route calls stay blank once their predicted arrival has passed", () => {
  const result = followDepartureBestEffort(windows([[5], [15], [25]]), 2, at(15), options(10));
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [null, at(15), at(25)],
  );
});

test("after the tap has passed, a remembered upcoming call continues the same run", () => {
  const first = followDepartureBestEffort(windows([[1], [5], [9], [13]]), 2, at(5), options());
  const second = followDepartureBestEffort(windows([[21], [25], [9.5], [13.5]]), 2, at(5), {
    ...options(9),
    previous: {
      ...first.session,
      memory: first.session.memory.map((m) => ({ ...m, seenAt: at(7) })),
    },
  });
  assert.deepEqual(
    second.stops.map((s) => s.atMs),
    [null, null, 9.5, 13.5].map((value) => (value === null ? null : at(value))),
  );
  assert.deepEqual(
    second.stops.map((s) => s.state),
    ["no-prediction", "no-prediction", "inferred", "inferred"],
  );
  assert.equal(
    second.session.anchorAtMs,
    at(5),
    "the selected departure keeps its original identity",
  );
});

test("missing current anchor data does not erase supported upcoming call matches", () => {
  const first = followDepartureBestEffort(windows([[5], [9], [13]]), 1, at(5), options());
  const second = followDepartureBestEffort(windows([[], [9.2], [13.2]]), 1, at(5), {
    ...options(1),
    previous: first.session,
  });
  assert.equal(second.stops[0]?.atMs, null);
  assert.deepEqual(
    second.stops.slice(1).map((s) => s.atMs),
    [9.2, 13.2].map(at),
  );
});

test("unknown past calls are never reconstructed or interpolated", () => {
  const result = followDepartureBestEffort(windows([[], [5], [9]]), 2, at(5), options(2));
  assert.equal(result.stops[0]?.atMs, null);
});

test("stale or failed current snapshots cannot supply current ETA cells", () => {
  const first = followDepartureBestEffort(windows([[1], [5], [9]]), 2, at(5), options());
  for (const observedAt of [at(0), Number.NEGATIVE_INFINITY]) {
    const next = followDepartureBestEffort(windows([[21], [25], [29]]), 2, at(5), {
      now: at(9),
      observedAt,
      previous: first.session,
    });
    assert.deepEqual(
      next.stops.map((s) => s.state),
      ["no-prediction", "no-prediction", "no-prediction"],
    );
  }
});

test("clock ticks do not renew future-match evidence age", () => {
  const first = followDepartureBestEffort(windows([[5], [9]]), 1, at(5), options());
  const tick = followDepartureBestEffort(windows([[5], [9]]), 1, at(5), {
    now: at(0.5),
    observedAt: T,
    previous: first.session,
  });
  assert.ok(tick.session.memory.every((m) => m.seenAt === T));
});

test("expired future-match memory cannot re-acquire a later bus", () => {
  const first = followDepartureBestEffort(windows([[1], [9], [13]]), 1, at(1), options());
  const next = followDepartureBestEffort(windows([[21], [9.2], [13.2]]), 1, at(1), {
    ...options(5),
    previous: first.session,
  });
  assert.ok(next.stops.every((s) => s.atMs === null));
});

test("remembered predictions expire once their ETAs have passed", () => {
  const first = followDepartureBestEffort(windows([[1], [5], [9]]), 2, at(5), options());
  const next = followDepartureBestEffort(windows([[], [], []]), 2, at(5), {
    ...options(100),
    previous: first.session,
  });
  assert.ok(next.stops.every((s) => s.atMs === null));
});

test("all emitted values are the operator’s published timestamps and stay ordered", () => {
  const data = windows([
    [3, 13, 23],
    [6, 16, 26],
    [10, 20, 30],
  ]);
  const result = followDepartureBestEffort(data, 2, at(16), options());
  const times = result.stops.flatMap((s) => (s.atMs === null ? [] : [s.atMs]));
  assert.deepEqual(times, [13, 16, 20].map(at));
  for (const stop of result.stops)
    if (stop.atMs !== null)
      assert.ok(data.find((s) => s.seq === stop.seq)!.times.includes(stop.atMs));
  for (let i = 1; i < times.length; i++) assert.ok(times[i]! >= times[i - 1]!);
});

test("a long segment whose travel time exceeds the headway still continues the chain", () => {
  const result = followDepartureBestEffort(
    windows([
      [5, 15],
      [25, 35],
    ]),
    1,
    at(5),
    options(),
  );
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(5), at(25)],
  );
});

test("single-prediction windows still continue the same bus", () => {
  const result = followDepartureBestEffort(windows([[5], [9], [13]]), 1, at(5), options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(5), at(9), at(13)],
  );
});

test("the second bus stays the second bus at every downstream call", () => {
  const data = windows([
    [5, 15, 25],
    [8, 18, 28],
    [12, 22, 32],
    [16, 26, 36],
  ]);
  const result = followDepartureBestEffort(data, 1, at(15), options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(15), at(18), at(22), at(26)],
  );
  assert.deepEqual(
    result.stops.map((s) => s.state),
    ["anchor", "inferred", "inferred", "inferred"],
  );
});

test("the third bus stays the third bus at every downstream call", () => {
  const data = windows([
    [5, 15, 25],
    [8, 18, 28],
    [12, 22, 32],
    [16, 26, 36],
  ]);
  const result = followDepartureBestEffort(data, 1, at(25), options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(25), at(28), at(32), at(36)],
  );
});

test("an ambiguous downstream window follows the same queue position, never the nearest bus", () => {
  assert.deepEqual(
    followDepartureBestEffort(
      windows([
        [5, 15],
        [9, 19],
      ]),
      1,
      at(5),
      options(),
    ).stops.map((s) => s.atMs),
    [at(5), at(9)],
  );
  assert.deepEqual(
    followDepartureBestEffort(
      windows([
        [5, 15],
        [9, 19],
      ]),
      1,
      at(15),
      options(),
    ).stops.map((s) => s.atMs),
    [at(15), at(19)],
  );
});

test("line following can cover a whole route from a middle tap when predictions remain current", () => {
  const buses = 3,
    stops = 12,
    headway = 10;
  const data = windows(
    Array.from({ length: stops }, (_, stop) =>
      Array.from({ length: buses }, (_, bus) => 5 + stop * 4 + bus * headway),
    ),
  );
  const followed = followDepartureBestEffort(data, 4, at(5 + 3 * 4 + headway), options());
  assert.equal(
    followed.stops.every((stop) => stop.atMs !== null),
    true,
  );
  const times = followed.stops.map((stop) => stop.atMs!);
  for (let i = 1; i < times.length; i++) assert.ok(times[i]! > times[i - 1]!);
  assert.deepEqual(
    times,
    Array.from({ length: stops }, (_, index) => at(5 + index * 4 + headway)),
  );
});

test("a failed continuity check stays a gap instead of taking another bus at that call", () => {
  const first = followDepartureBestEffort(windows([[5], [9], [13]]), 1, at(5), options());
  const next = followDepartureBestEffort(windows([[5.2], [19], [13.2]]), 1, at(5), {
    ...options(1),
    previous: first.session,
  });
  assert.deepEqual(
    next.stops.map((s) => s.atMs),
    [at(5.2), null, at(13.2)],
  );
  assert.equal(next.stops[1]?.state, "no-prediction");
  assert.equal(next.session.memory.find((m) => m.seq === 2)?.seenAt, T);
});

test("a partial refresh keeps later calls moving while an empty call stays empty", () => {
  const first = followDepartureBestEffort(windows([[5], [9], [13]]), 1, at(5), options());
  const next = followDepartureBestEffort(windows([[5.2], [], [13.2]]), 1, at(5), {
    ...options(1),
    previous: first.session,
  });
  assert.deepEqual(
    next.stops.map((s) => s.atMs),
    [at(5.2), null, at(13.2)],
  );
  const later = followDepartureBestEffort(windows([[5.2], [], [13.2]]), 1, at(5), {
    ...options(4),
    previous: next.session,
  });
  assert.deepEqual(
    later.stops.map((s) => s.atMs),
    [at(5.2), null, at(13.2)],
  );
});

test("past predictions are never retained in the session or re-emitted later", () => {
  const first = followDepartureBestEffort(windows([[1], [5], [9]]), 2, at(5), options());
  assert.ok(first.session.memory.every((m) => m.atMs >= at(0) - 3 * 60_000));
  const next = followDepartureBestEffort(windows([[21], [25], [29]]), 2, at(5), {
    ...options(9),
    previous: first.session,
  });
  assert.ok(next.stops.every((stop) => stop.atMs === null));
  assert.ok(next.session.memory.every((m) => m.atMs >= at(9) - 3 * 60_000));
});

test("a bus finishing ahead moves the followed departure up a rank without losing it", () => {
  const result = followDepartureBestEffort(
    windows([
      [5, 15, 25],
      [8, 18, 28],
      [22, 32],
    ]),
    1,
    at(15),
    options(),
  );
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(15), at(18), at(22)],
  );
  assert.deepEqual(
    result.stops.map((s) => s.state),
    ["anchor", "inferred", "inferred"],
  );
});

test("buses entering and leaving a window never move the followed departure onto a later bus", () => {
  const result = followDepartureBestEffort(
    windows([
      [22.56, 32.78, 40.95],
      [6.79, 25.15, 35.37],
      [9.82, 38.39, 46.56],
    ]),
    1,
    at(32.78),
    options(),
  );
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [32.78, 35.37, 38.39].map(at),
  );
});

test("a gap between matched calls does not inflate the expected one-segment pace", () => {
  const result = followDepartureBestEffort(windows([[5], [], [19], [24, 34]]), 1, at(5), options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(5), null, at(19), at(24)],
  );
});

test("on the first downstream call the forced counterpart decides over raw queue rank", () => {
  /*
   * The published queue at the next call is [8,14,16]. Rank alone would keep the tapped second
   * bus at the second slot (minute 14 — zero travel time, impossible to reconcile with the
   * queue published one call earlier). The only order-preserving alignment of both windows pairs
   * the first bus to minute 14 and the tapped departure to minute 16, so the forced counterpart
   * decides; rank is the fallback, not the first reading.
   */
  const result = followDepartureBestEffort(
    windows([
      [10, 14],
      [8, 14, 16],
    ]),
    1,
    at(14),
    options(),
  );
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(14), at(16)],
  );
  assert.deepEqual(
    result.stops.map((s) => s.state),
    ["anchor", "inferred"],
  );
});

test("follows every evidence-backed downstream call beyond 90 minutes from the tapped departure", () => {
  const result = followDepartureBestEffort(windows([[0], [40], [80], [120]]), 1, at(0), options());
  assert.deepEqual(
    result.stops.map((stop) => stop.atMs),
    [0, 40, 80, 120].map(at),
  );
  assert.ok(result.session.memory.some((memory) => memory.seq === 4 && memory.atMs === at(120)));
});

test("long-route memories remain available until their prediction has passed", () => {
  const previous = {
    anchorAtMs: at(0),
    anchorWindow: [at(0)],
    memory: [{ seq: 2, atMs: at(95), window: [at(95)], seenAt: at(0.5) }],
  };
  const result = followDepartureBestEffort(
    [
      { seq: 1, times: [at(0)] },
      { seq: 2, times: [] },
    ],
    1,
    at(0),
    { now: at(1), observedAt: at(1), previous },
  );
  assert.ok(result.session.memory.some((memory) => memory.seq === 2 && memory.atMs === at(95)));
});

test("a timetable call whose own bus is absent stays a gap rather than adopting the same-rank bus", () => {
  /*
   * Scheduled departures publish a static list of every upcoming bus at each call. The tapped
   * departure (minute 10 at the origin) is absent from the next call's list, so the same-rank
   * slot holds the FOLLOWING departure. Rank alone is not evidence of this bus; adopting 24
   * would print the wrong departure's scheduled time all the way down the line.
   */
  const result = followDepartureBestEffort(
    windows([
      [0, 10, 20, 30],
      [4, 24, 34],
      [8, 18, 28, 38],
    ]),
    1,
    at(10),
    options(),
  );
  assert.equal(result.stops[0]?.atMs, at(10));
  assert.equal(result.stops[1]?.atMs, null);
  assert.equal(result.stops[2]?.atMs, at(18));
});

test("a pace candidate beyond the drift bound is not adopted as this departure", () => {
  /*
   * The tapped scheduled departure matched a first downstream call, establishing its pace. At
   * the last call its own entry is unpublished and the only published times belong to the
   * following departures. The nearest of them is more than the drift bound away from the pace
   * prediction, so no decisive margin can promote it as this departure; the call stays a gap.
   */
  const result = followDepartureBestEffort(
    windows([
      [0, 10],
      [4, 14],
      [8, 28],
    ]),
    1,
    at(10),
    options(),
  );
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(10), at(14), null],
  );
  assert.equal(result.stops[2]?.state, "no-prediction");
});

test("a scheduled departure absent from downstream windows never inherits the far edge of the tracked feed", () => {
  /*
   * KMB lists only the tracked buses at each call. The tapped scheduled row is the last one at
   * the tapped call; downstream calls carry no trace of it until the feed starts tracking the
   * run — except for a lone far-future bus near the end of the listing (another departure's
   * time). Neither elimination nor the forced pass may print that time as this one, so the
   * mid stops stay gaps in that window.
   */
  const result = followDepartureBestEffort(windows([[5, 12, 20], [], [], [33]]), 1, at(20), {
    ...options(),
    scheduledAnchor: true,
    initialWindow: [at(5), at(12), at(20)],
  });
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [at(20), null, null, null],
  );
  assert.deepEqual(
    result.stops.map((s) => s.state),
    ["anchor", "no-prediction", "no-prediction", "no-prediction"],
  );
});

test("a scheduled anchor renews only its own exact time, never a nearby-drift substitute", () => {
  /*
   * A static scheduled time never moves; if the published row at a call is replaced by a
   * time 0.5 minute later it belongs to the next trip, not this one. A live anchor may take
   * the drift; a scheduled anchor may not.
   */
  const first = followDepartureBestEffort(windows([[5], [9]]), 1, at(5), {
    ...options(),
    scheduledAnchor: true,
  });
  const live = followDepartureBestEffort(windows([[5], [9]]), 1, at(5), options());
  assert.equal(live.stops[1]?.atMs, at(9));
  assert.equal(first.stops[1]?.atMs, at(9));
  const remembered = {
    ...first.session,
    memory: first.session.memory.map((m) => ({ ...m, seenAt: at(7) })),
  };
  const second = followDepartureBestEffort(windows([[5.5], [9.5]]), 1, at(5), {
    ...options(8),
    scheduledAnchor: true,
    previous: remembered,
  });
  assert.equal(second.stops[1]?.atMs, null, "the drifted 9.5 is not this scheduled trip");
  const liveRemembered = {
    ...live.session,
    memory: live.session.memory.map((m) => ({ ...m, seenAt: at(7) })),
  };
  const secondLive = followDepartureBestEffort(windows([[5.5], [9.5]]), 1, at(5), {
    ...options(8),
    previous: liveRemembered,
  });
  assert.equal(secondLive.stops[1]?.atMs, at(9.5), "a live anchor takes the bounded drift");
});
