import {
  specialDepartures,
  variantLabel,
  type Arrival,
  type StopAlternate,
} from "@hkbus/core";
import type { LineGroup } from "./data/lines.js";
import { displayName, remarkTag, sentenceCase } from "./ui.js";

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
): LineHighlights {
  const arrivals = line.arrivals;
  const specials = new Set(specialDepartures(arrivals));
  const special = first ? specials.has(first) : false;
  const specialText = special ? sentenceCase(remarkTag(first)) : null;
  // Every remark the operator attaches to this line here, not just the first bus's: the row has
  // space for one truncated note, the open panel has space for all of them.
  const remarks = [
    ...new Set(
      arrivals
        .map((arrival) => sentenceCase(remarkTag(arrival)))
        .filter((remark): remark is string => Boolean(remark)),
    ),
  ];
  /*
   * A Citybus pattern the kerb identifies: the pill names the pattern, and the operator's own
   * sentence for it is the message. Where the operator wrote no sentence, the panel says
   * nothing — the pill already says which alternate this is, and repeating it tells nobody
   * anything twice.
   */
  const alternateLabel = alternate ? variantLabel(alternate.entry, alternate.siblings) : null;
  const alternateNote =
    alternate?.entry.description && (alternate.entry.description.en || alternate.entry.description.tc)
      ? `This pattern: ${displayName(alternate.entry.description.en || alternate.entry.description.tc)}`
      : null;

  return {
    pill: special ? specialText : alternateLabel,
    remark: special ? null : sentenceCase(remarkTag(first)),
    notes: [
      ...(special && !specialText ? ["Special trip"] : []),
      ...remarks,
      ...(alternateNote ? [alternateNote] : []),
    ],
  };
}
