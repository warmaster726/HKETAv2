import assert from "node:assert/strict";
import { test } from "vitest";
import type { Arrival, LocalizedNames, ServiceRef, StopAlternate } from "@hkbus/core";
import type { LineGroup } from "../src/data/lines.js";
import { departureViolet, feedHighlights, patternMark, patternViolet } from "../src/lineLabels.js";

/**
 * The violet, tested where it is decided.
 *
 * These are the rules a rider sees as a label: is this row the plain all-day bus or is it not,
 * and which words say so. They are the ones that were wrong before — a row lost its violet
 * because its *next* bus was ordinary, and a status line ("the final bus has departed") marked
 * the ordinary service special — so each case below is written as the sentence it protects.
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

function arrival(
  service: ServiceRef,
  options: {
    at?: string;
    remark?: LocalizedNames | null;
    destination?: LocalizedNames;
    state?: Arrival["state"];
  } = {},
): Arrival {
  return {
    service,
    stop: { operator: service.operator, stopId: "S1" },
    etaSeq: 1,
    etaIso: options.at ?? null,
    destination: options.destination ?? names("Sham Shui Po"),
    remark: options.remark ?? null,
    state: options.state ?? "live",
    seq: 1,
    dataTimestamp: null,
  };
}

function line(service: ServiceRef, arrivals: Arrival[]): LineGroup {
  return {
    key: `${service.operator}:${service.route}:${service.direction}`,
    service,
    operator: service.operator,
    stop: { operator: service.operator, stopId: "S1" },
    destination: names("Sham Shui Po"),
    description: null,
    arrivals,
    state: arrivals[0]?.state ?? "no-signal",
    operators: [service.operator],
  };
}

test("a row is special when any bus on it is, not only the next one", () => {
  // 07:40 is the ordinary bus, 08:10 is the school-day trip. The row must not look ordinary
  // just because the bus arriving first is.
  const special = arrival(kmbService(2), {
    at: "2026-11-06T08:10:00+08:00",
    remark: names("Special departure"),
  });
  const ordinary = arrival(kmbService(1), { at: "2026-11-06T07:40:00+08:00" });
  const highlights = feedHighlights(line(kmbService(1), [ordinary, special]), ordinary, null);

  assert.equal(highlights.special, true);
  assert.equal(highlights.pill, "Special departure");
});

test("the operator's own words are the label, not ours", () => {
  const special = arrival(kmbService(2), {
    at: "2026-11-06T08:10:00+08:00",
    remark: names("ROUTE 104 VIA WATERLOO ROAD"),
    destination: names("Hung Hom Station"),
  });
  const highlights = feedHighlights(line(kmbService(2), [special]), special, null);
  // A shouted remark is de-shouted, and nothing else about it is rewritten: the build may fix
  // the casing of the operator's sentence, never the sentence.
  assert.equal(highlights.pill, "Route 104 via waterloo road");
});

test("a status remark is never violet", () => {
  // "The final bus has departed from this stop" is the feed saying nothing more is coming —
  // a statement about the ordinary service, which must not be marked as a special one.
  const last = arrival(kmbService(1), {
    at: "2026-11-06T23:50:00+08:00",
    remark: names("The final bus has departed from this stop"),
  });
  const highlights = feedHighlights(line(kmbService(1), [last]), last, null);
  assert.equal(highlights.special, false);
  assert.equal(highlights.pill, null);
  // And nothing is printed beside the row either — a violet-free row with a violet sentence
  // on it is the same mistake with the colour moved one element to the right.
  assert.equal(highlights.remark, null);
});

test("a service type that is not the all-day one is special even with no prediction", () => {
  // A line listed at the kerb with nothing reported yet: there is no departure to ask, and the
  // row still knows what it is. No words are invented for it.
  const highlights = feedHighlights(line(kmbService(2), []), null, null);
  assert.equal(highlights.special, true);
  assert.equal(highlights.pill, null);
});

test("a Citybus pattern the kerb names is violet, whatever its destination says", () => {
  // Citybus reports one destination per direction, so the destination is never evidence that a
  // row is the ordinary one. The kerb is.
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
  const highlights = feedHighlights(line(ctbService(), [bus]), bus, alternate);

  assert.equal(highlights.special, true);
  // One alternate of one number needs no number: "Alternate route", not "Alternate 1".
  assert.equal(highlights.pill, "Alternate route");
  assert.deepEqual(highlights.notes, [
    "This pattern: Sundays & public holidays, not via Chater Road",
  ]);
});

test("a remark belongs to the bus that carries it", () => {
  const school = arrival(kmbService(2), {
    at: "2026-11-06T07:40:00+08:00",
    remark: names("Runs on Mondays to Fridays only"),
  });
  const plain = arrival(kmbService(1), { at: "2026-11-06T08:10:00+08:00" });
  const violets = departureViolet([school, plain]);

  assert.equal(violets[0]?.special, true);
  assert.equal(violets[1]?.special, false);
  // A schedule note still marks the bus — a rider on Sunday needs to know it does not run —
  // but it is the bus's remark, not a label for the whole row.
  assert.equal(violets[0]?.text, "Runs on Mondays to Fridays only");
  assert.equal(violets[1]?.text, null);
});

test("a weekday note is the route's business, unless the bus is special", () => {
  // The same sentence, twice. On the ordinary bus of a weekday-only route it describes the
  // route, not the departure, so it is not mentioned; on the special journey it explains why
  // that journey exists, so it is the label.
  const weekdayOnly = "Runs on Mondays to Fridays only";
  const ordinary = arrival(kmbService(1), {
    at: "2026-11-06T08:10:00+08:00",
    remark: names(weekdayOnly),
  });
  const special = arrival(kmbService(2), {
    at: "2026-11-06T08:40:00+08:00",
    remark: names(weekdayOnly),
  });

  const plain = departureViolet([ordinary])[0];
  assert.equal(plain?.special, false);
  assert.equal(plain?.text, null);

  const marked = departureViolet([special])[0];
  assert.equal(marked?.special, true);
  assert.equal(marked?.text, weekdayOnly);
});

test("a status remark prints nothing at all", () => {
  const gone = arrival(kmbService(1), {
    at: "2026-11-06T23:50:00+08:00",
    remark: names("The final bus has departed from this stop"),
  });
  const [violet] = departureViolet([gone]);
  assert.equal(violet?.special, false);
  assert.equal(violet?.text, null);
});

/* --------------------------------------------- one mark for both operators */

test("a KMB service type and a Citybus alternate earn the same violet", () => {
  // Different fields, one idea: this bus is not the ordinary all-day one.
  const kmb = patternMark(kmbService(2), null);
  const ctb = patternMark(ctbService(), {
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
  });

  assert.equal(kmb.special, true);
  assert.equal(ctb.special, true);
  // KMB publishes no name for its service types; the caller prints 「特別班次」 rather than
  // inventing one, so the mark carries no label.
  assert.equal(kmb.label, null);
  assert.equal(ctb.label, "Alternate route");
  assert.equal(ctb.note, "This pattern: Sundays & public holidays, not via Chater Road");
});

test("the ordinary journey of either operator earns nothing", () => {
  assert.equal(patternMark(kmbService(1), null).special, false);
  assert.equal(patternMark(ctbService(), null).special, false);
});

test("a saved line knows it is special before any bus is predicted", () => {
  // The saved board renders from the pin, not from arrivals: a KMB service type with no
  // prediction in the next twenty minutes is still the special bus, and the row must say so.
  const highlights = feedHighlights(line(kmbService(2), []), null, null);
  assert.equal(highlights.special, true);
  assert.equal(highlights.pill, null);
});

/* ------------------------------------------------- alternates that call here --- */

const ctbEntry = (options: {
  variant?: number;
  description?: LocalizedNames;
}): StopAlternate["entry"] => ({
  operator: "CTB",
  code: "104",
  direction: "O",
  origin: names("Kennedy Town"),
  destination: names("Sham Shui Po"),
  ...(options.variant !== undefined ? { variant: options.variant } : {}),
  ...(options.description ? { description: options.description } : {}),
  stops: ["S1"],
});

const serving = (options: { variant?: number; description?: LocalizedNames }): StopAlternate => ({
  entry: ctbEntry(options),
  siblings: [ctbEntry({}), ctbEntry({ variant: 1 }), ctbEntry({ variant: 2 })],
});

test("an alternate that merely calls here still labels the row", () => {
  /*
   * The kerb identifies a pattern only where *nothing else* calls, which is the one stop a rider
   * of the ordinary service never stands at. Everywhere else on the alternate's road the bus can
   * still turn up, and the row used to say nothing at all about it.
   */
  const one = arrival(ctbService(), { at: "2026-11-06T08:10:00+08:00" });
  const highlights = feedHighlights(line(ctbService(), [one]), one, null, "en", [
    serving({ variant: 1, description: names("Mon–Fri morning departure, from Wing Wo Street") }),
  ]);

  assert.equal(highlights.special, true);
  // One alternate, so the pill can name it.
  assert.equal(highlights.pill, "Alternate 1");
  // The operator's sentence about the pattern, in the same words a named kerb uses: this
  // pattern calls here, and that is the whole of what the app knows.
  assert.deepEqual(highlights.notes, [
    "This pattern: Mon–Fri morning departure, from Wing Wo Street",
  ]);
});

test("two alternates at one kerb share the tag and both print their sentence", () => {
  const one = arrival(ctbService(), { at: "2026-11-06T08:10:00+08:00" });
  const highlights = feedHighlights(line(ctbService(), [one]), one, null, "en", [
    serving({ variant: 1, description: names("Via Cape D'Aguilar") }),
    serving({ variant: 2, description: names("Sundays & public holidays, not via Cape D'Aguilar") }),
  ]);

  assert.equal(highlights.special, true);
  // Naming one of the two in the tag would be a guess, and the multi-alternate pill was dropped:
  // the tag says what is true of both of them, and the panel names neither.
  assert.equal(highlights.pill, "Alternate route");
  assert.equal(highlights.notes.length, 2);
});

test("nothing is claimed at a kerb no alternate calls at", () => {
  // `serving` empty is the ordinary case: an all-day Citybus number, a KMB stop, a minibus.
  const one = arrival(ctbService(), { at: "2026-11-06T08:10:00+08:00" });
  const highlights = feedHighlights(line(ctbService(), [one]), one, null, "en", []);
  assert.equal(highlights.special, false);
  assert.equal(highlights.pill, null);
  assert.deepEqual(highlights.notes, []);
});

test("the saved board answers the same question as the stop screen", () => {
  // A pin taken from a shared kerb has to keep the violet on the board, where there is no
  // departures list to read it off.
  const mark = patternViolet(ctbService(), null, [
    serving({ variant: 1, description: names("Via Big Wave Bay & Cape D'Aguilar") }),
  ]);
  assert.equal(mark.special, true);
  assert.equal(mark.label, "Alternate 1");
  assert.deepEqual(mark.notes, ["This pattern: Via Big Wave Bay & Cape D'Aguilar"]);
  // With no alternate serving the kerb, the pin is the ordinary line and says nothing.
  assert.deepEqual(patternViolet(ctbService(), null, []), {
    special: false,
    label: null,
    note: null,
    notes: [],
  });
});
