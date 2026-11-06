import { test } from "node:test";
import assert from "node:assert/strict";

import { lineKey, patternKey, numberOf, type ServiceLike } from "../src/identity.js";
import { isCircularRoute, boundsOf, boundLabel, samePlace } from "../src/circular.js";
import { boardingFare, minibusFare, cheapestFare } from "../src/fares.js";
import { jointOperatorsFor, pairsJointly, jointGroups } from "../src/joint.js";
import {
  remarkKindOf,
  isSpecialDeparture,
  specialDepartures,
  sameDepartures,
  specialVerdict,
} from "../src/specials.js";
import { buildLines, dropCopies, onePerTime, type DepartureLike } from "../src/lines.js";

const kmb = (over: Partial<Record<string, unknown>> = {}) => ({
  kind: "kmb" as const,
  operator: "KMB" as const,
  route: "104",
  direction: "O" as const,
  serviceType: 1,
  ...over,
});
const ctb = (over: Partial<Record<string, unknown>> = {}) => ({
  kind: "ctb" as const,
  operator: "CTB" as const,
  route: "104",
  direction: "O" as const,
  ...over,
});
const gmb = (over: Partial<Record<string, unknown>> = {}) => ({
  kind: "gmb" as const,
  operator: "GMB" as const,
  routeCode: "69",
  routeId: 2000123,
  routeSeq: 1,
  ...over,
});
const names = (en: string, tc = en) => ({ en, tc, sc: tc });

const departure = (service: ReturnType<typeof kmb> | ReturnType<typeof ctb> | ReturnType<typeof gmb>, etaIso: string | null, over: Partial<DepartureLike> = {}): DepartureLike => ({
  service,
  stop: { operator: service.operator, stopId: "S1" },
  etaIso,
  state: etaIso ? "live" : "no-signal",
  destination: names("Central"),
  remark: null,
  ...over,
});

/* ---------------------------------------------------------------- identity */

test("a line is operator + number + bound; a pattern adds the variant", () => {
  assert.equal(lineKey(kmb()), "KMB:104:O");
  assert.equal(lineKey(kmb({ serviceType: 2 })), "KMB:104:O", "a variant is not another line");
  assert.equal(patternKey(kmb({ serviceType: 2 })), "KMB:104:O:2");
  assert.equal(lineKey(ctb()), "CTB:104:O");
  // The minibuses are keyed by their own ids: 69 is two unrelated routes.
  assert.notEqual(lineKey(gmb()), lineKey(gmb({ routeId: 2000999 })));
  assert.equal(numberOf(gmb()), "69");
});

/* ---------------------------------------------------------------- circular */

test("a loop is one bound, and its two ends name the same place", () => {
  assert.equal(samePlace({ en: "Central (Ferry Piers)" }, { en: "central  ferry piers" }), true);
  assert.equal(samePlace({ en: "Central" }, { en: "Central (Ferry Piers)" }), false);
  assert.equal(isCircularRoute({ origin: names("Central"), destination: names("Central") }), true);
  assert.equal(
    isCircularRoute({ origin: names("Central"), destination: names("Stanley"), remark: "循環" }),
    true,
    "the operator's own word is evidence too",
  );
  // Citybus 12A: titled "Admiralty (Tamar Street) → MacDonnell Road", and still a loop — the
  // sixteenth stop is the first again. The stop list is the operator's own statement; the names
  // of the two ends are not.
  assert.equal(
    isCircularRoute({
      origin: names("Admiralty (Tamar Street)"),
      destination: names("MacDonnell Road"),
      stops: ["001157", "001041", "001085", "001025", "001157"],
    }),
    true,
  );
  // A one-way route is not a loop: it starts somewhere and ends somewhere else, and the fact
  // that no return trip is published is a different fact.
  assert.equal(
    isCircularRoute({
      origin: names("Hung Hom Station"),
      destination: names("Wong Tai Sin"),
      stops: ["A", "B", "C"],
    }),
    false,
  );
  // Two stops that happen to repeat are not a round trip either: a bus that shuttles between
  // two kerbs has no "back where it started".
  assert.equal(
    isCircularRoute({ stops: ["A", "B", "A"].slice(0, 2) }),
    false,
    "two stops are never a loop",
  );
  assert.deepEqual(boundsOf({ circular: true, bounds: ["O", "I"] }), ["O"], "a loop has no return bound");
  assert.equal(boundLabel(true, "O"), "circular");
  assert.equal(boundLabel(false, "I"), "inbound");
});

/* ------------------------------------------------------------------- fares */

test("the fare is the one for the kerb you board at, and no-boarding is not a price", () => {
  const book = {
    "CTB:970X:O": { full: 12.1, cheap: { S2: 6.4 }, noboard: ["S3"] },
    "KMB:1A:O:1": { full: 8.2 },
  };
  assert.deepEqual(boardingFare(book, "CTB:970X:O", "S2"), { fare: 6.4, status: "section" });
  assert.deepEqual(boardingFare(book, "CTB:970X:O", "S1"), { fare: 12.1, status: "full" });
  assert.deepEqual(boardingFare(book, "CTB:970X:O", "S3"), { fare: null, status: "no-boarding" });
  assert.deepEqual(boardingFare(book, "CTB:000:O", "S1"), { fare: null, status: "unpriced" });
  assert.deepEqual(minibusFare({ "2000123:1": 7.5 }, 2000123, 1), { fare: 7.5, status: "full" });
  assert.equal(cheapestFare(book["CTB:970X:O"]), 6.4);
});

/* ------------------------------------------------------------------- joint */

test("a joint line is one row; a minibus sharing the number is not part of it", () => {
  const table = new Set(["104"]);
  assert.deepEqual(jointOperatorsFor("104", table), ["KMB", "CTB"]);
  assert.deepEqual(jointOperatorsFor("968", table), []);
  assert.equal(pairsJointly({ service: kmb() }, { service: ctb() }, table), true);
  assert.equal(
    pairsJointly({ service: kmb() }, { service: ctb({ direction: "I" }) }, table),
    false,
    "different bounds are different lines",
  );
  assert.equal(
    pairsJointly({ service: kmb() }, { service: gmb({ routeCode: "104" }) }, table),
    false,
    "a minibus is never a partner",
  );
  const grouped = jointGroups([{ service: kmb() }, { service: ctb() }], table);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0]!.length, 2);
});

/* ---------------------------------------------------------------- specials */

test("status lines are not special departures; service and schedule notes are", () => {
  assert.equal(remarkKindOf("The final bus has departed from this stop"), "status");
  assert.equal(remarkKindOf("Special Departure"), "service");
  assert.equal(remarkKindOf("Only operates on Mondays to Fridays"), "schedule");
  assert.equal(remarkKindOf("KMB Cycle"), "operator");
  assert.equal(remarkKindOf(""), null);

  assert.equal(isSpecialDeparture({ service: { kind: "kmb", operator: "KMB", serviceType: 2 } }), true);
  assert.equal(isSpecialDeparture({ service: { kind: "kmb", operator: "KMB", serviceType: 1 } }), false);
  assert.equal(
    isSpecialDeparture({ service: { kind: "kmb", operator: "KMB", serviceType: 1 }, remark: names("The final bus has departed") }),
    false,
    "a status line never marks the ordinary bus violet",
  );
});

test("a bus published under two service types is one bus", () => {
  // Milliseconds, as the app passes them: a copy is seconds out, a different bus is minutes.
  assert.equal(sameDepartures([1_000_000, 1_400_000], [1_007_000, 1_408_000]), true);
  assert.equal(
    sameDepartures([1_000_000, 1_400_000], [1_000_000, 1_640_000]),
    false,
    "two buses drift, a copy does not",
  );
  const ordinary = departure(kmb(), "2026-11-06T10:00:00+08:00");
  const copy = departure(kmb({ serviceType: 2 }), "2026-11-06T10:00:07+08:00");
  assert.deepEqual(specialDepartures([ordinary, copy]), [], "the copy is the ordinary bus");
  const late = departure(kmb(), "2026-11-06T10:40:00+08:00");
  const special = departure(kmb({ serviceType: 2 }), "2026-11-06T10:00:00+08:00");
  assert.deepEqual(specialDepartures([late, special]), [special], "a real exception survives");
});

test("a pattern that republishes the ordinary buses is dropped before rows are built", () => {
  const ordinary = [
    departure(kmb(), "2026-11-06T10:00:00+08:00"),
    departure(kmb(), "2026-11-06T10:20:00+08:00"),
  ];
  const copy = [
    departure(kmb({ serviceType: 2 }), "2026-11-06T10:00:06+08:00"),
    departure(kmb({ serviceType: 2 }), "2026-11-06T10:20:06+08:00"),
  ];
  assert.equal(dropCopies([...ordinary, ...copy]).length, 2);
});

/* ------------------------------------------------------------------- lines */

test("rows: one per line, joint pairs merged, the next bus decides, unpredicted lines still listed", () => {
  const rows = buildLines({
    departures: [
      departure(kmb(), "2026-11-06T10:20:00+08:00"),
      departure(ctb(), "2026-11-06T10:05:00+08:00"),
      departure(gmb(), "2026-11-06T10:30:00+08:00", { destination: names("Cyberport") }),
    ],
    listed: [
      { service: kmb({ route: "968", direction: "I" }), stop: { operator: "KMB", stopId: "S1" }, destination: names("Yuen Long") },
    ],
    jointTable: new Set(["104"]),
  });

  const joint = rows.find((row) => row.key.includes("104"))!;
  assert.equal(joint.operators.length, 2, "104 is one row with both companies");
  assert.equal(joint.operator, "CTB", "the company running the next bus is the row's identity");
  assert.equal(joint.arrivals.length, 2);
  assert.equal(rows[0], joint, "the soonest bus sorts first");

  const minibus = rows.find((row) => row.operator === "GMB")!;
  assert.equal(minibus.operators.length, 1, "a minibus never joins a franchised row");

  const listed = rows.find((row) => row.key.startsWith("KMB:968"))!;
  assert.equal(listed.arrivals.length, 0);
  assert.equal(listed.state, "no-signal");
});

test("a Citybus short-working to another terminus is its own row", () => {
  const rows = buildLines({
    departures: [
      departure(ctb(), "2026-11-06T10:00:00+08:00", { destination: names("Kennedy Town") }),
      departure(ctb(), "2026-11-06T10:10:00+08:00", { destination: names("Shek Tong Tsui") }),
    ],
  });
  assert.equal(rows.length, 2, "Citybus has no variant field: the terminus is the variant");
});

/* ------------------------------------------------- one verdict for two operators */

test("KMB's service type and Citybus's pattern are the same answer", () => {
  // The two operators publish the idea in different fields; a screen should not care which.
  const kmb = specialVerdict({ kind: "kmb", serviceType: 2 });
  const ctbPattern = specialVerdict({ kind: "ctb", variant: 1 });
  const ctbKerb = specialVerdict({ kind: "ctb", kerbAlternate: true });

  assert.equal(kmb.special, true);
  assert.equal(ctbPattern.special, true);
  assert.equal(ctbKerb.special, true);
  assert.deepEqual(kmb.reasons, ["service-type"]);
  assert.deepEqual(ctbPattern.reasons, ["pattern"]);
  assert.deepEqual(ctbKerb.reasons, ["kerb"]);
});

test("the ordinary journey of either operator is not special", () => {
  assert.equal(specialVerdict({ kind: "kmb", serviceType: 1 }).special, false);
  assert.equal(specialVerdict({ kind: "ctb", variant: null }).special, false);
  // A minibus has no service type and no numbered patterns: its variants are named, not
  // numbered, and are carried by the row's description instead.
  assert.equal(specialVerdict({ kind: "gmb", routeSeq: 2 } as never).special, false);
});

test("a departure's own remark makes the row special, whichever operator runs it", () => {
  const marked = specialVerdict({
    kind: "ctb",
    departures: [{ service: { kind: "ctb", operator: "CTB" }, remark: { en: "Departs from Exchange Square" } }],
  });
  const schedule = specialVerdict({
    kind: "kmb",
    serviceType: 1,
    departures: [{ service: { kind: "kmb", operator: "KMB", serviceType: 1 }, remark: { en: "Mondays to Fridays only" } }],
  });
  const specialWithSchedule = specialVerdict({
    kind: "kmb",
    serviceType: 2,
    departures: [
      {
        service: { kind: "kmb", operator: "KMB", serviceType: 2 },
        remark: { en: "Special departure, Mondays to Fridays only" },
      },
    ],
  });
  const status = specialVerdict({
    kind: "kmb",
    serviceType: 1,
    departures: [
      { service: { kind: "kmb", operator: "KMB", serviceType: 1 }, remark: { en: "The final bus has departed from this stop" } },
    ],
  });

  assert.deepEqual(marked.reasons, ["departure"]);
  // A weekday-only route is not a special bus on a weekday: the note describes the route, not
  // the departure, and on its own it earns nothing.
  assert.deepEqual(schedule.reasons, []);
  // A note about a *special* journey keeps its words, because the journey test runs first.
  assert.deepEqual(specialWithSchedule.reasons, ["service-type", "departure"]);
  assert.equal(status.special, false, "a status line is not a special departure");
});

test("two reasons are reported as two, not as one", () => {
  // A Citybus pattern the kerb names, whose bus also carries a remark: the screen prints the
  // remark, but the row is special for both reasons and a test can see both.
  const both = specialVerdict({
    kind: "ctb",
    variant: 2,
    kerbAlternate: true,
    departures: [{ service: { kind: "ctb", operator: "CTB" }, remark: { en: "Special departure" } }],
  });
  assert.deepEqual(both.reasons, ["pattern", "kerb", "departure"]);
});

/* ------------------------------------------------------------------ one bus, one row -- */

/*
 * The 5C feeds the same vehicle under service_type 1 and 2 at Star Ferry, and the saved board
 * used to print it as two buses: "3 min, 3 min". Both screens that list departures now ask
 * `onePerTime`, so the rule is tested where every screen can rely on it.
 */

type Bus = { etaIso: string | null; service: ServiceLike };
const bus = (serviceType: number, etaIso: string | null): Bus => ({
  etaIso,
  service: kmb({ serviceType }) as ServiceLike,
});

test("the same bus published under two service types is one row", () => {
  const list = [bus(1, "2026-11-06T21:40:00+08:00"), bus(2, "2026-11-06T21:40:00+08:00")];
  const rows = onePerTime(list);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.service.serviceType, 1, "the ordinary service wins the slot");
});

test("the ordinary bus keeps its place even when listed second", () => {
  const rows = onePerTime([bus(2, "2026-11-06T21:40:00+08:00"), bus(1, "2026-11-06T21:40:00+08:00")]);
  assert.deepEqual(rows.map((r) => r.service.serviceType), [1]);
});

test("different times are different buses", () => {
  const rows = onePerTime([
    bus(1, "2026-11-06T21:40:00+08:00"),
    bus(2, "2026-11-06T21:54:00+08:00"),
    bus(1, "2026-11-06T22:05:00+08:00"),
  ]);
  assert.equal(rows.length, 3, "a special trip at its own time is its own row");
});

test("departures with no prediction never collide", () => {
  // Two "no prediction yet" placeholders share the key `null`, and swallowing one would hide
  // a special departure the operator has listed but not timed.
  const rows = onePerTime([bus(1, null), bus(2, null)]);
  assert.equal(rows.length, 2);
});

test("a Citybus departure has only one service type to be", () => {
  const ctbBus = (etaIso: string): Bus => ({
    etaIso,
    service: ctb({ route: "720" }) as ServiceLike,
  });
  const rows = onePerTime([ctbBus("2026-11-06T21:40:00+08:00")]);
  assert.equal(rows.length, 1);
});
