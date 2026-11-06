import {
  patternIsSpecial,
  specialDepartures,
  specialWords,
  type Arrival,
  type ServiceRef,
  type StopAlternate,
} from "@hkbus/core";
import type { LineGroup } from "./data/lines.js";
import { displayName, pickName, remarkTag, sentenceCase, variantName } from "./ui.js";
import { translate, type Lang } from "./i18n.js";

/**
 * The violet: what makes this line not the plain all-day one, in the operator's own words.
 *
 * Three different things earn the same violet, and a saved line has to say which it is just as
 * loudly as a line at a stop does — otherwise the board is the one screen where a special
 * departure looks ordinary:
 *
 *   the feed      a departure the operator marks, or a service type with no normal bus at the
 *                 same minute. The remark it carries *is* the label when there is one.
 *   the kerb      a Citybus pattern only this pattern calls at (`alternateIndex`). A statement
 *                 about the line here, not about one bus.
 *   the catalogue a KMB/LWB service type that is not the all-day one. Its departures are all the
 *                 same variant, so the feed never marks them — the catalogue row is the record.
 */
export interface LineHighlights {
  /**
   * Is this row special at all — a special departure, or an alternate route the kerb names.
   *
   * The view used to derive this itself, from the next bus, while this function derived the
   * words from the same list: two answers to one question, and the pill was gated on the
   * other one. The row's verdict belongs here, with the words it produces.
   */
  special: boolean;
  /** Text for the violet pill on a collapsed row, or null when this line is the plain one. */
  pill: string | null;
  /** The first departure's remark, when the operator wrote one — shown beside the pill. */
  remark: string | null;
  /** Every violet message for an opened row, in the order they should read. */
  notes: string[];
}

/** The violet that belongs to one departure, and to nothing else. */
export interface DepartureViolet {
  /** The feed marks this departure as a special in its own right. */
  special: boolean;
  /** The operator's own remark for this departure, de-shouted; null when it wrote none. */
  text: string | null;
}

/**
 * The violet of each departure in a list, one answer per bus.
 *
 * A remark belongs to the bus that carries it, not to the number: on a route where the 07:40
 * is a school-day trip and the 08:10 is not, a line-level label is wrong for one of them. So
 * the board marks departures, one at a time — the same rule the stop screen applies, which is
 * why the derivation lives here rather than in either view.
 */
export function departureViolet(
  arrivals: readonly Arrival[],
  lang: Lang = "en",
): DepartureViolet[] {
  const specials = new Set(specialDepartures(arrivals));
  return arrivals.map((arrival) => {
    const special = specials.has(arrival);
    return {
      special,
      /*
       * Only a special bus gets words.
       *
       * "Runs on Mondays to Fridays only" on an ordinary bus is a property of the *route* — a
       * weekday route is not a special one on a weekday — so it is not mentioned anywhere. The
       * same sentence on a special journey is the operator explaining why that journey exists,
       * which is exactly what a violet label is for. `specialWords` draws that line; the row's
       * own verdict decides which side of it a bus is on.
       */
      text: special ? sentenceCase(specialWords(arrival, lang)) || null : null,
    };
  });
}

/**
 * The violet a *pattern* earns, whichever operator published it.
 *
 * KMB and Citybus say the same thing in different fields — a `service_type` other than 1, or a
 * second stop list the build numbers — and the app used to answer "is this special?" once for
 * each of them, in different files, for different screens. This is that answer, once:
 * `patternIsSpecial` in `@hkbus/core`, which asks `specialVerdict` in `@hkbus/domain`.
 *
 * `label` is what to call the pattern when the operator named it (a Citybus alternate); a
 * KMB service type has no name of its own, so the caller falls back to 「特別班次」/"Special
 * trip" rather than inventing one.
 */
export interface PatternMark {
  special: boolean;
  label: string | null;
  /** The operator's sentence about the pattern, when it wrote one. */
  note: string | null;
  /**
   * Every sentence there is to print, in reading order.
   *
   * One kerb can be on two alternates of the same number, and each has its own words; `note`
   * stays the first of them so a single-note caller reads the same as before.
   */
  notes: readonly string[];
}

export function patternMark(
  service: ServiceRef,
  alternate: StopAlternate | null,
  lang: Lang = "en",
): PatternMark {
  const special = patternIsSpecial(
    {
      operator: service.operator,
      serviceType: "serviceType" in service ? service.serviceType : undefined,
      variant: alternate?.entry.variant,
    },
    { kerbAlternate: alternate !== null },
  );
  const note = alternate?.entry.description
    ? translate(lang, "route.pattern", {
        text: displayName(pickName(alternate.entry.description, lang)),
      })
    : null;
  return {
    special,
    label: alternate ? variantName(alternate.entry, alternate.siblings, lang) : null,
    note,
    notes: note ? [note] : [],
  };
}

/**
 * What to call a set of alternates in one tag.
 *
 * One alternate is named ("Alternate 1"). Two at the same kerb are not: naming one of them in
 * the tag would be a guess, and a tag with two names in it is the multi-alternate pill this app
 * dropped on purpose. They are still alternates of this number, so the tag says that much —
 * 「替代走線」/"Alternate route" — and the opened panel prints both sentences.
 */
function servingLabel(marks: readonly PatternMark[], lang: Lang): string | null {
  if (marks.length === 0) return null;
  if (marks.length === 1) return marks[0]?.label ?? null;
  return translate(lang, "route.variant.alternate");
}

/**
 * The violet of a *line at one kerb*, whichever way the catalogue names the pattern.
 *
 * The saved-lines board and the stop screen both need this answer, and it has two sources: the
 * kerb that identifies a pattern, and the alternates that merely call here. The first wins when
 * both apply — a kerb only that pattern calls at says more than "the alternate stops here too".
 */
export function patternViolet(
  service: ServiceRef,
  alternate: StopAlternate | null,
  serving: readonly StopAlternate[],
  lang: Lang = "en",
): PatternMark {
  if (alternate) return patternMark(service, alternate, lang);
  const marks = serving
    .map((entry) => patternMark(service, entry, lang))
    .filter((mark) => mark.special);
  if (marks.length === 0) return { special: false, label: null, note: null, notes: [] };
  const notes = marks.flatMap((mark) => mark.notes);
  return {
    special: true,
    label: servingLabel(marks, lang),
    note: notes[0] ?? null,
    notes,
  };
}

/**
 * The violet from what the feed and the kerb say.
 *
 * `first` is the departure the row is showing: on a number published under two service types
 * the same bus appears twice, and only the one on screen may decide the row's label.
 */
export function feedHighlights(
  line: LineGroup,
  first: Arrival | null,
  alternate: StopAlternate | null,
  lang: Lang = "en",
  /**
   * Alternates of this number that *call* at this kerb, whether or not the kerb names one
   * (`alternatesServing`). Empty on KMB, on the minibuses, and at any stop no alternate serves.
   */
  serving: readonly StopAlternate[] = [],
): LineHighlights {
  const arrivals = line.arrivals;
  const violets = departureViolet(arrivals, lang);
  /*
   * A row is special if *any* bus in it is, not only the soonest one.
   *
   * The verdict used to be taken from `first` — the next departure — and that is a statement
   * about one bus being asked to stand for the whole row. It failed both ways round: a row
   * whose next bus is the ordinary one lost the violet while a special was still to come, and
   * a row with no prediction at all (a line listed at the kerb, no bus reported yet) could
   * never be marked, because there was no departure to ask.
   *
   * The row's own service type covers the second case: KMB and LWB name a non-all-day journey
   * in `service_type`, and that number belongs to the row whatever the feed has said so far.
   * A Citybus alternate has no service type at all and is identified by the kerb, which
   * `alternateIndex` answers separately — and, since Citybus reports one destination per
   * direction, the destination a row is titled with is never evidence either way.
   */
  const pattern = patternMark(line.service, alternate, lang);
  /*
   * The alternates that stop here without the kerb naming them.
   *
   * A kerb only identifies a pattern when *only* that pattern calls there — the point where the
   * data stops being ambiguous, and also the stop only the alternate visits. Everywhere else on
   * the alternate's own road the ordinary service calls too, so no single departure can be
   * picked out: the bus the rider is waiting for may be the alternate, and the feed will not
   * say which.
   *
   * Staying silent there hid a bus that does stop at this kerb. What the catalogue publishes is
   * a statement about the line — the alternate calls here — so the row carries it, in the
   * operator's own sentence. The departures themselves stay unmarked: marking them all would
   * call the ordinary bus special, which is the mistake this whole feature exists to avoid.
   */
  const servingMarks = alternate
    ? []
    : serving.map((entry) => patternMark(line.service, entry, lang));
  const servingSpecial = servingMarks.filter((mark) => mark.special);
  const special =
    pattern.special || servingSpecial.length > 0 || violets.some((violet) => violet.special);
  // The operator's own words for the special bus in this row — the first one that carries a
  // remark, rather than the first bus's. Where it wrote none, the pill falls back to
  // "Special trip"/「特別班次」, which is still a violet label with words in it.
  /*
   * The operator's own words for the special bus in this row, and nothing else.
   *
   * `remarkTag` returns any remark that is not a schedule note or an operator name, which
   * includes status lines — 「尾班車已過」, "the final bus has departed". Those are exactly the
   * remarks `remarkKind` exists to keep out of the violet, so the fallback to the next bus's
   * remark is gone: a row marked special by its service type alone gets the plain label, and a
   * row whose only remark is a status line gets nothing printed in violet at all.
   */
  const specialText = violets.find((violet) => violet.special && violet.text)?.text ?? null;
  /*
   * A Citybus pattern the kerb identifies: the pill names the pattern, and the operator's own
   * sentence for it is the message. Where the operator wrote no sentence, the panel says
   * nothing — the pill already says which alternate this is, and repeating it tells nobody
   * anything twice.
   */
  const alternateNotes = alternate
    ? pattern.note
      ? [pattern.note]
      : []
    : servingSpecial.flatMap((mark) => (mark.note ? [mark.note] : []));

  /*
   * The opened row prints only what is about the *line* here — the Citybus pattern the kerb
   * identifies. A departure's own remark is printed on that departure's row now (both here and
   * on the board), so repeating the list above it would say every sentence twice.
   */
  return {
    special,
    // The bus's own remark first — the operator's sentence about *this* departure — and the
    // pattern's name when there is none, so a KMB service type that came with no words still
    // shows a violet with a label in it.
    // A shared kerb can be on two alternates of the same number: the pill names one only when
    // the data names one, and the panel prints both sentences. Two names in a tag is the
    // multi-alternate pill this app dropped on purpose.
    pill: specialText ?? pattern.label ?? servingLabel(servingSpecial, lang),
    remark: special ? null : sentenceCase(remarkTag(first, lang)) || null,
    notes: alternateNotes,
  };
}
