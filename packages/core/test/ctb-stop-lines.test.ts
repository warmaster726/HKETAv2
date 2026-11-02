import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Matching a stop's route list against the rows the feed returns.
 *
 * Citybus gave a stop view a list of `(route, direction)` pairs long before the feed said
 * where each bus was going, and `groupArrivals` splits a Citybus row further by destination.
 * Keying the lookup on the full row key therefore matched nothing — and nothing looked like
 * "this line has no prediction", so every Citybus line at every stop silently read "No
 * prediction" for several releases while the feed was answering. These tests pin the
 * identity both sides have to agree on.
 */
import { byRouteDirection, serviceKey } from "../src/normalize.js";

const ctbRow = (route: string, direction: "O" | "I", destEn: string) => ({
  service: { kind: "ctb" as const, operator: "CTB" as const, route, direction },
  destination: { en: destEn, tc: "", sc: null },
});

test("a Citybus row's key is its route and direction, not where it is going", () => {
  assert.equal(serviceKey(ctbRow("12", "O", "Robinson Road").service), "CTB:12:O");
  assert.equal(serviceKey(ctbRow("12", "O", "Central").service), "CTB:12:O");
});

test("rows with different destinations still land under their route and direction", () => {
  const buckets = byRouteDirection([
    ctbRow("12", "O", "Robinson Road / Park Road"),
    ctbRow("12", "I", "Central (Star Ferry)"),
    ctbRow("15", "O", "The Peak"),
  ]);
  assert.deepEqual([...buckets.keys()].sort(), ["CTB:12:I", "CTB:12:O", "CTB:15:O"]);
  // One route and direction, one bucket — however many termini it is running to.
  assert.equal(buckets.get("CTB:12:O")?.length, 1);
});

test("a short-working to another terminus shares the bucket but keeps its destination", () => {
  const buckets = byRouteDirection([
    ctbRow("12", "O", "Robinson Road / Park Road"),
    ctbRow("12", "O", "Happy Valley (Lower)"),
  ]);
  const rows = buckets.get("CTB:12:O") ?? [];
  assert.equal(rows.length, 2, "both rows are listed, not just the first");
  assert.deepEqual(
    rows.map((r) => r.destination.en),
    ["Robinson Road / Park Road", "Happy Valley (Lower)"],
  );
});

test("a pair the feed says nothing about has no bucket, so the caller can fall back", () => {
  const buckets = byRouteDirection([ctbRow("12", "O", "Robinson Road / Park Road")]);
  assert.equal(buckets.get("CTB:12:I"), undefined);
});
