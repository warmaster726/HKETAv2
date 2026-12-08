import assert from "node:assert/strict";
import { test } from "vitest";
import { isSpecialVariant, isStandardVariant } from "@hkbus/core";
import type { Arrival, LocalizedNames, RouteEntry, ServiceRef, StopAlternate } from "@hkbus/core";
import {
  entryMarks,
  journeyMark,
  lineMarks,
  unclaimedMarks,
  type LineMark,
} from "../src/lineLabels.js";
import { variantName } from "../src/ui.js";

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
    seq?: number | null;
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
    seq: options.seq === undefined ? 1 : options.seq,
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

test("a bus at a kerb is marked as a special trip, not as KMB's code for one", () => {
  /*
   * The pill used to read "Special trip 3" — KMB's `service_type`, printed on a bus. It is a
   * code with gaps (110 is filed under 1, 2, 5 and 6) and means nothing to a rider, and at a
   * kerb there is nothing for a number to tell apart anyway: the mark rides on a bus whose own
   * row already says where it goes and when. The series numbering belongs to the picker, where
   * several pills sit together with nothing else to separate them.
   */
  const third = arrival(kmbService(3), { at: "2026-11-06T09:00:00+08:00" });
  const marks = lineMarks({
    service: kmbService(3),
    stop: { stopId: "x" },
    description: null,
    arrivals: [third],
  });
  assert.equal(marksAt(marks, 0)[0]?.text, "Special trip");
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
  /*
   * A pin keeps the violet on the board, where there is no departures list to read it off — so
   * it has to be a statement the kerb itself supports. A kerb one pattern owns is one; a kerb
   * the ordinary service shares is not, and the board says nothing there either.
   */
  const entry: StopAlternate["entry"] = {
    operator: "CTB",
    code: "11",
    direction: "O",
    origin: names("Central (Ferry Piers)"),
    destination: names("Jardine's Lookout"),
    variant: 1,
    description: names("Mon–Fri morning departure, terminates at Tai Hang Road"),
  };
  const pinned = lineMarks(
    { service: ctbService(), description: null, arrivals: [] },
    { alternate: { entry, siblings: boundWithStandard(entry) } },
  );
  assert.deepEqual(reasons(pinned.row), ["pattern"]);
  assert.equal(pinned.row[0]?.text, "Mon–Fri morning departure, terminates at Tai Hang Road");

  // No alternate owns this kerb: the pin is the ordinary line and says nothing.
  assert.deepEqual(
    lineMarks({ service: ctbService(), description: null, arrivals: [] }, { alternate: null }).row,
    [],
  );
});

test("a kerb two patterns claim marks nothing", () => {
  /*
   * `alternateIndex` answers null when two patterns would both have to be the only caller at a
   * kerb — the kerb stops being evidence, so it stops being a label. The old code named both,
   * which told the rider less than it looked like it told them: the bus standing there is one of
   * them, and which one is exactly what the label was supposed to answer.
   */
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: [] },
    { alternate: null },
  );
  assert.deepEqual(marks.row, []);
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
  const alternate: StopAlternate = { entry, siblings: boundWithStandard(entry) };
  const buses = [
    arrival(ctbService(), { at: "2026-11-06T08:10:00+08:00" }),
    arrival(ctbService(), { at: "2026-11-06T08:40:00+08:00" }),
  ];
  const marks = lineMarks(
    { service: ctbService(), description: null, arrivals: buses },
    { alternate },
  );

  assert.deepEqual(texts(marksAt(marks, 0)), [
    "Mon–Fri morning departure, terminates at Tai Hang Road",
  ]);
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

/** A complete bound for a hand-made row: its published ordinary journey plus the exceptions. */
const boundWithStandard = (...rows: RouteEntry[]): RouteEntry[] => {
  const first = rows[0]!;
  const plain = routeEntry({
    operator: first.operator,
    code: first.code,
    direction: first.direction,
    routeId: first.routeId,
    routeSeq: first.routeSeq,
  });
  return [plain, ...rows];
};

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
    { alternate: { entry, siblings: boundWithStandard(entry) } },
  );

  assert.deepEqual(reasons(marksAt(marks, 0)), ["pattern", "departure"]);
  assert.deepEqual(texts(marksAt(marks, 0)), ["Sundays & public holidays", "Special departure"]);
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
    const bound = boundWithStandard(row);
    const marks = entryMarks(row, bound);
    assert.equal(
      marks.length > 0,
      !isStandardVariant(row, bound),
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
    routeEntry({
      operator: "GMB",
      routeId: 2000001,
      routeSeq: 1,
      ...(description ? { description } : {}),
    });

  const plain = gmb();
  const short = gmb(names("Short working"));
  const bound = boundWithStandard(short);
  assert.equal(isSpecialVariant(short), true);
  assert.deepEqual(entryMarks(plain, [plain]), []);
  assert.deepEqual(texts(entryMarks(short, bound)), ["Short working"]);
  assert.equal(entryMarks(short, bound)[0]?.special, true);
  // "Supplementary service" says when the ordinary route runs, not that it differs from it.
  const supplementary = gmb(names("Supplementary service"));
  assert.equal(isSpecialVariant(supplementary), false);
  assert.deepEqual(entryMarks(supplementary, boundWithStandard(supplementary)), []);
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
  assert.equal(marksAt(marks, 0)[0]?.text, "Overnight service");
  assert.equal(marksAt(marks, 0)[0]?.special, false);
  assert.equal(marks.row[0]?.special, false);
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
  const kmb = entryMarks(
    routeEntry({ serviceType: 2 }),
    boundWithStandard(routeEntry({ serviceType: 2 })),
  );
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

test("a minibus catalogue row is violet only when it is not the bound's standard", () => {
  const short = routeEntry({
    operator: "GMB",
    routeId: 1,
    routeSeq: 1,
    description: names("Special departure"),
  });
  assert.equal(entryMarks(short, boundWithStandard(short))[0]?.special, true);

  const overnight = routeEntry({
    operator: "GMB",
    routeId: 1,
    routeSeq: 1,
    description: names("Overnight service"),
  });
  const bound = boundWithStandard(overnight);
  // The words are a schedule note, not a journey name; the ordinary row earns no pill at all.
  assert.equal(isSpecialVariant(overnight), false);
  assert.deepEqual(entryMarks(overnight, bound), []);
  assert.equal(isStandardVariant(overnight, bound), true);
});

test("a mark no departure carries is still printable", () => {
  /*
   * The panel prints the row's own marks — the ones no bus could be labelled with. A line whose
   * service type is special is exactly that case: the row knows it, no bus has arrived to say
   * it, and the summary column hands it back rather than going blank.
   */
  const pinned = lineMarks({ service: kmbService(2), description: null, arrivals: [] }, {});
  assert.deepEqual(texts(unclaimedMarks(pinned)), ["Special trip"]);

  const bus = arrival(kmbService(2), { at: "2026-11-06T08:10:00+08:00" });
  const named = lineMarks({ service: kmbService(2), description: null, arrivals: [bus] }, {});
  // The departure carries the line's own mark, so the panel has nothing left to say about it.
  assert.deepEqual(unclaimedMarks(named), []);
});

/* --------------------------------------- a variant bus at a kerb it shares with the ordinary -- */

test("a Citybus variant is marked on its own departure, at a kerb it shares with the ordinary", () => {
  /*
   * The kerb cannot answer here: two patterns of 969 call at Tin Shui Wai Park, so the stop
   * screen used to print their times as one unmarked row and a rider could not tell the night
   * service from the ordinary bus. The feed's `seq` does answer — the ordinary 969 has that kerb
   * at position 8 and the night service at 16 — so the mark belongs to the bus whose sequence
   * says so, and to no other bus in the row.
   */
  const night: StopAlternate = {
    entry: {
      operator: "CTB",
      code: "969",
      direction: "O",
      variant: 2,
      origin: names("Tin Yan Estate"),
      destination: names("Causeway Bay (Moreton Terrace)"),
      stops: ["a", "b", "c"],
    },
    siblings: boundWithStandard({
      operator: "CTB",
      code: "969",
      direction: "O",
      variant: 2,
      origin: names("Tin Yan Estate"),
      destination: names("Causeway Bay (Moreton Terrace)"),
      stops: ["a", "b", "c"],
    }),
  };
  const ctb = (seq: number): Arrival =>
    ({
      ...arrival(
        { kind: "ctb", operator: "CTB", route: "969", direction: "O" },
        { at: "2026-11-06T19:11:00+08:00" },
      ),
      seq,
    }) as Arrival;
  const patternAt = (_line: unknown, _stopId: string, seq: number): StopAlternate | null =>
    seq === 3 ? night : null;
  const marks = lineMarks(
    {
      service: { kind: "ctb", operator: "CTB", route: "969", direction: "O" },
      stop: { stopId: "shared" },
      description: null,
      arrivals: [ctb(1), ctb(3)],
    },
    { patternAt },
  );

  // The ordinary bus's position identifies no variant: no mark, exactly as before.
  assert.deepEqual(marksAt(marks, 0), []);
  // The night bus carries its pattern's words, and only its own row does.
  assert.deepEqual(reasons(marksAt(marks, 1)), ["pattern"]);
  assert.equal(marksAt(marks, 1)[0]?.special, true);
  assert.match(marksAt(marks, 1)[0]!.text, /Alternate/);
  // Nothing is left over for the row: the marks are on the buses.
  assert.deepEqual(unclaimedMarks(marks), []);
});

test("the plate takes its verdict from the pill, not from the row's own code", () => {
  /*
   * The two places a line page can say "this is not the ordinary bus" — the plate beside the
   * company name and the switch under it — used to be two verdicts. The plate asked the opened
   * row's `service_type`/`variant`; the switch asked the joint ledger which journey of the number
   * is the standard. On R8 that made the plate bare over a violet pill (LWB's direct run is
   * `service_type` 1 and still the number's alternate), and it printed the operator's long
   * description where the switch printed "Alternate route".
   *
   * A standard journey earns nothing, in either place.
   */
  const evening = { reason: "service" as const, label: "Special trip 2", special: true };
  assert.deepEqual(journeyMark({ ...evening, special: false, reason: null }), []);
  // Non-standard with no description: the pill's own words, so the two can never disagree.
  assert.deepEqual(
    journeyMark(evening).map((mark) => mark.text),
    ["Special trip 2"],
  );
  assert.deepEqual(
    journeyMark(evening).map((mark) => mark.reason),
    ["service"],
  );
  // Non-standard with the operator's words: those are used, the verdict is unchanged.
  const described = journeyMark(
    { reason: "pattern" as const, label: "Alternate route", special: true },
    routeEntry({ operator: "CTB", variant: 1, description: names("Via Inspiration Lake") }),
  );
  assert.deepEqual(
    described.map((mark) => mark.text),
    ["Via Inspiration Lake"],
  );
  assert.equal(described[0]?.special, true);
});

test("the operator's description renames the plate, and only the plate", () => {
  /*
   * The two places spend words differently, on purpose. A pill has to stay countable — it is one
   * of a row of pills with nothing beside it to explain it — so it says "Alternate 2". The plate
   * has a line to itself, and where the operator wrote what the pattern is ("Night, from Tin Yan
   * Estate") those are the words a rider should read there.
   */
  const night = routeEntry({
    operator: "CTB",
    variant: 2,
    description: names("Night, from Tin Yan Estate"),
  });
  const siblings = [
    routeEntry({ operator: "CTB" }),
    routeEntry({ operator: "CTB", variant: 1, description: names("Mon–Sat morning") }),
    night,
  ];
  // The pill counts.
  assert.equal(variantName(night, siblings), "Alternate 2");
  // The plate quotes, and carries the same verdict as the pill it goes with.
  const plate = journeyMark(
    { reason: "pattern", label: variantName(night, siblings), special: true },
    night,
  );
  assert.deepEqual(
    plate.map((mark) => mark.text),
    ["Night, from Tin Yan Estate"],
  );
  assert.equal(plate[0]?.special, true);
  // With no description published, the plate falls back to the counted pill's words.
  const silent = routeEntry({ operator: "CTB", variant: 2 });
  assert.deepEqual(
    journeyMark({ reason: "pattern", label: "Alternate 2", special: true }, silent).map(
      (mark) => mark.text,
    ),
    ["Alternate 2"],
  );
});

test("NLB pattern names mark only the departure the feed actually names", () => {
  const service: ServiceRef = {
    kind: "nlb",
    operator: "NLB",
    route: "1",
    direction: "O",
    routeId: 1,
  };
  const named = arrival(service, { description: names("via Sha Tsui", "經沙咀") });
  const ordinary = arrival(service);
  const marks = lineMarks({
    service,
    description: names("via Sha Tsui"),
    arrivals: [named, ordinary],
  });
  assert.ok(
    marks.departures[0]!.some((mark) => mark.reason === "pattern" && /Sha Tsui/i.test(mark.text)),
  );
  assert.equal(marks.departures[1]!.length, 0);
});
