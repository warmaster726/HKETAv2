import assert from "node:assert/strict";
import test from "node:test";
import {
  CTB_MOBILE_REFRESH_WINDOW_MS,
  ctbMobileCensusRefreshMode,
  ctbMobileCensusTargets,
  ctbMobileNamesRefreshMode,
  ctbMobileNameTargets,
} from "../lib/ctb-mobile-cache-policy.mts";

const NOW = Date.parse("2026-12-09T00:00:00.000Z");
const recent = new Date(NOW - 24 * 60 * 60 * 1000).toISOString();
const old = new Date(NOW - CTB_MOBILE_REFRESH_WINDOW_MS - 1).toISOString();
const numbers = { "1": [{ key: "1-A-1" }], "2": [{ key: "2-A-1" }] };

test("Citybus census reuses only a complete fresh census", () => {
  assert.equal(
    ctbMobileCensusRefreshMode({ numbers, fetchedAt: recent, refreshErrors: {} }, NOW),
    "reuse",
  );
  assert.equal(
    ctbMobileCensusRefreshMode({ numbers, fetchedAt: old, refreshErrors: {} }, NOW),
    "refresh",
  );
  assert.equal(ctbMobileCensusRefreshMode(undefined, NOW), "refresh");
  assert.equal(ctbMobileCensusRefreshMode({ numbers: null }, NOW), "refresh");
  assert.equal(
    ctbMobileCensusRefreshMode(
      { numbers: { "1": [{ key: "1-A-1" }] }, fetchedAt: recent, refreshErrors: {} },
      NOW,
      CTB_MOBILE_REFRESH_WINDOW_MS,
      ["1", "2"],
    ),
    "retry",
    "a fresh cache that does not cover the current route universe is not reusable",
  );
});

test("Citybus census resumes failed routes inside the progress window, then refreshes fully", () => {
  assert.equal(
    ctbMobileCensusRefreshMode(
      { numbers, fetchedAt: old, refreshErrors: { "2": "ECONNRESET" }, refreshProgressAt: recent },
      NOW,
    ),
    "retry",
  );
  assert.equal(
    ctbMobileCensusRefreshMode(
      { numbers, fetchedAt: old, refreshErrors: { "2": "ECONNRESET" }, refreshProgressAt: old },
      NOW,
    ),
    "refresh",
    "a persistent failure must not keep the rest of the census stale forever",
  );
  assert.equal(
    ctbMobileCensusRefreshMode(
      { numbers, fetchedAt: recent, refreshErrors: { "2": "ECONNRESET" } },
      NOW,
    ),
    "retry",
    "a pre-progress-timestamp cache may resume within its last complete window",
  );
});

test("English names use the same bounded resume policy", () => {
  assert.equal(
    ctbMobileNamesRefreshMode({ numbers, namesAt: recent, nameErrors: {} }, NOW),
    "reuse",
  );
  assert.equal(
    ctbMobileNamesRefreshMode(
      { numbers, namesAt: old, nameErrors: { "2": "timeout" }, namesProgressAt: recent },
      NOW,
    ),
    "retry",
  );
  assert.equal(
    ctbMobileNamesRefreshMode(
      { numbers, namesAt: old, nameErrors: { "2": "timeout" }, namesProgressAt: old },
      NOW,
    ),
    "refresh",
  );
  assert.equal(
    ctbMobileNamesRefreshMode(
      { numbers: { "1": [{ key: "1-A-1" }] }, namesAt: recent, nameErrors: {} },
      NOW,
      CTB_MOBILE_REFRESH_WINDOW_MS,
      ["1", "2"],
    ),
    "retry",
    "English names cannot be complete while a current route is absent from the census",
  );
});

test("resume targets only missing/failed work; a forced pass covers all current numbers", () => {
  const codes = ["1", "2", "3"];
  const currentNumbers = { ...numbers, "3": { error: "missing" } };
  assert.deepEqual(ctbMobileCensusTargets(currentNumbers, { "2": "timeout" }, codes, false), [
    "2",
    "3",
  ]);
  assert.deepEqual(ctbMobileCensusTargets(currentNumbers, { "2": "timeout" }, codes, true), codes);
  assert.deepEqual(ctbMobileNameTargets(numbers, { "2": "timeout" }, ["1", "2", "3"], false), [
    "2",
  ]);
  assert.deepEqual(
    ctbMobileNameTargets(numbers, {}, ["1", "2", "3"], false),
    ["1", "2"],
    "without an error record the safe fallback is a full known-number pass",
  );
});
