import { test } from "node:test";
import assert from "node:assert/strict";

import {
  MIN_DISPATCH_INTERVAL_MS,
  decideFeedRevision,
  dispatchAllowed,
  emptyFeedWatchState,
  feedRevisionUrl,
  parseFeedRevisionDate,
  parseFeedWatchState,
} from "../src/index.js";

/**
 * The feed-change trigger's rules.
 *
 * The Worker runs these on a two-hour schedule and dispatches the Citybus gate from them, so
 * the interesting cases are the ones where a wrong answer would either flood GitHub with runs
 * or silently stop evaluating: an unreadable marker, no baseline, a revision that moved
 * backwards, and a store that returns junk.
 */

test("the revision marker is read only when it is a real ISO date", () => {
  assert.equal(parseFeedRevisionDate("2026-11-18"), "2026-11-18");
  assert.equal(parseFeedRevisionDate("DATA_LAST_UPDATED_DATE\n2026-11-18\n"), "2026-11-18");
  // Shape matches but the date does not exist: 2026 has no 13th month, nor a 45th day.
  assert.equal(parseFeedRevisionDate("2026-13-45"), null);
  assert.equal(parseFeedRevisionDate("2026-02-30"), null);
  assert.equal(parseFeedRevisionDate(findableMalformedBody()), null);
  assert.equal(parseFeedRevisionDate(""), null);
  assert.equal(parseFeedRevisionDate(null), null);
  assert.equal(parseFeedRevisionDate(undefined), null);
});

function findableMalformedBody() {
  // A truncated or substituted body must not be mistaken for a revision.
  return "<html><body>503 Service Unavailable</body></html>";
}

test("the revision URL stays under the feed base and does not double slashes", () => {
  assert.equal(
    feedRevisionUrl(),
    "https://static.data.gov.hk/td/pt-headway-en/DATA_LAST_UPDATED_DATE.csv",
  );
  assert.equal(
    feedRevisionUrl("https://mirror.example/gtfs-en/"),
    "https://mirror.example/gtfs-en/DATA_LAST_UPDATED_DATE.csv",
  );
});

test("a first observation records a baseline and evaluates once", () => {
  const decision = decideFeedRevision(null, "2026-11-18");
  assert.equal(decision.outcome, "first-observation");
  assert.equal(decision.dispatch, true);
  assert.equal(decision.revision, "2026-11-18");
  assert.equal(decision.previous, null);
});

test("an unchanged revision does not dispatch", () => {
  const decision = decideFeedRevision("2026-11-18", "2026-11-18");
  assert.equal(decision.outcome, "unchanged");
  assert.equal(decision.dispatch, false);
});

test("a forward revision dispatches, and day granularity still compares correctly", () => {
  assert.equal(decideFeedRevision("2026-11-18", "2026-11-19").outcome, "changed");
  assert.equal(decideFeedRevision("2026-11-18", "2026-11-19").dispatch, true);
  // String order and date order agree on ISO dates, including across a month boundary.
  assert.equal(decideFeedRevision("2026-11-30", "2026-12-01").dispatch, true);
});

test("a revision that moves backwards keeps the baseline and does not dispatch", () => {
  const decision = decideFeedRevision("2026-11-19", "2026-11-18");
  assert.equal(decision.outcome, "older-revision");
  assert.equal(decision.dispatch, false);
  // `revision` reports what the mirror served; `previous` reports what must be kept.
  assert.equal(decision.revision, "2026-11-18");
  assert.equal(decision.previous, "2026-11-19");
});

test("an unreadable marker is unknown, never 'unchanged' and never a date", () => {
  const decision = decideFeedRevision("2026-11-18", null);
  assert.equal(decision.outcome, "unreadable");
  assert.equal(decision.dispatch, false);
  assert.equal(decision.revision, null);
  // The previous baseline survives a failed probe, so the next forward move is still caught.
  assert.equal(decision.previous, "2026-11-18");
  // A first-ever probe that fails has no baseline to keep.
  assert.equal(decideFeedRevision(null, null).previous, null);
});

test("dispatch is rate-limited so a manual poke cannot start a dispatch storm", () => {
  const now = new Date("2026-12-01T09:00:00Z");
  assert.equal(dispatchAllowed(null, now), true);
  assert.equal(dispatchAllowed("not-a-date", now), true);
  const justNow = new Date(now.getTime() - 60_000).toISOString();
  assert.equal(dispatchAllowed(justNow, now), false);
  const longAgo = new Date(now.getTime() - MIN_DISPATCH_INTERVAL_MS - 1).toISOString();
  assert.equal(dispatchAllowed(longAgo, now), true);
});

test("stored state degrades to no-baseline rather than throwing", () => {
  assert.deepEqual(parseFeedWatchState(null), emptyFeedWatchState());
  assert.deepEqual(parseFeedWatchState(""), emptyFeedWatchState());
  assert.deepEqual(parseFeedWatchState("{not json"), emptyFeedWatchState());
  assert.deepEqual(parseFeedWatchState("null"), emptyFeedWatchState());
  // Partially written state keeps whatever is well-formed.
  const partial = parseFeedWatchState(JSON.stringify({ lastEvaluatedRevision: "2026-11-18" }));
  assert.equal(partial.lastEvaluatedRevision, "2026-11-18");
  assert.equal(partial.lastDispatchedAt, null);
  assert.equal(partial.lastProbe, null);
});
