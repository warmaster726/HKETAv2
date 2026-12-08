import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decideFeedRevisionForRun,
  loadFeedWatchState,
  recordEvaluatedRevision,
  saveFeedWatchState,
} from "../lib/feed-revision.mts";

/**
 * The durable half of the feed-change trigger.
 *
 * The workflow restores this state file from `actions/cache`, so the cases that matter are the
 * ones where a cache miss or a dead feed could either re-run the expensive evaluation or quietly
 * stop evaluating: no file, a corrupt file, an unreadable marker, and a revision that moved
 * backwards. Nothing here reaches the network.
 */

const REVISION = (date: string): string => `DATA_LAST_UPDATED_DATE\n${date}\n`;

function workspace(): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "feed-watch-"));
  return {
    path: join(dir, "state.json"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function stubFetch(body: string | null, status = 200): Array<{ url: string; init?: RequestInit }> {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (body === null) throw new Error("network down");
    return new Response(body, { status });
  }) as typeof fetch;
  return calls;
}

test("a cache miss evaluates once and records the baseline", async () => {
  const w = workspace();
  try {
    const calls = stubFetch(REVISION("2026-11-18"));
    const first = await decideFeedRevisionForRun({}, w.path, new Date("2026-12-01T08:00:00Z"));
    assert.equal(first.outcome, "first-observation");
    assert.equal(first.evaluate, true);
    assert.equal(first.revision, "2026-11-18");
    // Exactly one probe, and it is the small revision marker, not the feed.
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /DATA_LAST_UPDATED_DATE\.csv$/);

    // Nothing is recorded by the gate itself: only a clean evaluation advances the baseline.
    recordEvaluatedRevision(w.path, first.revision, new Date("2026-12-01T08:05:00Z"));
    const second = await decideFeedRevisionForRun({}, w.path, new Date("2026-12-01T10:00:00Z"));
    assert.equal(second.outcome, "unchanged");
    assert.equal(second.evaluate, false);
    assert.equal(second.previous, "2026-11-18");
  } finally {
    w.cleanup();
  }
});

test("a forward revision evaluates and the state file follows", async () => {
  const w = workspace();
  try {
    stubFetch(REVISION("2026-11-18"));
    await decideFeedRevisionForRun({}, w.path, new Date("2026-12-01T08:00:00Z"));

    recordEvaluatedRevision(w.path, "2026-11-18", new Date("2026-12-01T08:05:00Z"));

    stubFetch(REVISION("2026-11-20"));
    const moved = await decideFeedRevisionForRun({}, w.path, new Date("2026-12-01T10:00:00Z"));
    assert.equal(moved.outcome, "changed");
    assert.equal(moved.evaluate, true);
    // Still the old baseline: the evaluation has not succeeded yet.
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, "2026-11-18");
    recordEvaluatedRevision(w.path, moved.revision, new Date("2026-12-01T10:20:00Z"));
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, "2026-11-20");
  } finally {
    w.cleanup();
  }
});

test("a corrupt or missing state file degrades to no baseline, not a crash", async () => {
  const w = workspace();
  try {
    stubFetch(REVISION("2026-11-18"));
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, null);

    saveFeedWatchState(w.path, {
      lastEvaluatedRevision: null,
      lastDispatchedAt: null,
      lastProbe: null,
    });
    writeFileSync(w.path, "{not json");
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, null);

    const result = await decideFeedRevisionForRun({}, w.path);
    assert.equal(result.outcome, "first-observation");
    assert.equal(result.evaluate, true);
  } finally {
    w.cleanup();
  }
});

test("an unreadable marker keeps the baseline and does not evaluate", async () => {
  const w = workspace();
  try {
    saveFeedWatchState(w.path, {
      lastEvaluatedRevision: "2026-11-18",
      lastDispatchedAt: "2026-12-01T08:00:00.000Z",
      lastProbe: null,
    });
    stubFetch("<html>503</html>", 503);

    const result = await decideFeedRevisionForRun({}, w.path, new Date("2026-12-01T10:00:00Z"));
    assert.equal(result.outcome, "unreadable");
    assert.equal(result.evaluate, false);
    assert.equal(result.revision, null);
    assert.match(result.reason, /HTTP 503/);
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, "2026-11-18");
  } finally {
    w.cleanup();
  }
});

test("a revision that moves backwards does not evaluate", async () => {
  const w = workspace();
  try {
    saveFeedWatchState(w.path, {
      lastEvaluatedRevision: "2026-11-20",
      lastDispatchedAt: "2026-12-01T08:00:00.000Z",
      lastProbe: null,
    });
    stubFetch(REVISION("2026-11-18"));
    const result = await decideFeedRevisionForRun({}, w.path);
    assert.equal(result.outcome, "older-revision");
    assert.equal(result.evaluate, false);
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, "2026-11-20");
  } finally {
    w.cleanup();
  }
});

test("a failed evaluation is retried instead of being remembered as done", async () => {
  const w = workspace();
  try {
    // Cycle 1: the revision is new, the evaluation starts and then fails before recording.
    stubFetch(REVISION("2026-11-18"));
    const first = await decideFeedRevisionForRun({}, w.path, new Date("2026-12-01T08:00:00Z"));
    assert.equal(first.evaluate, true);
    // No recordEvaluatedRevision() call: the workflow only records after a clean run.
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, null);

    // Cycle 2 must ask for the same evaluation again rather than skipping it.
    const retry = await decideFeedRevisionForRun({}, w.path, new Date("2026-12-01T10:00:00Z"));
    assert.equal(retry.outcome, "first-observation");
    assert.equal(retry.evaluate, true);
  } finally {
    w.cleanup();
  }
});

test("recording never moves the baseline backwards", async () => {
  const w = workspace();
  try {
    recordEvaluatedRevision(w.path, "2026-11-20");
    // An overlapping run that started earlier and finished late must not undo the newer baseline.
    recordEvaluatedRevision(w.path, "2026-11-18");
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, "2026-11-20");
    recordEvaluatedRevision(w.path, null);
    assert.equal(loadFeedWatchState(w.path).lastEvaluatedRevision, "2026-11-20");
  } finally {
    w.cleanup();
  }
});
