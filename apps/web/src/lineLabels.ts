import { specialDepartures, variantKind, type Arrival, type StopAlternate } from "@hkbus/core";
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
export function departureViolet(arrivals: readonly Arrival[]): DepartureViolet[] {
  const specials = new Set(specialDepartures(arrivals));
  return arrivals.map((arrival) => ({
    special: specials.has(arrival),
    // Empty and absent mean the same thing here, and `null` is the one that reads as "none".
    text: sentenceCase(remarkTag(arrival)) || null,
  }));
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
): LineHighlights {
  const arrivals = line.arrivals;
  const specials = new Set(specialDepartures(arrivals));
  const special = first ? specials.has(first) : false;
  const specialText = special ? sentenceCase(remarkTag(first, lang)) : null;
  /*
   * A Citybus pattern the kerb identifies: the pill names the pattern, and the operator's own
   * sentence for it is the message. Where the operator wrote no sentence, the panel says
   * nothing — the pill already says which alternate this is, and repeating it tells nobody
   * anything twice.
   *
   * Where the ordinary service never comes to this kerb and more than one alternate does — 9's
   * 大浪灣, reached by both Big Wave Bay runnings and by neither of the others — every one of
   * them is named, and the panel says the thing the names alone cannot: that no ordinary bus
   * stops here. That case used to print nothing at all.
   */
  const names = (alternate?.entries ?? []).map((entry) =>
    variantName(entry, alternate?.siblings ?? [], lang),
  );
  /*
   * Several alternates, one pill: the numbers alone. "替代走線 1、3" fits where "替代走線 1、
   * 替代走線 3" is cut to "替代走線 1、替…" on a 390 px row, and the numbers are the part that
   * tells the two apart — the operator's sentence for each rides on the opened panel.
   */
  const numbers = (alternate?.entries ?? []).map((entry) => {
    const kind = variantKind(entry, alternate?.siblings ?? []);
    return kind.kind !== "standard" ? kind.n : undefined;
  });
  const numbered = numbers.every((n) => n !== undefined);
  const alternateLabel =
    names.length === 0
      ? null
      : names.length === 1
        ? names[0]!
        : numbered
          ? translate(lang, "route.variant.alternateN", {
              n: numbers.join(lang === "tc" ? "、" : ", "),
            })
          : names.join(lang === "tc" ? "、" : ", ");
  const several = (alternate?.entries.length ?? 0) > 1;
  const alternateNotes = (alternate?.entries ?? [])
    .map((entry, index) => {
      const text = entry.description ? displayName(pickName(entry.description, lang)) : "";
      if (!text) return null;
      return several
        ? translate(lang, "stop.alternateHere", { variant: names[index] ?? "", text })
        : translate(lang, "route.pattern", { text });
    })
    .filter((note): note is string => Boolean(note));

  /*
   * The opened row prints only what is about the *line* here — the Citybus pattern the kerb
   * identifies. A departure's own remark is printed on that departure's row now (both here and
   * on the board), so repeating the list above it would say every sentence twice.
   */
  return {
    pill: special ? specialText : alternateLabel,
    remark: special ? null : sentenceCase(remarkTag(first, lang)),
    notes: several
      ? [translate(lang, "stop.alternatesOnly"), ...alternateNotes]
      : alternateNotes,
  };
}
