import { test } from "node:test";
import assert from "node:assert/strict";

import { dropShadowVariants, isSpecialDeparture, specialDepartures } from "../src/index.js";
import type { Arrival, ServiceRef } from "../src/types.js";

/**
 * "Special" departures that are really the ordinary service.
 *
 * KMB lists one number under several service types, and sometimes the special type carries
 * the *same* buses as the ordinary one — 5C at Tsim Sha Tsui Star Ferry publishes 20:00 /
 * 20:15 / 20:30 under both service_type 1 and 2, so the stop screen drew one bus twice and
 * badged one of them "Special". The rule the app now follows is the one a rider would use:
 * if the two feeds are the same data, it is the normal departure.
 */

const kmb = (serviceType: number, direction: "O" | "I" = "O"): ServiceRef => ({
  kind: "kmb",
  operator: "KMB",
  route: "5C",
  direction,
  serviceType,
});

const arrival = (
  serviceType: number,
  etaIso: string | null,
  overrides: Partial<Arrival> & { stop?: { operator: "KMB"; stopId: string } } = {},
): Arrival => ({
  service: kmb(serviceType),
  stop: { operator: "KMB", stopId: "STOP1" },
  destination: { en: "STAR FERRY", tc: "STAR FERRY", sc: null },
  etaIso,
  etaSeq: 1,
  seq: 1,
  remark: null,
  state: "live",
  dataTimestamp: null,
  ...overrides,
});

test("a special type publishing the same buses as the ordinary one is folded in", () => {
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T20:00:00+08:00"),
    arrival(1, "2026-11-02T20:15:00+08:00"),
    arrival(2, "2026-11-02T20:00:00+08:00"),
    arrival(2, "2026-11-02T20:15:00+08:00"),
  ]);
  assert.equal(kept.length, 2, "one bus, one row");
  assert.ok(kept.every((a) => a.service.kind === "kmb" && a.service.serviceType === 1));
  assert.equal(specialDepartures(kept).length, 0, "nothing left to badge as special");
});

test("one extra departure preserves the non-baseline native pattern and its violet distinction", () => {
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T20:00:00+08:00"),
    arrival(2, "2026-11-02T20:00:00+08:00"),
    arrival(2, "2026-11-02T21:30:00+08:00"),
  ]);
  assert.equal(kept.length, 3);
  assert.equal(
    isSpecialDeparture(kept[2]!),
    true,
    "non-baseline patterns keep their violet distinction",
  );
});

test("a variant with no prediction is not evidence of duplication", () => {
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T20:00:00+08:00"),
    arrival(2, null, { state: "no-signal" }),
  ]);
  assert.equal(kept.length, 2);
});

test("a route with no predictions at all is left alone", () => {
  const kept = dropShadowVariants([
    arrival(1, null, { state: "no-signal" }),
    arrival(2, null, { state: "no-signal" }),
  ]);
  assert.equal(kept.length, 2, "two empty lists are not the same data");
});

test("the same times in the opposite direction are a different bus", () => {
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T20:00:00+08:00", { service: kmb(1, "O") }),
    arrival(2, "2026-11-02T20:00:00+08:00", { service: kmb(2, "I") }),
  ]);
  assert.equal(kept.length, 2);
});

test("buses that only look alike at a neighbouring pole stay separate", () => {
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T20:00:00+08:00"),
    arrival(2, "2026-11-02T20:00:00+08:00", { stop: { operator: "KMB", stopId: "STOP9" } }),
  ]);
  assert.equal(kept.length, 2);
});

test("a duplicate that is seconds out is still the same bus", () => {
  // Measured live on 2F: service_type 1 answered 21:35:00 while service_type 2 answered
  // 21:35:08 for the same vehicle. Comparing the strings kept both rows, so the copy was
  // drawn as a separate "Special" bus.
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T21:35:00+08:00"),
    arrival(1, "2026-11-02T22:05:00+08:00"),
    arrival(2, "2026-11-02T21:35:08+08:00"),
    arrival(2, "2026-11-02T22:05:07+08:00"),
  ]);
  assert.equal(kept.length, 2, "the variant was the ordinary service twice");
});

test("a duplicate whose two rows disagree about state is still the same bus", () => {
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T21:35:00+08:00", { state: "live" }),
    arrival(2, "2026-11-02T21:35:00+08:00", { state: "scheduled" }),
  ]);
  assert.equal(kept.length, 1);
});

test("a variant running minutes apart from the ordinary service is kept", () => {
  // 2F's service_type 3 answered 21:37:44 against type 1's 21:35:00 — that is a different
  // bus on a different pattern, and folding it in would hide a real departure.
  const kept = dropShadowVariants([
    arrival(1, "2026-11-02T21:35:00+08:00"),
    arrival(3, "2026-11-02T21:37:44+08:00"),
  ]);
  assert.equal(kept.length, 2);
});
