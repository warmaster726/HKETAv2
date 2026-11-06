import assert from "node:assert/strict";
import { test } from "vitest";
import { isSpecialVariant } from "@hkbus/core";
import type { Arrival, LocalizedNames, RouteEntry, ServiceRef, StopAlternate } from "@hkbus/core";
import { entryMarks, lineMarks, unclaimedMarks, type LineMark } from "../src/lineLabels.js";

/**
 * The violet marks, tested where they are decided.
 *
 * Two promises are what a rider sees, and both were broken by the old four-function model:
 *
 *   a mark says *which* attribute is the exception — its service, its pattern, its own remark —
 *   so a violet pill is never a bare heading;
 *
 *   a mark rides on the departure it describes, so the ordinary bus three rows down a violet row
 *   is not painted violet with it.
 *
 * Each case below is written as the sentence it protects.
 */

const names = (en: string, tc = en): LocalizedNames => ({ en, tc, sc: null });

const kmbService = (serviceType = 1): ServiceRef => ({
  kind: "kmb",
  operator: "KMB",
  route: "104",
  direction: "O",
  serviceType,
});

const ctbService = (): ServiceRef => ({
  kind: "ctb",
  operator: "CTB",
  route: "104",
  direction: "O",
});

const gmbService = (): ServiceRef => ({
  kind: "gmb",
  operator: "GMB",
  region: "NT",
  routeId: 2000001,
  routeSeq: 1,
  routeCode: "54",
});

function arrival(
  service: ServiceRef,
  options: {
    at?: string;
    remark?: LocalizedNames | null;
    description?: LocalizedNames | null;
    destination?: LocalizedNames;
    state?: Arrival["state"];
  } = {},
): Arrival {
  return {
    service,
    stop: { operator: service.operator, stopId: "S1" },
    etaSeq: 1,
    etaIso: options.at ?? null,
    ...(options.description ? { routeDescription: options.description } : {}),
    destination: options.destination ?? names("Sham Shui Po"),
    remark: options.remark ?? null,
    state: options.state ?? "live",
    seq: 1,
    dataTimestamp: null,
  };
}

/** The marks of one departure, by index — the shape the departure rows draw. */
const marksAt = (marks: { departures: LineMark[][] }, index: number): LineMark[] =>
  marks.departures[index] ?? [];

const reasons = (marks: readonly LineMark[]): string[] => marks.map((mark) => mark.reason);
const texts = (marks: readonly LineMark[]): string[] => marks.map((mark) => mark.text);

/* --------------------------------------------------- a mark names its attribute -- */

test("a KMB service type is a service mark, in the app's plain wording", () => {
  // KMB publishes the fact in `service_type` and no words for it, so the label is the plain
  // wording — but it is labelled: the pill reads "Service · Special trip", not "Special".
  const special = arrival(kmbService(2), { at: "2026-11-06T08:10:00+08:00" });
  const marks = lineMarks({ service: kmbService(1), description: null, arrivals: [special] });

  assert.deepEqual(reasons(marksAt(marks, 0)), ["service"]);
  assert.equal(marksAt(marks, 0)[0]?.text, "Special trip");
  assert.equal(marksAt(marks, 0)[0]?.special, true);
});

test("a third service type keeps its number, because two pills would read alike", () => {
  const third = arrival(kmbService(3), { at: "2026-11-06T09:00:00+08:00" });
  const marks = lineMarks({ service: kmbService(3), description: null, arrivals: [third] });
  assert.equal(marksAt(marks, 0)[0]?.text, "Special trip 3");
});

test("the ordinary KMB service earns nothing at all", () => {
  const ordinary = arrival(kmbService(1), { at: "2026-11-06T07:40:00+08:00" });
  const marks = lineMarks({ service: kmbService(1), description: null, arrivals: [ordinary] });
  assert.deepEqual(marksAt(marks, 0), []);
  // Nor does the row: an unmarked row *is* the ordinary journey, and a grey pill saying so on
  // every row is the noise the violet was accused of.
  assert.deepEqual(marks.row, []);
});

test("a Citybus pattern the kerb names is a pattern mark carrying the operator's name", () => {
  const alternate: StopAlternate = {
    entry: {
      operator: "CTB",
      code: "104",
      direction: "O",
      origin: names("Kennedy Town"),
      destination: names("Sham Shui Po"),
      variant: 1,
      description: names("Sundays & public holidays, not via Chater Road"),
    },
    siblings: [
      {
        operator: "CTB",
        code: "104",
        direction: "O",
        origin: names("Kennedy Town"),
        destination: names("Sham Shui Po"),
      },
      {
        operator: "CTB",
        code: "104",
        direction: "O",
        origin: names("Kennedy Town"),
        destination: names("Sham Shui Po"),
        variant: 1,
      },
    ],
  };
  const bus = arrival(ctbService(), { at: "2026-11-06T09:00:00+08:00" });
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: [bus] },
    { alternate },
  );

  assert.deepEqual(reasons(marksAt(marks, 0)), ["pattern"]);
  assert.equal(marksAt(marks, 0)[0]?.text, "Sundays & public holidays, not via Chater Road");
});

test("an unnamed Citybus alternate falls back to the plain wording, never an em dash", () => {
  const entry = (variant?: number): StopAlternate["entry"] => ({
    operator: "CTB",
    code: "104",
    direction: "O",
    origin: names("Kennedy Town"),
    destination: names("Sham Shui Po"),
    ...(variant !== undefined ? { variant } : {}),
  });
  const alternate: StopAlternate = {
    entry: entry(1),
    siblings: [entry(), entry(1), entry(2)],
  };
  const bus = arrival(ctbService(), { at: "2026-11-06T09:00:00+08:00" });
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: [bus] },
    { alternate },
  );
  assert.equal(marksAt(marks, 0)[0]?.text, "Alternate 1");
});

/* ------------------------------------------------ a mark rides on its departure -- */

test("a remark belongs to the bus that carries it", () => {
  const school = arrival(kmbService(2), {
    at: "2026-11-06T07:40:00+08:00",
    remark: names("Runs on Mondays to Fridays only"),
  });
  const plain = arrival(kmbService(1), { at: "2026-11-06T08:10:00+08:00" });
  const marks = lineMarks({ service: kmbService(1), description: null, arrivals: [school, plain] });

  // The special bus carries both attributes, in that order: its service, then its own remark.
  assert.deepEqual(reasons(marksAt(marks, 0)), ["service", "departure"]);
  assert.deepEqual(texts(marksAt(marks, 0)), ["Special trip", "Runs on Mondays to Fridays only"]);
  // The ordinary bus behind it carries nothing — the row is not a heading.
  assert.deepEqual(marksAt(marks, 1), []);
});

test("a row's violet does not depend on which bus arrives first", () => {
  const ordinary = arrival(kmbService(1), { at: "2026-11-06T07:40:00+08:00" });
  const special = arrival(kmbService(2), { at: "2026-11-06T08:10:00+08:00" });
  const marks = lineMarks({
    service: kmbService(1),
    description: null,
    arrivals: [ordinary, special],
  });

  assert.deepEqual(marksAt(marks, 0), []);
  assert.equal(marksAt(marks, 1)[0]?.reason, "service");
});

test("a status remark is never a mark", () => {
  // "The final bus has departed from this stop" is the feed saying nothing more is coming — a
  // statement about the ordinary service, which must not be dressed as a special one.
  const gone = arrival(kmbService(1), {
    at: "2026-11-06T23:50:00+08:00",
    remark: names("The final bus has departed from this stop"),
  });
  const marks = lineMarks({ service: kmbService(1), description: null, arrivals: [gone] });
  assert.deepEqual(marksAt(marks, 0), []);
});

test("a weekday note is the route's business, unless the bus is special", () => {
  // The same sentence twice. On the ordinary bus of a weekday-only route it describes the
  // route, not the departure, so it is not mentioned; on the special journey it explains why
  // that journey exists, so it is the mark.
  const weekdayOnly = "Runs on Mondays to Fridays only";
  const ordinary = arrival(kmbService(1), {
    at: "2026-11-06T08:10:00+08:00",
    remark: names(weekdayOnly),
  });
  const special = arrival(kmbService(2), {
    at: "2026-11-06T08:40:00+08:00",
    remark: names(weekdayOnly),
  });

  const plain = lineMarks({ service: kmbService(1), description: null, arrivals: [ordinary] });
  assert.deepEqual(marksAt(plain, 0), []);

  const marked = lineMarks({ service: kmbService(2), description: null, arrivals: [special] });
  assert.deepEqual(texts(marksAt(marked, 0)), ["Special trip", weekdayOnly]);
});

/* ----------------------------------------------- a line with nothing predicted yet -- */

test("a row marks what it is when no bus carries the mark", () => {
  // A saved line with nothing in the next twenty minutes: its service type is still the
  // special one, and the row says so even though there is no departure to attach it to.
  const marks = lineMarks({ service: kmbService(2), description: null, arrivals: [] });
  assert.deepEqual(marks.departures, []);
  assert.deepEqual(reasons(marks.row), ["service"]);
  assert.equal(marks.row[0]?.text, "Special trip");
});

test("the saved board asks the same question as the stop screen", () => {
  // A pin taken from a shared kerb keeps the violet on the board, where there is no departures
  // list to read it off.
  const entry = (variant?: number): StopAlternate["entry"] => ({
    operator: "CTB",
    code: "104",
    direction: "O",
    origin: names("Kennedy Town"),
    destination: names("Sham Shui Po"),
    ...(variant !== undefined ? { variant } : {}),
  });
  const serving: StopAlternate = {
    entry: { ...entry(1), description: names("Via Big Wave Bay & Cape D'Aguilar") },
    siblings: [entry(), entry(1), entry(2)],
  };

  const shared = lineMarks(
    { service: ctbService(), description: null, arrivals: [] },
    { serving: [serving] },
  );
  assert.deepEqual(reasons(shared.row), ["pattern"]);
  assert.equal(shared.row[0]?.text, "Via Big Wave Bay & Cape D'Aguilar");

  // No alternate calls here: the pin is the ordinary line and says nothing.
  assert.deepEqual(
    lineMarks({ service: ctbService(), description: null, arrivals: [] }, { serving: [] }).row,
    [],
  );
});

test("two alternates at one kerb are two marks, not one guess", () => {
  const entry = (variant: number, description: string): StopAlternate["entry"] => ({
    operator: "CTB",
    code: "104",
    direction: "O",
    origin: names("Kennedy Town"),
    destination: names("Sham Shui Po"),
    variant,
    description: names(description),
  });
  const siblings = [entry(1, "Via Cape D'Aguilar"), entry(2, "Sundays, not via Cape D'Aguilar")];
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: [] },
    {
      serving: siblings.map((one) => ({ entry: one, siblings })),
    },
  );

  // Each pattern is named once, on the row: the app knows both call here and cannot tell which
  // bus is which, so no departure is labelled. Three departures repeating both names said the
  // same thing three times.
  assert.deepEqual(texts(marks.row), ["Via Cape D'Aguilar", "Sundays, not via Cape D'Aguilar"]);
  const buses = [arrival(ctbService(), { at: "2026-11-06T08:10:00+08:00" })];
  const withBuses = lineMarks(
    { service: ctbService(), description: null, arrivals: buses },
    { serving: siblings.map((one) => ({ entry: one, siblings })) },
  );
  assert.deepEqual(marksAt(withBuses, 0), []);
});

test("a kerb only one pattern calls at names every bus standing there", () => {
  // The catalogue's `onlyStops` says no other pattern of the number calls here, so every
  // departure at this kerb is that pattern and each one carries its name.
  const entry: StopAlternate["entry"] = {
    operator: "CTB",
    code: "11",
    direction: "O",
    origin: names("Central (Ferry Piers)"),
    destination: names("Jardine's Lookout"),
    variant: 1,
    description: names("Mon–Fri morning departure, terminates at Tai Hang Road"),
  };
  const alternate: StopAlternate = { entry, siblings: [entry] };
  const buses = [
    arrival(ctbService(), { at: "2026-11-06T08:10:00+08:00" }),
    arrival(ctbService(), { at: "2026-11-06T08:40:00+08:00" }),
  ];
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: buses },
    { alternate },
  );

  assert.deepEqual(texts(marksAt(marks, 0)), ["Mon–Fri morning departure, terminates at Tai Hang Road"]);
  assert.deepEqual(texts(marksAt(marks, 1)), texts(marksAt(marks, 0)));
});

test("two sources saying the same thing print one pill", () => {
  const bus = arrival(ctbService(), {
    at: "2026-11-06T09:00:00+08:00",
    remark: names("Special departure"),
  });
  const marks = lineMarks({ service: ctbService(), description: null, arrivals: [bus] });
  assert.equal(marksAt(marks, 0).length, 1);
});

const routeEntry = (over: Partial<RouteEntry>): RouteEntry => ({
  operator: "KMB",
  code: "104",
  direction: "O",
  origin: names("Kennedy Town"),
  destination: names("Sham Shui Po"),
  ...over,
});

/* ------------------------------------------- what the old four functions said -- */

/*
 * The app used to answer these questions four times over — `patternMark`, `patternViolet`,
 * `departureViolet`, `feedHighlights` — and the answers drifted. Everything they asserted is
 * asserted here against the one producer, so removing them removed no coverage.
 */

test("the operator's own words are the label, de-shouted and otherwise untouched", () => {
  // The old `feedHighlights` test asked for exactly this sentence. The build may fix the casing
  // of a shouted remark; it may not rewrite the sentence, and it must not de-shout "104".
  const shouted = arrival(kmbService(2), {
    at: "2026-11-06T08:10:00+08:00",
    remark: names("ROUTE 104 VIA WATERLOO ROAD"),
    destination: names("Hung Hom Station"),
  });
  const marks = lineMarks({ service: kmbService(2), description: null, arrivals: [shouted] });
  assert.deepEqual(texts(marksAt(marks, 0)), ["Special trip", "Route 104 via waterloo road"]);
});

test("two attributes on one bus are two pills, service first", () => {
  // `specialVerdict` used to report `["pattern", "kerb", "departure"]` for this bus: one verdict
  // with a list of reasons. The reasons are now the pills themselves, in the order they print.
  const entry: StopAlternate["entry"] = {
    operator: "CTB",
    code: "104",
    direction: "O",
    origin: names("Kennedy Town"),
    destination: names("Sham Shui Po"),
    variant: 2,
    description: names("Sundays & public holidays"),
  };
  const bus = arrival(ctbService(), {
    at: "2026-11-06T08:10:00+08:00",
    remark: names("Special departure"),
  });
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: [bus] },
    { alternate: { entry, siblings: [entry] } },
  );

  assert.deepEqual(reasons(marksAt(marks, 0)), ["pattern", "departure"]);
  assert.deepEqual(texts(marksAt(marks, 0)), ["Sundays & public holidays", "Special departure"]);
});

test("an alternate that merely calls here is named when it is the only one", () => {
  // The kerb identifies nothing, but one alternate calls, so the row can name it — the case
  // the old `patternViolet` handled with an "Alternate 1" tag.
  const entry = (variant?: number): StopAlternate["entry"] => ({
    operator: "CTB",
    code: "104",
    direction: "O",
    origin: names("Kennedy Town"),
    destination: names("Sham Shui Po"),
    ...(variant !== undefined ? { variant } : {}),
  });
  const only: StopAlternate = { entry: entry(1), siblings: [entry(), entry(1), entry(2)] };
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: [] },
    { serving: [only] },
  );
  assert.deepEqual(texts(marks.row), ["Alternate 1"]);
  assert.equal(marks.row[0]?.reason, "pattern");
  assert.equal(marks.row[0]?.special, true);
});

test("two unnamed alternates print both plain wordings, never one guess", () => {
  const noName = (variant: number): StopAlternate["entry"] => ({
    operator: "CTB",
    code: "104",
    direction: "O",
    origin: names("Kennedy Town"),
    destination: names("Sham Shui Po"),
    variant,
  });
  const siblings = [noName(1), noName(2)];
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: [] },
    { serving: siblings.map((entry) => ({ entry, siblings })) },
  );
  assert.deepEqual(texts(marks.row), ["Alternate 1", "Alternate 2"]);
});

test("a catalogue row is marked exactly when the line is special", () => {
  /*
   * `patternIsSpecial` was the catalogue-row form of the verdict, deleted with `specialVerdict`.
   * The row now answers by producing marks, and the two vocabularies must not disagree: a row
   * that `isSpecialVariant` calls the ordinary one prints nothing, and every row it calls
   * special prints at least one pill.
   */
  const busRows: RouteEntry[] = [
    routeEntry({}),
    routeEntry({ serviceType: 2 }),
    routeEntry({ serviceType: 3 }),
    routeEntry({ operator: "CTB" }),
    routeEntry({ operator: "CTB", variant: 1 }),
    routeEntry({ operator: "CTB", variant: 2 }),
  ];
  for (const row of busRows) {
    const marks = entryMarks(row, [row]);
    assert.equal(
      marks.length > 0,
      isSpecialVariant(row),
      `${row.operator} ${row.code} type=${row.serviceType ?? "-"} v=${row.variant ?? "-"}`,
    );
  }

  /*
   * A minibus is the case that test cannot cover, and the reason the rule is written as two
   * rules rather than one: it has no service type and no numbered patterns — `isSpecialVariant`
   * is false for every minibus row — and what tells a rider it is special is the name the
   * operator gave the run. A row that named nothing prints nothing; a row that named something
   * prints it, violet only when the name itself says the journey differs.
   */
  const gmb = (description?: LocalizedNames): RouteEntry =>
    routeEntry({ operator: "GMB", routeId: 2000001, routeSeq: 1, ...(description ? { description } : {}) });

  assert.equal(isSpecialVariant(gmb(names("Short working"))), false);
  assert.deepEqual(entryMarks(gmb()), []);
  assert.deepEqual(texts(entryMarks(gmb(names("Short working")))), ["Short working"]);
  assert.equal(entryMarks(gmb(names("Short working")))[0]?.special, true);
  assert.equal(entryMarks(gmb(names("Supplementary service")))[0]?.special, false);
});

/* ------------------------------------------------------------ green minibuses -- */

test("a minibus run the operator named is a service mark in its own words", () => {
  const run = arrival(gmbService(), {
    at: "2026-11-06T09:00:00+08:00",
    description: names("Short working"),
  });
  const line = { service: gmbService(), description: names("Short working"), arrivals: [run] };
  const marks = lineMarks(line);

  assert.deepEqual(reasons(marksAt(marks, 0)), ["service"]);
  assert.equal(marksAt(marks, 0)[0]?.text, "Short working");
  // "Short working" describes a journey that differs, so it earns the violet.
  assert.equal(marksAt(marks, 0)[0]?.special, true);
  // The name is the line's too, and it prints once on the row as it does on the departure.
  assert.deepEqual(texts(marks.row), ["Short working"]);
});

test("a minibus name that describes an ordinary run is grey, not violet", () => {
  // "Overnight service" is how that route always runs. The name is worth printing; a warning
  // colour is not, and painting it violet is what the old tag got wrong.
  const run = arrival(gmbService(), {
    at: "2026-11-06T23:30:00+08:00",
    description: names("Overnight service"),
  });
  const marks = lineMarks({
    service: gmbService(),
    description: names("Overnight service"),
    arrivals: [run],
  });

  assert.equal(marksAt(marks, 0)[0]?.reason, "service");
  assert.equal(marksAt(marks, 0)[0]?.special, false);
});

test("a minibus with no published name prints nothing", () => {
  const run = arrival(gmbService(), { at: "2026-11-06T09:00:00+08:00" });
  const marks = lineMarks({ service: gmbService(), description: null, arrivals: [run] });
  assert.deepEqual(marksAt(marks, 0), []);
  assert.deepEqual(marks.row, []);
});

/* ---------------------------------------------------------- catalogue rows -- */
test("a catalogue row is marked by the same two attributes as a departure", () => {
  // The line page has no departures, so it asks the row-shaped question — and gets the same
  // answers: a KMB service type is a service, a Citybus alternate is a pattern.
  const kmb = entryMarks(routeEntry({ serviceType: 2 }), [routeEntry({ serviceType: 2 })]);
  assert.deepEqual(reasons(kmb), ["service"]);
  assert.equal(kmb[0]?.text, "Special trip");

  const ctb = entryMarks(
    routeEntry({
      operator: "CTB",
      variant: 1,
      description: names("Sundays & public holidays, not via Chater Road"),
    }),
    [routeEntry({ operator: "CTB" }), routeEntry({ operator: "CTB", variant: 1 })],
  );
  assert.deepEqual(reasons(ctb), ["pattern"]);
  assert.equal(ctb[0]?.text, "Sundays & public holidays, not via Chater Road");
});

test("a catalogue row the operator never distinguished earns nothing", () => {
  assert.deepEqual(entryMarks(routeEntry({})), []);
  assert.deepEqual(entryMarks(routeEntry({ operator: "CTB" })), []);
  // A minibus "Normal run" pill is not a thing either: unmatched rows are the normal run.
  assert.deepEqual(entryMarks(routeEntry({ operator: "GMB", routeId: 1, routeSeq: 1 })), []);
});

test("a minibus catalogue row carries its run's name, grey or violet by the same test", () => {
  const short = entryMarks(
    routeEntry({ operator: "GMB", routeId: 1, routeSeq: 1, description: names("Special departure") }),
  );
  assert.equal(short[0]?.special, true);

  const overnight = entryMarks(
    routeEntry({ operator: "GMB", routeId: 1, routeSeq: 1, description: names("Overnight service") }),
  );
  assert.equal(overnight[0]?.text, "Overnight service");
  assert.equal(overnight[0]?.special, false);
});

test("a mark no departure carries is still printable", () => {
  // The expanded panel prints the row's own marks — the ones no bus could be labelled with —
  // and would print a named kerb's pattern twice if it did not ask what was already claimed.
  const entry = (variant: number, description: string): StopAlternate["entry"] => ({
    operator: "CTB",
    code: "104",
    direction: "O",
    origin: names("Kennedy Town"),
    destination: names("Sham Shui Po"),
    variant,
    description: names(description),
  });
  const siblings = [entry(1, "Via Cape D'Aguilar"), entry(2, "Sundays, not via Cape D'Aguilar")];
  const bus = arrival(ctbService(), { at: "2026-11-06T08:10:00+08:00" });
  const shared = lineMarks(
    { service: ctbService(), description: null, arrivals: [bus] },
    { serving: siblings.map((one) => ({ entry: one, siblings })) },
  );
  assert.deepEqual(texts(unclaimedMarks(shared)), [
    "Via Cape D'Aguilar",
    "Sundays, not via Cape D'Aguilar",
  ]);

  const named = lineMarks(
    { service: ctbService(), description: null, arrivals: [bus] },
    { alternate: { entry: siblings[0]!, siblings } },
  );
  // Its departure carries the pattern, so the panel has nothing left to say about the line.
  assert.deepEqual(unclaimedMarks(named), []);
});
