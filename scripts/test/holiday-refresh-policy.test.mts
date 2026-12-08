import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  coversNextQuarterWithMargin,
  holidayRefreshOptions,
} from "../lib/holiday-refresh-policy.mts";

test("quarterly non-due runs retain the existing government calendar", () => {
  assert.deepEqual(holidayRefreshOptions("false", [], true), { skip: true });
  assert.deepEqual(holidayRefreshOptions(undefined), { skip: false });
  assert.deepEqual(holidayRefreshOptions("false", ["--refresh"], false), { skip: false });
});

test("a scheduled holiday skip fails closed when no prior calendar exists", () => {
  assert.throws(
    () => holidayRefreshOptions("false", [], false),
    /public-holidays\.json is missing/,
  );
});

test("the committed government calendar covers the next quarterly interval with margin", () => {
  const calendar = JSON.parse(
    readFileSync(
      new URL("../../packages/domain/src/data/public-holidays.json", import.meta.url),
      "utf8",
    ),
  ) as {
    holidays: string[];
  };
  assert.equal(coversNextQuarterWithMargin(calendar.holidays, "2026-11-29T00:00:00.000Z"), true);
});

test("fresh government data must reach 120 days beyond capture for quarterly use plus margin", () => {
  const capturedAt = "2026-01-01T12:00:00.000Z";
  assert.equal(coversNextQuarterWithMargin(["2026-05-01"], capturedAt), true);
  assert.equal(coversNextQuarterWithMargin(["2026-04-30"], capturedAt), false);
  assert.equal(coversNextQuarterWithMargin([], capturedAt), false);
  assert.equal(coversNextQuarterWithMargin(["2026-05-01"], "not-a-date"), false);
});
