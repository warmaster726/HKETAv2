import { test } from "node:test";
import assert from "node:assert/strict";

import { assembleRouteRows } from "../src/routeStops.js";
import { names } from "../src/normalize.js";
import type { StopInfo } from "../src/types.js";

/**
 * Assembling a route's stop list.
 *
 * Two failures were visible on minibus routes: a circular route lost the call where it
 * returns to where it started, and a stop the local directory had never seen vanished,
 * leaving the numbering jumping 1, 2, 4, 5. Both are about which published calls survive
 * assembly, so they are pinned here rather than in a screen.
 */

const at = (stopId: string, lat: number, lng: number): StopInfo => ({
  operator: "GMB",
  stopId,
  name: names(`Stop ${stopId}`, null, null),
  lat,
  lng,
});

const directory = new Map<string, StopInfo>([
  ["GMB:1", at("1", 22.28, 114.16)],
  ["GMB:2", at("2", 22.29, 114.17)],
  ["GMB:3", at("3", 22.3, 114.18)],
]);

const lookup = (key: string) => directory.get(key);
const origin = { lat: 22.28, lng: 114.16 };

test("a circular route keeps the call where it comes back to the start", () => {
  const rows = assembleRouteRows(
    "GMB",
    [
      { stopId: "1", seq: 1 },
      { stopId: "2", seq: 2 },
      { stopId: "3", seq: 3 },
      { stopId: "1", seq: 4 },
    ],
    lookup,
    origin,
  );
  assert.deepEqual(
    rows.map((r) => r.seq),
    [1, 2, 3, 4],
    "the return to the first stop is a real call, not a duplicate",
  );
  assert.equal(rows[3]?.stop.stopId, "1");
});

test("the same kerb listed twice in a row is collapsed", () => {
  const rows = assembleRouteRows(
    "GMB",
    [
      { stopId: "1", seq: 1 },
      { stopId: "1", seq: 2 },
      { stopId: "2", seq: 3 },
    ],
    lookup,
    origin,
  );
  assert.deepEqual(
    rows.map((r) => r.seq),
    [1, 3],
  );
});

test("a stop the directory has never seen is drawn, named, without a distance", () => {
  const rows = assembleRouteRows(
    "GMB",
    [
      { stopId: "1", seq: 1 },
      { stopId: "999", seq: 2, name: names("Queen's Road West, near Shek Tong Tsui Complex", null, null) },
      { stopId: "2", seq: 3 },
    ],
    lookup,
    origin,
  );
  assert.equal(rows.length, 3, "no gap in the numbering");
  const unknown = rows[1]!;
  assert.equal(unknown.seq, 2);
  assert.equal(unknown.stop.name.en, "Queen's Road West, near Shek Tong Tsui Complex");
  assert.equal(unknown.stop.stopId, "999");
  assert.ok(Number.isNaN(unknown.distanceM), "no coordinates, so no distance claim");
  assert.ok(Number.isFinite(rows[0]!.distanceM), "known stops still get a distance");
});

test("an unknown stop with no published name still gets a row", () => {
  const rows = assembleRouteRows("GMB", [{ stopId: "404", seq: 1 }], lookup, origin);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.stop.name.en, "");
  assert.ok(Number.isNaN(rows[0]!.distanceM));
});

test("rows come out in the order the vehicle calls, whatever order they arrived", () => {
  const rows = assembleRouteRows(
    "KMB",
    [
      { stopId: "3", seq: 3 },
      { stopId: "1", seq: 1 },
      { stopId: "2", seq: 2 },
    ],
    (key) => directory.get(key.replace("KMB", "GMB")),
    null,
  );
  assert.deepEqual(
    rows.map((r) => r.seq),
    [1, 2, 3],
  );
  assert.ok(rows.every((r) => Number.isNaN(r.distanceM)), "no origin means no distance");
});
