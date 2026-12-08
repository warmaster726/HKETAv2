import { test } from "node:test";
import assert from "node:assert/strict";

import { assembleRouteRows, callAtStop, routeRowKey } from "../src/routeStops.js";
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
      {
        stopId: "999",
        seq: 2,
        name: names("Queen's Road West, near Shek Tong Tsui Complex", null, null),
      },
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
  assert.ok(
    rows.every((r) => Number.isNaN(r.distanceM)),
    "no origin means no distance",
  );
});

/*
 * A stop list is not a list of places.
 *
 * Citybus 37B is a loop: it calls at Chi Fu 置富 first and again last, and both calls are real
 * — the last one is the ride back to the terminus. Two rows therefore described the same stop,
 * and the screen keyed them by that stop, so React saw two children with one identity and
 * duplicated the terminus on every re-render (switch to an alternate routeing and back, and it
 * had spawned another copy). The row's identity is the call.
 */
test("a row's identity is the call, not the stop", () => {
  const rows = [
    { seq: 1, stop: { operator: "CTB" as const, stopId: "002186" }, name: "Chi Fu" },
    { seq: 2, stop: { operator: "CTB" as const, stopId: "002187" }, name: "Tennis Court" },
    { seq: 3, stop: { operator: "CTB" as const, stopId: "002186" }, name: "Chi Fu" },
  ];

  const keys = rows.map(routeRowKey);
  assert.equal(new Set(keys).size, 3, "every call gets its own key");
  assert.deepEqual(keys, ["CTB:002186:1", "CTB:002187:2", "CTB:002186:3"]);
});

test("the two calls at a terminus are told apart by the feed's sequence number", () => {
  const rows = [
    { seq: 1, stop: { operator: "CTB" as const, stopId: "002186" } },
    { seq: 20, stop: { operator: "CTB" as const, stopId: "001030" } },
    { seq: 43, stop: { operator: "CTB" as const, stopId: "002186" } },
  ];

  // Tapped the departure the feed numbered 43 — the bus arriving back at the terminus.
  assert.equal(callAtStop(rows, "CTB:002186", 43)?.seq, 43);
  // Tapped at the start of the loop.
  assert.equal(callAtStop(rows, "CTB:002186", 1)?.seq, 1);
  // A stop the route calls once needs no number at all.
  assert.equal(callAtStop(rows, "CTB:001030", 7)?.seq, 20);
  // A stop this route does not call at.
  assert.equal(callAtStop(rows, "CTB:999999", 5), null);
});

test("when the number and the list disagree, the stop still decides the call", () => {
  // Citybus 7 at Central Ferry: the ETA feed says seq 1, the stop list says seq 2, because the
  // directory does not know one of the calls. One call at that stop can only be the tapped one.
  const rows = [
    { seq: 1, stop: { operator: "CTB" as const, stopId: "001030" } },
    { seq: 2, stop: { operator: "CTB" as const, stopId: "002770" } },
  ];
  assert.equal(callAtStop(rows, "CTB:002770", 1)?.seq, 2);
});

test("tracking requires an exact occurrence at a repeated pole without changing ordinary callers", () => {
  const rows = [
    { seq: 1, stop: { operator: "CTB" as const, stopId: "loop" } },
    { seq: 3, stop: { operator: "CTB" as const, stopId: "only" } },
    { seq: 5, stop: { operator: "CTB" as const, stopId: "loop" } },
  ];
  assert.equal(callAtStop(rows, "CTB:loop", null, true), null);
  assert.equal(callAtStop(rows, "CTB:loop", 4, true), null);
  assert.equal(callAtStop(rows, "CTB:loop", 5, true)?.seq, 5);
  // A unique pole needs no loop disambiguation when the feed sequence is a plausible offset;
  // an impossible out-of-range number still cannot anchor a different call.
  assert.equal(callAtStop(rows, "CTB:only", 1, true)?.seq, 3);
  assert.equal(callAtStop(rows, "CTB:only", 99, true), null);
  assert.equal(callAtStop(rows, "CTB:only", null, true)?.seq, 3);
  assert.equal(callAtStop(rows, "CTB:only", 99)?.seq, 3);
  assert.equal(callAtStop(rows, "CTB:loop", 4)?.seq, 5);
});
