import { test } from "node:test";
import assert from "node:assert/strict";

import { diffPatternStops, patternAtStop, variantLabel } from "../src/index.js";
import type { RouteEntry } from "../src/types.js";

/**
 * Which pattern a bus is on, decided by the kerb it answered for.
 *
 * Citybus publishes one route per number and says nothing about a second journey, so the
 * catalogue carries the operator's other stop tables as rows of their own. Two of those often
 * share both termini — 6 runs Central to Stanley either way — which leaves the destination
 * and the switcher equally unable to say which is which. The only evidence in the feed is the
 * stop: a bus that answered for a kerb only one pattern calls at is on that pattern.
 */

const entry = (overrides: Partial<RouteEntry>): RouteEntry => ({
  operator: "CTB",
  code: "6",
  direction: "O",
  origin: { en: "Central (Exchange Square)", tc: "中環（交易廣場）", sc: null },
  destination: { en: "Stanley Market", tc: "赤柱市場", sc: null },
  ...overrides,
});

const primary = entry({});
const viaTaiHang = entry({
  variant: 1,
  description: { en: "via Tai Hang Road", tc: "經大坑道", sc: "经大坑道" },
  stops: ["001", "002", "TAI_HANG", "003"],
  onlyStops: ["TAI_HANG"],
});

test("a kerb only one pattern serves names that pattern", () => {
  assert.equal(patternAtStop([primary, viaTaiHang], "TAI_HANG"), viaTaiHang);
});

test("a kerb both patterns serve names neither", () => {
  // 002 is on both stop lists — that is why it is not in `onlyStops`. A bus seen there could
  // be either journey, so the ordinary pattern is shown and nothing is claimed.
  assert.equal(patternAtStop([primary, viaTaiHang], "002"), null);
});

test("two variants serving the same kerb name neither", () => {
  const alsoCalls = entry({ variant: 2, stops: ["001", "TAI_HANG", "900"], onlyStops: ["TAI_HANG"] });
  assert.equal(patternAtStop([primary, viaTaiHang, alsoCalls], "TAI_HANG"), null);
});

test("a stop no pattern serves names nothing", () => {
  assert.equal(patternAtStop([primary, viaTaiHang], "ELSEWHERE"), null);
});

test("two alternates of one number never share a pill", () => {
  // Both patterns of 6 outbound diverge around Stanley, so a description cannot stand in for
  // the label; without the number the switcher offers two identical pills and the rider has
  // no way to ask for the other one.
  const second = entry({ variant: 2, stops: ["001", "STANLEY_GAP", "003"] });
  const siblings = [primary, viaTaiHang, second];
  assert.equal(variantLabel(viaTaiHang, siblings), "Alternate 1");
  assert.equal(variantLabel(second, siblings), "Alternate 2");
  assert.equal(variantLabel(primary, siblings), "Ordinary journey");
});

test("one alternate is still just an alternate", () => {
  assert.equal(variantLabel(viaTaiHang, [primary, viaTaiHang]), "Alternate route");
});

test("a pattern diff counts both sides", () => {
  const diff = diffPatternStops(["a", "b", "c"], ["a", "c", "d", "e"]);
  assert.deepEqual(diff.onlyInB, ["d", "e"]);
  assert.deepEqual(diff.onlyInA, ["b"]);
  assert.equal(diff.shared, 2);
});
