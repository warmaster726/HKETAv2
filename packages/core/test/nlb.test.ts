import { test } from "node:test";
import assert from "node:assert/strict";

import { nlbUrls, parseNlbStopEta, type NlbJourney } from "../src/adapters/nlb.js";
import { DEPARTURE_GRACE_MS, upcomingOnly } from "../src/normalize.js";
import { directionChoices, oppositeDirection } from "../src/variants.js";
import type { RouteEntry } from "../src/types.js";
import { names } from "../src/normalize.js";

/**
 * New Lantao Bus rows, from a feed that publishes no direction.
 *
 * NLB's `dir` is null on every row — a direction is a separate routeId — so a row has to be
 * placed by its destination against the journeys the build recorded. Three things about its
 * payload are traps rather than data: `eta` is an empty string when nothing is predicted, `rmk`
 * is the same paragraph of boilerplate on every row, and `departed: 1` means left the route's first stop, NOT this stop.
 */

const journey = (code: string, direction: "O" | "I", from: string, to: string): NlbJourney => ({
  code,
  direction,
  orig: names(from, from, from),
  dest: names(to, to, to),
});

const journeys = new Map<number, NlbJourney>([
  [14, journey("11", "O", "Tai O", "Tung Chung Station Bus Terminus")],
  [18, journey("11", "O", "Tai O (from Shui Hau)", "Tung Chung Station Bus Terminus")],
  [13, journey("11", "I", "Tung Chung Station Bus Terminus", "Tai O")],
  [44, journey("N38", "O", "Yat Tung Estate", "Tung Chung Station Bus Terminus")],
]);
const atStop = [...journeys.keys()];

/** The shape the batch service returns, copied from a live response. */
const payload = (rows: unknown[]) => ({
  type: "StopETA",
  version: "1.0",
  generated_timestamp: "2026-11-07T23:34:12+08:00",
  data: rows,
});

const row = (route: string, dest: string, extra: Record<string, unknown> = {}) => ({
  co: "NLB",
  route,
  dir: null,
  seq: null,
  stop: "78",
  dest,
  eta_seq: null,
  eta: "2026-11-08T00:10:00+08:00",
  rmk: "Actual arrival time can be affected by traffic conditions, please wait at the bus stop in advance",
  routeVariantName: "",
  departed: 0,
  noGPS: 0,
  wheelChair: 1,
  data_timestamp: "2026-11-07T23:34:41+08:00",
  ...extra,
});

test("a row takes its direction from the journey whose terminus it is heading for", () => {
  const [toTaiO, toTungChung] = parseNlbStopEta(
    payload([row("11", "Tai O"), row("11", "Tung Chung Station Bus Terminus")]),
    "78",
    journeys,
    atStop,
  );

  assert.ok(toTaiO && toTungChung);
  assert.deepEqual(toTaiO.service, {
    kind: "nlb",
    operator: "NLB",
    route: "11",
    direction: "I",
    routeId: 13,
  });
  assert.equal((toTungChung.service as { direction: string }).direction, "O");
  // Two journeys run outbound to Tung Chung; the plain one is matched first.
  assert.equal((toTungChung.service as { routeId: number }).routeId, 14);
  assert.deepEqual(toTaiO.stop, { operator: "NLB", stopId: "78" });
});

test("a row whose destination matches no journey is filed under the number, not dropped", () => {
  const [only] = parseNlbStopEta(
    payload([row("N38", "Somewhere else entirely")]),
    "78",
    journeys,
    atStop,
  );
  assert.ok(only);
  assert.equal((only.service as { route: string }).route, "N38");
  assert.deepEqual(only.stop, { operator: "NLB", stopId: "78" });
  assert.equal(only.destination.en, "Somewhere else entirely", "retain the feed destination");
});

test("an empty eta is no prediction, not a time at the epoch", () => {
  const [only] = parseNlbStopEta(
    payload([row("N38", "Tung Chung Station Bus Terminus", { eta: "" })]),
    "78",
    journeys,
    atStop,
  );
  assert.ok(only);
  assert.equal(only.etaIso, null);
  assert.equal(only.state, "no-signal");
});

test("departed means left the first stop: retain downstream buses, classify by both flags", () => {
  const buses = parseNlbStopEta(
    payload([
      row("N38", "Tung Chung Station Bus Terminus", { departed: 0, noGPS: 0 }),
      row("N38", "Tung Chung Station Bus Terminus", { departed: 0, noGPS: 1 }),
      row("N38", "Tung Chung Station Bus Terminus", { departed: 1, noGPS: 0 }),
      row("N38", "Tung Chung Station Bus Terminus", { departed: 1, noGPS: 1 }),
      row("N38", "Tung Chung Station Bus Terminus", { departed: null, noGPS: null }),
      row("N38", "Tung Chung Station Bus Terminus", { departed: "1", noGPS: "0" }),
      row("N38", "Tung Chung Station Bus Terminus", { departed: 1, noGPS: "" }),
    ]),
    "78",
    journeys,
    atStop,
  );
  assert.equal(buses.length, 7, "an in-service bus with a future arrival is not discarded");
  assert.deepEqual(
    buses.map((bus) => bus.state),
    ["scheduled", "scheduled", "live", "scheduled", "scheduled", "live", "scheduled"],
  );
  assert.ok(buses.every((bus) => bus.etaIso === "2026-11-08T00:10:00+08:00"));
});

test("the feed's own paragraph never becomes a remark on the row", () => {
  const [only] = parseNlbStopEta(
    payload([row("N38", "Tung Chung Station Bus Terminus")]),
    "78",
    journeys,
    atStop,
  );
  assert.ok(only);
  assert.equal(only.remark, null);
  assert.equal(only.dataTimestamp, "2026-11-07T23:34:41+08:00");
});

test("the list calls are asked of version 2, the batch call of version 1", () => {
  /*
   * NLB publishes its three calls under both versions. On 8 November 2026 v1's `stop.php`
   * started answering `{"stops": []}` for all 66 routeIds while v2 answered 56 stops for the
   * same request, and every NLB route screen drew "0 stops" — the app had been built from v2
   * and was asking v1. The versions are pinned here so the two cannot drift apart again
   * without a test saying so.
   */
  assert.match(nlbUrls.stops(1), /\/v2\/transport\/nlb\/stop\.php\?action=list&routeId=1$/);
  assert.match(nlbUrls.routes, /\/v2\/transport\/nlb\/route\.php\?action=list$/);
  assert.match(nlbUrls.stopEta("78"), /\/v1\/transport\/batch\/stop-eta\/NLB\/78\?lang=en$/);
});

/**
 * The Outbound/Inbound switch on an NLB line.
 *
 * A bus keeps one `routeSeq` and gives each bound its own `routeId`; a minibus does the
 * opposite, keeping one `routeId` and numbering the bounds with `routeSeq`. Pairing used to
 * ask only the minibus's question — "same routeId" — and every NLB entry has a routeId, so
 * the switch on an NLB line was two pills that did nothing.
 */
const nlbEntry = (
  routeId: number,
  direction: "O" | "I",
  code: string,
  origin: string,
  destination: string,
): RouteEntry => ({
  operator: "NLB",
  code,
  direction,
  routeId,
  origin: { en: origin, tc: "", sc: null },
  destination: { en: destination, tc: "", sc: null },
});

const nlbCatalogue: RouteEntry[] = [
  nlbEntry(1, "O", "11", "Mui Wo Ferry Pier", "Tai O"),
  nlbEntry(2, "I", "11", "Tai O", "Mui Wo Ferry Pier"),
  // A short-working of the same bound: same direction, different routeId.
  nlbEntry(4, "I", "11", "Tai O (from Shui Hau)", "Mui Wo Ferry Pier"),
  nlbEntry(6, "O", "3M", "Tung Chung Station Bus Terminus", "Mui Wo Ferry Pier"),
  nlbEntry(7, "I", "3M", "Mui Wo Ferry Pier", "Tung Chung Station Bus Terminus"),
  nlbEntry(8, "I", "3M", "Mui Wo (from Pui O)", "Tung Chung Station Bus Terminus"),
];

test("an NLB line switches bound, though each bound is its own routeId", () => {
  const outbound = nlbCatalogue[0]!;
  const inbound = oppositeDirection(nlbCatalogue, outbound);
  assert.equal(inbound?.direction, "I");
  assert.equal(inbound?.routeId, 2, "the mirror of the outbound, not the short-working");

  const choices = directionChoices(nlbCatalogue, outbound);
  assert.equal(choices.O?.routeId, 1);
  assert.equal(choices.I?.routeId, 2, "the return direction is offered");

  // And back again, from the short-working.
  assert.equal(oppositeDirection(nlbCatalogue, nlbCatalogue[2]!)?.routeId, 1);
});

test("3M's other way is the journey that mirrors it, not a short-working", () => {
  const outbound = nlbCatalogue[3]!;
  assert.equal(oppositeDirection(nlbCatalogue, outbound)?.routeId, 7);
  assert.equal(oppositeDirection(nlbCatalogue, nlbCatalogue[4]!)?.routeId, 6);
});

/**
 * A bus that has left is not a countdown.
 *
 * Reported from use: at 10:30 a line still showed an arrival time of 08:31. Nothing in the app
 * asked whether the bus had gone — a live prediction printed "Due" for ever, and a timetable
 * time printed its own clock time for ever, out of a payload fetched hours earlier.
 */
const departure = (etaIso: string | null) => ({ etaIso });

test("a departure that has gone is retired, one that is due is not", () => {
  const now = Date.parse("2026-11-08T10:30:00+08:00");
  const rows = [
    departure("2026-11-08T08:31:00+08:00"), // two hours gone
    departure("2026-11-08T10:29:30+08:00"), // half a minute past: still due
    departure("2026-11-08T10:31:00+08:00"),
    departure(null), // "this line stops here, no prediction" never expires
  ];
  const kept = upcomingOnly(rows, now);
  assert.deepEqual(
    kept.map((r) => r.etaIso),
    ["2026-11-08T10:29:30+08:00", "2026-11-08T10:31:00+08:00", null],
  );
});

test("the grace keeps a departure through three minutes past its prediction", () => {
  const now = Date.parse("2026-11-08T10:30:00+08:00");
  assert.equal(upcomingOnly([departure("2026-11-08T10:26:59.999+08:00")], now).length, 0);
  assert.equal(upcomingOnly([departure("2026-11-08T10:27:00+08:00")], now).length, 1);
  assert.equal(DEPARTURE_GRACE_MS, 180_000);
});

test("NLB patterns stay selectable by number and bound, not locked to a journey id", async () => {
  const { routeVariants, isSpecialVariant, alternateIndex } = await import("../src/variants.js");
  const { expandRouteRow } = await import("../src/catalogue.js");
  const { readFileSync } = await import("node:fs");
  const raw = JSON.parse(
    readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
  );
  const entries: RouteEntry[] = raw.routes.map(expandRouteRow);
  const eleven = entries.filter((r) => r.operator === "NLB" && r.code === "11");
  assert.equal(eleven.length, 4);
  assert.ok(entries.filter((r) => r.operator === "NLB" && r.code === "7S").every(isSpecialVariant));
  const standard = eleven.find(
    (r) =>
      r.variant === undefined &&
      eleven.some((s) => s.direction === r.direction && s.variant !== undefined),
  )!;
  const variants = routeVariants(entries, standard);
  assert.ok(variants.length > 1);
  assert.equal(variants[0]!.variant, undefined);
  assert.ok(isSpecialVariant(variants[1]!));
  assert.notEqual(variants[0]!.routeId, variants[1]!.routeId);
  const own = variants.find((v) => v.variant && v.onlyStops?.length);
  if (own)
    assert.equal(
      alternateIndex(entries)(
        { operator: "NLB", route: "11", direction: own.direction },
        own.onlyStops![0]!,
      )?.entry.routeId,
      own.routeId,
    );
});

test("NLB holiday fares use Hong Kong's date, Sundays and official general holidays", async () => {
  const { isHongKongHoliday } = await import("../src/calendar.js");
  const { boardingFare, boardingFareStatus, fareTableForDate } = await import("../src/fares.js");
  const { readFileSync } = await import("node:fs");
  const { stopFares: book } = JSON.parse(
    readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
  );
  const saturday = new Date("2026-11-07T12:00:00+08:00");
  const sunday = new Date("2026-11-08T12:00:00+08:00");
  assert.equal(isHongKongHoliday(saturday), false);
  assert.equal(isHongKongHoliday(sunday), true);
  assert.equal(isHongKongHoliday(new Date("2026-12-25T12:00:00+08:00")), true);
  assert.equal(
    isHongKongHoliday(new Date("2026-11-07T16:01:00Z")),
    true,
    "already Sunday in Hong Kong",
  );
  assert.equal(boardingFare(book, "NLB", "1", "O", "1", 1, saturday), 12.7);
  assert.equal(boardingFare(book, "NLB", "1", "O", "1", 1, sunday), 21.4);
  const entry = Object.entries(book).find(
    ([key, table]) =>
      key.startsWith("NLB:7S:") && (table as { noboard: string[] }).noboard.includes("305"),
  )!;
  assert.ok(entry, "Mui Wo is recorded as arrival-only even when a repeated fare was supplied");
  const [, code, dir, id] = entry[0].split(":");
  assert.equal(
    boardingFareStatus(book, "NLB", code!, dir as "O" | "I", "305", Number(id), sunday),
    "no-boarding",
  );
  const holidayOnly = { "NLB:1R:O:3": { full: 56.5, priced: [], holiday: { A: 56.5 } } };
  assert.equal(boardingFare(holidayOnly, "NLB", "1R", "O", "A", 3, saturday), null);
  assert.equal(boardingFare(holidayOnly, "NLB", "1R", "O", "A", 3, sunday), 56.5);
  assert.equal(fareTableForDate(holidayOnly["NLB:1R:O:3"], saturday), undefined);
  assert.equal(fareTableForDate(holidayOnly["NLB:1R:O:3"], sunday)?.full, 56.5);
});

test("same-destination batch rows do not claim an alternate on a shared stop", () => {
  const map = new Map(journeys);
  map.set(14, { ...map.get(14)!, variant: 1 });
  map.set(18, { ...map.get(18)!, variant: undefined });
  const [bus] = parseNlbStopEta(
    payload([row("11", "Tung Chung Station Bus Terminus")]),
    "78",
    map,
    [14, 18],
  );
  assert.equal(bus?.service.kind === "nlb" && bus.service.routeId, 18);
});

test("joint summaries keep both operators and advance colour ownership past an expired bus", async () => {
  const { nextOperatorDepartures, cycleOperator } = await import("../src/joint.js");
  const now = Date.parse("2026-11-08T10:30:00+08:00");
  const list = [
    { service: { operator: "KMB" as const }, etaIso: "2026-11-08T08:31:00+08:00" },
    { service: { operator: "CTB" as const }, etaIso: "2026-11-08T10:32:00+08:00" },
    { service: { operator: "KMB" as const }, etaIso: "2026-11-08T10:35:00+08:00" },
  ];
  const summaries = nextOperatorDepartures(list, ["KMB", "CTB"], now);
  assert.equal(summaries[0]!.arrival, list[2]);
  assert.equal(summaries[1]!.arrival, list[1]);
  assert.equal(cycleOperator(upcomingOnly(list, now), "KMB"), "CTB");
  assert.equal(nextOperatorDepartures([list[1]!], ["KMB", "CTB"], now)[0]!.arrival, null);
});

test("NLB explicit short-workings use counted special-trip pills, not longest-as-standard", async () => {
  const { expandRouteRow } = await import("../src/catalogue.js");
  const { routeVariants, variantKind } = await import("../src/variants.js");
  const { readFileSync } = await import("node:fs");
  const raw = JSON.parse(
    readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
  );
  const entries: RouteEntry[] = raw.routes.map(expandRouteRow);
  const four = entries.find((r) => r.operator === "NLB" && r.routeId === 9)!;
  const patterns = routeVariants(entries, four);
  assert.equal(patterns[0]?.routeId, 9);
  assert.equal(patterns[1]?.routeId, 12);
  assert.deepEqual(variantKind(patterns[1]!, patterns), { kind: "special", n: 1 });
  const eleven = entries.find((r) => r.operator === "NLB" && r.routeId === 14)!;
  const inbound = routeVariants(entries, eleven);
  assert.deepEqual(
    inbound.map((r) => r.routeId),
    [14, 17, 18],
  );
  assert.deepEqual(variantKind(inbound[2]!, inbound), { kind: "special", n: 2 });
  const one = entries.find((r) => r.operator === "NLB" && r.routeId === 1)!;
  assert.equal(one.patterns?.length, 3);
  assert.ok(one.optionalStops?.includes("2"));
  assert.equal(one.variant, undefined, "a note is not a separately published stop sequence");
});

test("NLB retains a published per-bus variant name, but does not manufacture one", () => {
  const [named, ordinary] = parseNlbStopEta(
    payload([
      row("11", "Tai O", { routeVariantName: "via Sha Tsui" }),
      row("11", "Tai O", { routeVariantName: "  " }),
    ]),
    "78",
    journeys,
    atStop,
  );
  assert.equal(named?.routeDescription?.en, "via Sha Tsui");
  assert.equal(ordinary?.routeDescription, null);
});

test("circular destinations match despite width, punctuation, spaces and translated annotations", () => {
  const map = new Map<number, NlbJourney>([
    [
      95,
      {
        code: "39M",
        direction: "O",
        orig: names("Tung Chung Station Bus Terminus", null, null),
        dest: names("Mun Tung Estate  (Circular Route)", "滿東邨 (循環線)", "满东邨 (循环线)"),
      },
    ],
    [
      96,
      {
        code: "39M",
        direction: "I",
        orig: names("Other", null, null),
        dest: names("Another Terminus", null, null),
      },
    ],
  ]);
  for (const destination of [
    "  MUN TUNG ESTATE（Circular） ",
    "Mun Tung Estate",
    "滿東邨（循環線）",
    "满东邨 (循环线)",
  ]) {
    const [bus] = parseNlbStopEta(payload([row("39M", destination, { departed: 1 })]), "78", map, [
      ...map.keys(),
    ]);
    assert.equal(bus?.service.kind === "nlb" && bus.service.routeId, 95, destination);
    assert.equal(bus?.destination.en, "Mun Tung Estate  (Circular Route)");
  }
});

test("unrecognised destinations never choose an arbitrary opposing bound", () => {
  for (const dest of ["Unknown", "", "   "]) {
    assert.equal(parseNlbStopEta(payload([row("11", dest)]), "78", journeys, atStop).length, 0);
  }
});

test("resolve a terminating arrival before excluding it from boarding", () => {
  const map = new Map<number, NlbJourney>([
    [
      44,
      {
        ...journey("N38", "O", "Yat Tung Estate", "Tung Chung Station Bus Terminus"),
        endsHere: true,
      },
    ],
    [45, journey("N38", "I", "Tung Chung Station Bus Terminus", "Yat Tung Estate")],
  ]);
  const incoming = payload([row("N38", "Tung Chung Station Bus Terminus", { departed: 1 })]);
  assert.equal(
    parseNlbStopEta(incoming, "78", map, [44, 45]).length,
    0,
    "not reassigned to Yat Tung",
  );
  const [tracked] = parseNlbStopEta(incoming, "78", map, [44, 45], { includeArrivalOnly: true });
  assert.equal(tracked?.service.kind === "nlb" && tracked.service.routeId, 44);
  assert.equal(tracked?.state, "live", "the same final call can still be traced as an arrival");
  const [boarding] = parseNlbStopEta(payload([row("N38", "Yat Tung Estate")]), "78", map, [44, 45]);
  assert.equal(boarding?.service.kind === "nlb" && boarding.service.routeId, 45);
});

test("bad timestamps and a different pole's rows cannot become countdowns", () => {
  const buses = parseNlbStopEta(
    payload([
      row("N38", "Tung Chung Station Bus Terminus", { eta: "not-a-time", departed: 1 }),
      row("N38", "Tung Chung Station Bus Terminus", { eta: "  ", departed: 1 }),
      row("N38", "Tung Chung Station Bus Terminus", { stop: "79", departed: 1 }),
    ]),
    "78",
    journeys,
    atStop,
  );
  assert.equal(buses.length, 2);
  assert.deepEqual(
    buses.map((bus) => [bus.etaIso, bus.state]),
    [
      [null, "no-signal"],
      [null, "no-signal"],
    ],
  );
});
