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
} from "../src/specials.js";
import {
  buildLines,
  dropCopies,
  onePerTime,
  sortLinesByNextArrival,
  type DepartureLike,
} from "../src/lines.js";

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

const departure = (
  service: ReturnType<typeof kmb> | ReturnType<typeof ctb> | ReturnType<typeof gmb>,
  etaIso: string | null,
  over: Partial<DepartureLike> = {},
): DepartureLike => ({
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
  assert.deepEqual(
    boundsOf({ circular: true, bounds: ["O", "I"] }),
    ["O"],
    "a loop has no return bound",
  );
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

test("the two companies' letters are not compared: the measured bound is", () => {
  /*
   * 101 is one of the 40 numbers the companies letter the other way round — KMB's outbound is
   * Citybus's inbound — and comparing the letters filed one line as two rows at every kerb the
   * two companies share. The correspondence is measured from the stop lists (the app supplies it
   * from the generated table), so the stop screen asks that instead of reading a letter.
   */
  const measured = {
    has: (code: string) => code === "101",
    bound: (code: string, _operator: string, direction: "O" | "I") =>
      code === "101" ? (direction === "O" ? "I" : "O") : null,
  };
  const kmbOut = { service: kmb({ route: "101", direction: "O" }) };
  const ctbIn = { service: ctb({ route: "101", direction: "I" }) };
  assert.equal(pairsJointly(kmbOut, ctbIn, measured), true, "KMB's outbound is Citybus's inbound");
  assert.equal(pairsJointly(ctbIn, kmbOut, measured), true, "asked from either side");
  assert.equal(
    pairsJointly(kmbOut, { service: ctb({ route: "101", direction: "O" }) }, measured),
    false,
    "the other Citybus direction is the other line",
  );

  // No measurement, no guessing: the letters are all there is, and they disagree.
  assert.equal(pairsJointly(kmbOut, ctbIn, new Set(["101"])), false);
});

test("an explicitly unknown measured bound never falls back to equal operator-local letters", () => {
  const kmbOut = { service: kmb({ route: "101", direction: "O" }) };
  const ctbOut = { service: ctb({ route: "101", direction: "O" }) };
  const unknown = {
    has: (code: string) => code === "101",
    bound: () => null,
  };
  assert.equal(pairsJointly(kmbOut, ctbOut, unknown), false);

  const oneSided = {
    has: (code: string) => code === "101",
    bound: (_code: string, operator: string) => (operator === "KMB" ? ("I" as const) : null),
  };
  assert.equal(pairsJointly(kmbOut, ctbOut, oneSided), false);
  assert.equal(
    pairsJointly(
      { service: kmb({ route: "101", direction: undefined }) },
      { service: ctb({ route: "101", direction: undefined }) },
      unknown,
    ),
    false,
    "missing directions are unknown too",
  );
});

test("a number one company runs as a loop is not folded into both of the other's directions", () => {
  /*
   * 110 is the many-to-one case: KMB publishes one circular journey, Citybus publishes two
   * directions, so the measurement answers "outbound" for both of them. A rule that asked only
   * one side would take Citybus's two rows — one bus going each way — and put them on one row at
   * the kerb. Both sides have to agree before the letters are overruled.
   */
  const measured = {
    has: (code: string) => code === "110",
    bound: (_code: string, _operator: string, _direction: "O" | "I"): "O" | "I" => "O",
  };
  const kmbOut = { service: kmb({ route: "110", direction: "O" }) };
  assert.equal(
    pairsJointly(kmbOut, { service: ctb({ route: "110", direction: "O" }) }, measured),
    true,
  );
  assert.equal(
    pairsJointly(kmbOut, { service: ctb({ route: "110", direction: "I" }) }, measured),
    false,
    "the other direction is the other line, whoever's journey it is",
  );
});

test("a joint line whose partner has no prediction is still one row", () => {
  /*
   * Citybus publishes no ETA for this kerb right now, so its 101 arrives as a `listed` line —
   * a row with no arrivals. The builder used to append those rows *after* the joint grouping,
   * so the same line appeared twice: once with KMB's times, once as an empty Citybus row.
   */
  const measured = {
    has: (code: string) => code === "101",
    bound: (_code: string, _operator: string, direction: "O" | "I") =>
      direction === "O" ? "I" : "O",
  };
  const rows = buildLines({
    departures: [departure(kmb({ route: "101", direction: "O" }), "2026-11-06T10:20:00+08:00")],
    listed: [
      {
        service: ctb({ route: "101", direction: "I" }),
        stop: { operator: "CTB", stopId: "001142" },
        destination: names("Kennedy Town"),
      },
    ],
    jointTable: measured,
  });
  assert.equal(rows.length, 1, "one line, not one per company");
  assert.deepEqual(rows[0]?.operators, ["KMB", "CTB"]);
  assert.equal(
    rows[0]?.arrivals.length,
    1,
    "the partner's row carries no prediction, not a fake time",
  );
});

/* ---------------------------------------------------------------- specials */

test("status lines are not special departures; service and schedule notes are", () => {
  assert.equal(remarkKindOf("The final bus has departed from this stop"), "status");
  assert.equal(remarkKindOf("Special Departure"), "service");
  assert.equal(remarkKindOf("Only operates on Mondays to Fridays"), "schedule");
  assert.equal(remarkKindOf("KMB Cycle"), "operator");
  assert.equal(remarkKindOf(""), null);

  assert.equal(
    isSpecialDeparture({ service: { kind: "kmb", operator: "KMB", serviceType: 2 } }),
    true,
  );
  assert.equal(
    isSpecialDeparture({ service: { kind: "kmb", operator: "KMB", serviceType: 1 } }),
    false,
  );
  assert.equal(
    isSpecialDeparture({
      service: { kind: "kmb", operator: "KMB", serviceType: 1 },
      remark: names("The final bus has departed"),
    }),
    false,
    "a status line never marks the ordinary bus violet",
  );
});

test("a bus published under two service types is one bus", () => {
  // Milliseconds, as the app passes them: a copy is seconds out, a different bus is minutes.
  assert.equal(sameDepartures([1_000_000, 1_400_000], [1_007_000, 1_408_000]), true);
  assert.equal(
    sameDepartures([1_000_000], [1_000_000]),
    true,
    "an exact singleton can be the same published bus",
  );
  assert.equal(
    sameDepartures([1_000_000], [1_030_000]),
    false,
    "one offset has no measurable drift pattern",
  );
  assert.equal(
    sameDepartures([1_000_000, 1_400_000], [1_000_000, 1_640_000]),
    false,
    "two buses drift, a copy does not",
  );
  const ordinary = departure(kmb(), "2026-11-06T10:00:00+08:00");
  const copy = departure(kmb({ serviceType: 2 }), "2026-11-06T10:00:07+08:00");
  assert.deepEqual(
    specialDepartures([ordinary, copy]),
    [copy],
    "only scoped reconciliation may fold native observations",
  );
  const late = departure(kmb(), "2026-11-06T10:40:00+08:00");
  const special = departure(kmb({ serviceType: 2 }), "2026-11-06T10:00:00+08:00", {
    remark: names("Special Departure"),
  });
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
      {
        service: kmb({ route: "968", direction: "I" }),
        stop: { operator: "KMB", stopId: "S1" },
        destination: names("Yuen Long"),
      },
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

test("a Citybus short-working to another terminus stands in the line's one row", () => {
  const rows = buildLines({
    departures: [
      departure(ctb(), "2026-11-06T10:00:00+08:00", { destination: names("Kennedy Town") }),
      departure(ctb(), "2026-11-06T10:10:00+08:00", { destination: names("Shek Tong Tsui") }),
    ],
  });
  assert.equal(
    rows.length,
    1,
    "Citybus has no variant field, but the terminus does not split the row either",
  );
  assert.equal(rows[0]!.destination?.en, "Kennedy Town", "the earliest departure names the row");
  assert.deepEqual(
    rows[0]!.arrivals.map((arrival) => arrival.destination.en),
    ["Kennedy Town", "Shek Tong Tsui"],
    "each departure keeps the terminus its own pattern runs to",
  );
});

/* --------------------------------------------- one verdict, one owner, every operator */

/*
 * "Is this bus the ordinary one?" is asked in one place, `isSpecialDeparture`. It used to have a
 * second answer beside it — `specialVerdict`, with its own four reasons — and the app stopped
 * asking it: the label a rider reads names its attribute (service, pattern, departure) and is
 * built from the catalogue row and the departure itself. Two vocabularies for one question is
 * where the answers drift apart, so the second one is gone.
 */

test("numeric native identifiers do not classify a departure", () => {
  const service = (serviceType: number) => ({
    kind: "kmb" as const,
    operator: "KMB" as const,
    route: "104",
    direction: "O" as const,
    serviceType,
  });
  assert.equal(isSpecialDeparture({ service: service(2) }), true);
  assert.equal(isSpecialDeparture({ service: service(1) }), false);
  // The remark is the second way an operator can say it, for the company that has no service
  // types to say it with.
  assert.equal(
    isSpecialDeparture({
      service: { kind: "ctb", operator: "CTB", route: "104", direction: "O" },
      remark: { en: "Departs from Exchange Square" },
    }),
    true,
  );
});

test("a minibus run the operator named is special only when the name says so", () => {
  /*
   * The green minibuses name a run instead of numbering it, so the name is the whole of what a
   * rider can be told. "Short working" and "Express service" describe a journey that differs;
   * "Supplementary service" and "Overnight service" name when the ordinary route runs. This is
   * what lets a minibus carry the same violet a KMB special does, without painting its every
   * named run.
   */
  const gmb = {
    kind: "gmb" as const,
    operator: "GMB" as const,
    region: "NT" as const,
    routeId: 1,
    routeSeq: 1,
    routeCode: "54",
  };
  const named = (en: string) => ({ service: gmb, remark: { en } });

  assert.equal(isSpecialDeparture(named("Short working")), true);
  assert.equal(isSpecialDeparture(named("Express service")), true);
  assert.equal(isSpecialDeparture(named("Morning departure (Tai Po Market – Yuen Leng)")), true);
  assert.equal(isSpecialDeparture(named("Supplementary service")), false);
  assert.equal(isSpecialDeparture(named("Overnight service")), false);
  assert.equal(isSpecialDeparture(named("Holiday Schedule")), false);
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
  const rows = onePerTime([
    bus(2, "2026-11-06T21:40:00+08:00"),
    bus(1, "2026-11-06T21:40:00+08:00"),
  ]);
  assert.deepEqual(
    rows.map((r) => r.service.serviceType),
    [1],
  );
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

test("two joint operators predicting the same minute are two buses, not duplicates", () => {
  const time = "2026-11-08T13:00:00+08:00";
  const buses = [
    {
      etaIso: time,
      service: { kind: "kmb", operator: "KMB", route: "104", serviceType: 1 } as const,
    },
    { etaIso: time, service: { kind: "ctb", operator: "CTB", route: "104" } as const },
  ];
  assert.equal(onePerTime(buses).length, 2);
});

test("circular endpoint annotations are multilingual, not place-name substrings", () => {
  for (const label of [
    "Airport (Circular)",
    "Airport (Circular Route)",
    "Airport（CIRCULAR ROUTE）",
    "Airport [Loop]",
    "機場 (循環線)",
    "机场（循环线）",
  ]) {
    for (const side of ["origin", "destination"]) {
      assert.equal(
        isCircularRoute({
          origin: { en: "First" },
          destination: { en: "Last" },
          [side]: { en: label },
          stops: ["boarding", "middle", "dropoff"],
        }),
        true,
        label,
      );
    }
  }
  assert.equal(
    isCircularRoute({ origin: { en: "First" }, destination: { tc: "機場（循環線）" } }),
    true,
  );
  assert.equal(
    isCircularRoute({ origin: { en: "First" }, destination: { sc: "机场（循环线）" } }),
    true,
  );
  for (const place of ["Loop Road", "Circular Road", "Circular Quay", "Loophole Street"]) {
    assert.equal(
      isCircularRoute({ origin: { en: "First" }, destination: { en: place } }),
      false,
      place,
    );
    assert.equal(isCircularRoute({ remark: `Via ${place}` }), false, place);
  }
});

test("a loop can return to a separately numbered drop-off pole of the same full named terminus", () => {
  assert.equal(
    isCircularRoute({
      origin: { en: "Origin Terminus" },
      destination: { en: "Far End" },
      stops: ["307", "117", "313"],
      stopNames: [{ en: "HZMB Hong Kong Port" }, { en: "Airport" }, { en: "HZMB Hong Kong Port" }],
    }),
    true,
  );
  assert.equal(
    isCircularRoute({
      stops: ["A", "B", "C"],
      stopNames: [{ en: "Central Pier 1" }, { en: "Airport" }, { en: "Central Pier 2" }],
    }),
    false,
  );
  assert.equal(isCircularRoute({ stops: ["A", "A", "A"] }), false, "never left the first stop");
  assert.equal(isCircularRoute({ stops: ["", "B", ""] }), false, "empty IDs are not evidence");
  assert.equal(
    isCircularRoute({
      stops: ["A", "B", "C"],
      stopNames: [{ en: "Terminal" }, { en: "Terminal" }],
    }),
    false,
    "unaligned names",
  );
  assert.equal(samePlace({ tc: "滿東邨（循環線）" }, { tc: "滿東邨" }), true);
});

test("published NLB loops are circular without requiring equal endpoint pole IDs", async () => {
  const { readFileSync } = await import("node:fs");
  const index = JSON.parse(
    readFileSync(new URL("../../../data/stops.index.json", import.meta.url), "utf8"),
  );
  const catalogue = JSON.parse(
    readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
  );
  const tuple = (value: string[]) => ({ en: value[0], tc: value[1], sc: value[2] });
  const detected: string[] = [];
  for (const route of catalogue.routes.filter((r: { o: string }) => r.o === "NLB")) {
    if (
      isCircularRoute({
        origin: tuple(route.orig),
        destination: tuple(route.dest),
        stops: route.stops,
      })
    )
      detected.push(route.code);
  }
  assert.deepEqual(
    detected.sort(),
    ["34S", "37A", "37H", "37M", "38", "38X", "39M", "B4", "N37", "NB2"].sort(),
  );
  const loop = index.nlbJourneys.find((j: { code: string }) => j.code === "39M");
  assert.notEqual(loop.first, loop.last, "native boarding/drop-off IDs must stay separate");
});

test("stop rows re-sort by the next unexpired timestamp as the clock advances", () => {
  const rows = buildLines({
    departures: [
      departure(kmb({ route: "1" }), "2026-11-01T19:00:00+08:00"),
      departure(kmb({ route: "1" }), "2026-11-01T19:20:00+08:00"),
      departure(ctb({ route: "2" }), "2026-11-01T19:10:00+08:00"),
      departure(kmb({ route: "3" }), "2026-11-01T18:00:00+08:00"),
      departure(kmb({ route: "4" }), null),
      departure(kmb({ route: "5" }), "not-a-timestamp"),
    ],
  });
  const order = (now: string) =>
    sortLinesByNextArrival(rows, Date.parse(now)).map((row) => numberOf(row.service));
  assert.deepEqual(order("2026-11-01T19:00:30+08:00"), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(order("2026-11-01T19:03:00+08:00"), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(order("2026-11-01T19:03:00.001+08:00"), ["2", "1", "3", "4", "5"]);
  assert.equal(rows.length, 5, "expired-only and silent lines stay listed");
  assert.equal(
    rows.find((row) => numberOf(row.service) === "1")?.arrivals.length,
    2,
    "sort never mutates feeds",
  );
});

test("row ordering uses absolute arrival time, across operators, scheduled/live states and midnight", () => {
  const rows = buildLines({
    departures: [
      departure(kmb({ route: "1" }), "2026-11-02T00:03:00+08:00"),
      departure(ctb({ route: "2" }), "2026-11-01T23:59:00+08:00", { state: "scheduled" }),
      departure(gmb({ routeCode: "3" }), "2026-11-01T16:01:00Z"),
    ],
  });
  assert.deepEqual(
    sortLinesByNextArrival(rows, Date.parse("2026-11-01T23:58:00+08:00")).map((row) =>
      numberOf(row.service),
    ),
    ["2", "3", "1"],
  );
});

test("arrival-only annotations retain the same rows and predictions and require consensus across native calls", () => {
  const ending = departure(kmb(), "2026-11-01T19:05:00+08:00", { arrivalOnly: true });
  const through = departure(kmb({ serviceType: 2 }), "2026-11-01T19:06:00+08:00", {
    arrivalOnly: false,
  });
  const [mixed] = buildLines({ departures: [ending, through] });
  assert.equal(mixed?.arrivalOnly, false);
  assert.deepEqual(mixed?.arrivals, [ending, through]);
  const [allEnding] = buildLines({
    departures: [ending, { ...through, etaIso: "2026-11-01T19:15:00+08:00", arrivalOnly: true }],
  });
  assert.equal(allEnding?.arrivalOnly, true);
  assert.equal(allEnding?.arrivals.length, 2);
});

test("listed joint calls participate in arrival-only consensus even without predictions", () => {
  const ending = departure(kmb(), "2026-11-01T19:05:00+08:00", { arrivalOnly: true });
  for (const arrivalOnly of [true, false]) {
    const rows = buildLines({
      departures: [ending],
      listed: [{ service: ctb(), stop: {}, destination: names("Central"), arrivalOnly }],
      jointTable: { has: () => true },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.arrivalOnly, arrivalOnly);
    assert.deepEqual(rows[0]?.arrivals, [ending]);
  }
});
