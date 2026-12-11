import { test } from "node:test";
import assert from "node:assert/strict";
import {
  followDepartureBestEffort,
  refreshDepartureTime,
  type FollowSession,
} from "../src/bestEffortTimeline.js";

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

test("a bus that left a call does not come back on a later snapshot", () => {
  /*
   * The rider tapped the second of three buses. At minute 1 its own row is gone from the next
   * call and the bus behind it sits in that slot; at minute 4.5, past the moment a republished
   * row could still be this bus, the window is unchanged. The slot now holds the FOLLOWING
   * departure's time. Re-attaching it would print another bus's arrival under this one, so the
   * call stays a gap for as long as the departure that left it is being followed.
   */
  const first = followDepartureBestEffort(
    windows([
      [5, 15, 25],
      [9, 19, 29],
      [13, 23, 33],
    ]),
    1,
    at(15),
    options(),
  );
  assert.equal(first.stops[1]?.atMs, at(19));
  const lost = followDepartureBestEffort(
    windows([
      [5, 15, 25],
      [9, 29, 39],
      [13, 33, 43],
    ]),
    1,
    at(15),
    {
      ...options(1),
      previous: first.session,
    },
  );
  assert.equal(lost.stops[1]?.atMs, null);
  const later = followDepartureBestEffort(
    windows([
      [5, 15, 25],
      [9, 29, 39],
      [13, 33, 43],
    ]),
    1,
    at(15),
    {
      ...options(4.5),
      previous: lost.session,
    },
  );
  assert.equal(later.stops[1]?.atMs, null, "29 is the following bus, not the followed one");
  assert.equal(later.stops[1]?.reason, "unmatched");
});

test("a row republished inside the snap budget is the same bus", () => {
  const first = followDepartureBestEffort(windows([[5], [9], [13]]), 1, at(5), options());
  // One failed read: the same bus is back, a minute later, at the same call.
  const back = followDepartureBestEffort(windows([[5.2], [10], [13.2]]), 1, at(5), {
    ...options(1),
    previous: first.session,
  });
  assert.equal(back.stops[1]?.atMs, at(10), "a republished row inside three minutes is ours");
});

test("a call whose own times cannot be matched says so, and one with no times says that instead", () => {
  /*
   * Two different blanks, and they are told apart. The last call publishes exactly one time,
   * 90 minutes out, while the tapped departure is the fourth bus of the list and has already
   * been watched reaching the second call at minute 12: nothing about that run puts it at 90,
   * so the number belongs to a later departure. The empty call in the middle is simply no data.
   */
  const result = followDepartureBestEffort(windows([[0], [12], [], [90]]), 1, T, options());
  assert.equal(result.stops[1]?.atMs, at(12));
  assert.equal(result.stops[2]?.atMs, null);
  assert.equal(result.stops[2]?.reason, "no-times");
  assert.equal(result.stops[3]?.atMs, null);
  assert.equal(result.stops[3]?.reason, "unmatched");
});

test("a single-slot call never moves the departure backwards in the queue", () => {
  // The queue at the next call holds one bus. It can be this departure (if the bus ahead finished)
  // only when this departure was the first one; from a later slot it is another bus.
  const result = followDepartureBestEffort(windows([[5, 15], [21], [25]]), 1, at(15), options());
  assert.equal(result.stops[1]?.atMs, null);
});

test("a timetable that reprints an empty minute is matched by queue position, not by arithmetic", () => {
  /*
   * Citybus and NLB timetables reprint minute 0 at several calls: every bus "arrives" at the
   * hour. The order still says which bus follows which, so the tapped departure keeps the same
   * rank while the minute stays where it was.
   */
  const result = followDepartureBestEffort(
    windows([
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]),
    2,
    T,
    { ...options(), scheduledAnchor: true, initialWindow: [T, T, T, T] },
  );
  assert.deepEqual(
    result.stops.map((stop) => stop.atMs),
    [T, T, T],
  );
});

test("every shown time carries whether the operator published it live or as a timetable", () => {
  const result = followDepartureBestEffort(
    [
      { seq: 1, times: [at(5)], scheduled: [at(5)] },
      { seq: 2, times: [at(9)] },
      { seq: 3, times: [at(13)] },
    ],
    1,
    at(5),
    options(),
  );
  assert.equal(result.stops[0]?.basis, "scheduled", "the tap was a timetable row");
  assert.equal(result.stops[1]?.basis, "live", "the next call is a real prediction");
  assert.equal(result.stops[2]?.basis, "live");
});

test("a gap says whether the call published nothing or published none of this departure's times", () => {
  const empty = followDepartureBestEffort(windows([[5], [], [13]]), 1, at(5), options());
  assert.equal(empty.stops[1]?.atMs, null);
  assert.equal(empty.stops[1]?.reason, "no-times");
  const unmatched = followDepartureBestEffort(windows([[0], [12], [], [90]]), 1, T, options());
  assert.equal(unmatched.stops[3]?.reason, "unmatched");
});

test("a scheduled departure only second call is jumped past regardless of the clock", () => {
  // At now = 0 the origin time (minute 10) is still ahead, but the bus reaches call 2 at 14,
  // which is later than that origin time: calls 1 and 2 are behind the bus and must show.
  const result = followDepartureBestEffort(windows([[10], [14], [18]]), 1, at(10), {
    ...options(),
    scheduledAnchor: true,
  });
  assert.deepEqual(
    result.stops.map((stop) => stop.atMs),
    [at(10), at(14), at(18)],
  );
});

test("an unusable invocation still reports its gaps instead of throwing", () => {
  /*
   * Defensive edges: a call list with no stops, an anchor sequence the list does not contain, an
   * unknown clock and a non-finite selection all have to answer, because the line view renders
   * whatever comes back. A lost call also has to say *why* it is blank, so these answers are
   * gaps with reasons rather than silent empty rows.
   */
  const cases: Array<[string, Parameters<typeof followDepartureBestEffort>]> = [
    ["no stops", [[], 1, at(5), options()]],
    ["anchor not in the list", [windows([[5], [9]]), 9, at(5), options()]],
    ["no predictions at all", [windows([[], [], []]), 2, at(5), options()]],
    ["unknown clock", [windows([[5], [9]]), 1, at(5), { now: Number.NaN, observedAt: at(0) }]],
    ["non-finite selection", [windows([[5], [9]]), 1, Number.NaN, options()]],
  ];
  for (const [name, args] of cases) {
    const result = followDepartureBestEffort(...args);
    assert.ok(Array.isArray(result.stops), name);
    for (const stop of result.stops)
      assert.ok(
        stop.atMs !== null || stop.reason === "no-times" || stop.reason === "unmatched",
        `${name}: a blank call must still say why it is blank`,
      );
  }
  const missing = followDepartureBestEffort(...cases[1]![1]);
  assert.deepEqual(
    missing.stops.map((stop) => stop.reason),
    ["unmatched", "unmatched"],
  );
});

test("a single call, an anchor at the end and a lone-window call are all handled", () => {
  assert.deepEqual(
    followDepartureBestEffort(windows([[5]]), 1, at(5), options()).stops.map((s) => s.atMs),
    [at(5)],
  );
  // Tapping the last call still traces the calls before it.
  assert.deepEqual(
    followDepartureBestEffort(windows([[5], [9], [13]]), 3, at(13), options()).stops.map(
      (s) => s.atMs,
    ),
    [at(5), at(9), at(13)],
  );
  const only = followDepartureBestEffort(windows([[]]), 1, at(5), options());
  assert.equal(only.stops[0]?.atMs, null);
  assert.equal(only.stops[0]?.reason, "no-times");
});

test("a carried session survives a JSON round trip unchanged", () => {
  /*
   * The session is held in React memory, but it is plain data and may be serialised (tests,
   * devtools, a future offline store). A new field that cannot survive that must not change the
   * answer, and the two maps this version added must therefore be arrays on the wire.
   */
  const first = followDepartureBestEffort(
    windows([
      [5, 15],
      [9, 19],
      [13, 23],
    ]),
    1,
    at(15),
    options(),
  );
  const second = followDepartureBestEffort(
    windows([
      [5, 15],
      [9, 19],
      [13, 23],
    ]),
    1,
    at(15),
    {
      ...options(1),
      previous: JSON.parse(JSON.stringify(first.session)),
    },
  );
  const direct = followDepartureBestEffort(
    windows([
      [5, 15],
      [9, 19],
      [13, 23],
    ]),
    1,
    at(15),
    {
      ...options(1),
      previous: first.session,
    },
  );
  assert.deepEqual(second, direct);
});

test("following a long route stays linear in the number of calls", () => {
  /*
   * A cross-harbour route publishes a hundred calls and the view polls every 25 seconds. The
   * alignment is a matrix per downstream call, so this is the case that would turn a screen into
   * a battery problem if the chain ever re-scanned its whole history.
   */
  const calls = 120,
    buses = 5,
    headway = 9,
    step = 2;
  const truth = Array.from({ length: buses }, (_, bus) =>
    Array.from({ length: calls }, (_, call) => bus * headway + call * step),
  );
  const windowAt = (call: number, nowMin: number) =>
    truth
      .map((row) => row[call]!)
      .filter((t) => t >= nowMin - 3)
      .slice(0, 3);
  const tapCall = 10,
    tapBus = 2;
  let session: FollowSession | undefined;
  let future = 0,
    gaps = 0;
  const started = performance.now();
  for (
    let nowMin = truth[tapBus]![tapCall]!;
    nowMin <= truth[tapBus]![tapCall]! + 60;
    nowMin += 25 / 60
  ) {
    const result = followDepartureBestEffort(
      Array.from({ length: calls }, (_, call) => ({
        seq: call + 1,
        times: windowAt(call, nowMin).map(at),
      })),
      tapCall + 1,
      at(truth[tapBus]![tapCall]!),
      {
        now: at(nowMin),
        observedAt: at(nowMin),
        previous: session,
        initialWindow: truth.map((row) => row[tapCall]!).map(at),
      },
    );
    session = result.session;
    for (const stop of result.stops) {
      if (truth[tapBus]![stop.seq - 1]! < nowMin - 3) continue;
      future++;
      if (stop.atMs === null) gaps++;
      else assert.equal(stop.atMs, at(truth[tapBus]![stop.seq - 1]!), "wrong bus on a long route");
    }
  }
  assert.ok(future > 10_000, `expected the whole route to be followed, saw ${future} cells`);
  assert.ok(gaps / future < 0.01, `gaps should be rare on a consistent feed, saw ${gaps}`);
  assert.ok(
    performance.now() - started < 5_000,
    "144 polls of 120 calls should take well under 5 s",
  );
});

test("a long session never grows without bound", () => {
  const windowAt = (call: number, nowMin: number) => [
    at(nowMin + 3 + (call % 7)),
    at(nowMin + 12 + (call % 5)),
    at(nowMin + 25),
  ];
  let session: FollowSession | undefined;
  for (let tick = 0; tick < 400; tick++) {
    const nowMin = tick * 0.25;
    session = followDepartureBestEffort(
      Array.from({ length: 40 }, (_, call) => ({ seq: call + 1, times: windowAt(call, nowMin) })),
      1,
      at(nowMin + 3),
      { now: at(nowMin), observedAt: at(nowMin), previous: session },
    ).session;
  }
  assert.ok(session!.memory.length <= 41, "one memory entry per call at most");
  assert.ok((session!.snappedAt ?? []).length <= 41, "one loss entry per call at most");
  assert.ok((session!.boundAt ?? []).length <= 41, "one estimate per call at most");
});

test("freshness ends exactly one minute after the feed was read", () => {
  /*
   * The view re-renders on a 15-second tick, so the freshness rule is what stops an old snapshot
   * from being repainted as if it were current. Its boundary is part of the contract: a feed read
   * exactly a minute ago still answers, a millisecond later it does not, and the times are never
   * silently replaced by older ones.
   */
  const fresh = (ageMs: number) =>
    followDepartureBestEffort(windows([[5], [9], [13]]), 1, at(5), {
      now: at(0),
      observedAt: at(0) - ageMs,
    }).stops.map((s) => s.atMs);

  assert.deepEqual(fresh(59_999), [at(5), at(9), at(13)]);
  assert.deepEqual(fresh(60_000), [at(5), at(9), at(13)]);
  assert.deepEqual(fresh(60_001), [null, null, null]);
});

test("a call that lost its row is not revived by a bus from a later headway", () => {
  /*
   * A failed read looks like the departure vanishing for a snapshot. The operator republishing
   * the same time inside the snap budget is that departure coming back. A number from a whole
   * headway later is the next bus, and must stay a gap rather than be adopted as this one.
   * Two buses twenty minutes apart, five minutes between calls: this one is 9, 14, 19.
   */
  const first = followDepartureBestEffort(windows([[9, 29], [34], [19, 39]]), 1, at(9), options());
  assert.deepEqual(
    first.stops.map((s) => s.atMs),
    [at(9), null, at(19)],
  );

  const republished = followDepartureBestEffort(
    windows([
      [9, 29],
      [14, 34],
      [19, 39],
    ]),
    1,
    at(9),
    { ...options(1), previous: first.session },
  );
  assert.deepEqual(
    republished.stops.map((s) => s.atMs),
    [at(9), at(14), at(19)],
    "the same departure republished is followed again",
  );

  for (const nextBus of [[54], [34]]) {
    const later = followDepartureBestEffort(windows([[9, 29], nextBus, [19, 39]]), 1, at(9), {
      ...options(1),
      previous: first.session,
    });
    assert.equal(
      later.stops[1]?.atMs,
      null,
      `a bus a headway later (${nextBus.join(",")}) is not this departure`,
    );
  }
});

test("a tapped departure missing from its own call is never guessed at", () => {
  /*
   * The tap names a time, not a bus. If the feed does not list that time at the tapped call, the
   * only honest answer is that this departure cannot be followed — picking the nearest published
   * time would follow a different bus for the whole trip.
   */
  const result = followDepartureBestEffort(windows([[30], [30], [30]]), 1, at(9), options());
  assert.deepEqual(
    result.stops.map((s) => s.atMs),
    [null, null, null],
  );
  assert.deepEqual(
    result.stops.map((s) => s.reason),
    ["unmatched", "unmatched", "unmatched"],
  );
});
