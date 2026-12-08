/**
 * Special departures: deciding what is one, and what to call it.
 *
 * The word "special" arrives in the feeds in three unrelated shapes, and treating them as one
 * is what put violet badges on ordinary buses:
 *
 *   a variant        the number is published under more than one `service_type`. Sometimes a
 *                    short-working or a racecourse trip; sometimes the same bus listed twice
 *                    (KMB does both, a few seconds apart).
 *   a trip remark    "Special Departure", "Departs from Exchange Square", "Runs on Mondays to
 *                    Fridays only" — the operator describing a journey that differs.
 *   a stop remark    "The final bus has departed from this stop". Not a special bus at all:
 *                    the feed saying nothing more is coming. Printed as a special, it marks the
 *                    *ordinary* service violet, which is worse than printing nothing.
 *
 * So the remark is classified first, and only two of the four classes are special.
 */

import { type ServiceLike } from "./identity.js";

export type RemarkKind =
  /** Names the company running the bus. Shown as an operator mark, never as text. */
  | "operator"
  /** A timeframe note about the journey: "Mondays to Fridays only". Still a special departure. */
  | "schedule"
  /** The journey itself differs: short-working, different origin, racecourse. */
  | "service"
  /** Nothing is coming. Never a special departure. */
  | "status"
  /** Says nothing a rider can act on. */
  | null;

/** The tensed forms come first: "the final bus has departed" contains "final bus". */
const STATUS = /has departed|has left|no prediction|not available|temporar|suspend|cancelled/i;
const SCHEDULE =
  /\bonly operates\b|\boperates on\b|\bmondays?\b|\btuesdays?\b|\bwednesdays?\b|\bthursdays?\b|\bfridays?\b|\bsaturdays?\b|\bsundays?\b|public holidays?|except holidays?/i;
/**
 * The words that mean the journey itself differs.
 *
 * The first six are the shapes the KMB and Citybus feeds use. The rest are the minibus
 * catalogue's own vocabulary, which names a run rather than remarking on one: "Short working",
 * "Express service", "Morning departure (Tai Po Market – Yuen Leng)", "Special departure (not
 * via Kik Yeung Road)". Those are exceptions a rider needs to see marked, and without them a
 * minibus was the one operator whose specials went unmarked — the inconsistency this list is
 * for.
 *
 * What is deliberately *not* here: "Supplementary service", "Overnight service", "Night
 * service", "Holiday Schedule", "Busy Hour". Each names when the ordinary route runs, not a
 * journey that differs from it, so each stays unclassified — printed in the operator's words,
 * in grey.
 */
const SERVICE =
  /special departure|additional departure|extra departure|special trip|short[-\s]?working|departs? from|final bus|last bus|racecourse|school service|\bspecial\b|express|departures?|not via|detour/i;
const MODE = /^\s*scheduled bus\s*$/i;
const OPERATOR = /\b(kmb|ctb|citybus|nwfb|lwb|gmb|minibus|cycle|jointly|operated by)\b/i;

export function remarkKindOf(text: string | null | undefined): RemarkKind {
  const en = (text ?? "").trim();
  if (!en) return null;
  if (OPERATOR.test(en) && !SERVICE.test(en) && !SCHEDULE.test(en)) return "operator";
  if (STATUS.test(en) || MODE.test(en)) return "status";
  if (SERVICE.test(en)) return "service";
  if (SCHEDULE.test(en)) return "schedule";
  return null;
}

export interface SpecialLike {
  service: ServiceLike;
  remark?: { en?: string | null; tc?: string | null } | null;
  alternatives?: readonly SpecialLike[];
}

/**
 * Is this departure a special one?
 *
 * Non-baseline native patterns and explicit journey remarks earn violet. Every retained
 * observation must support the attribute; a display representative is not vehicle identity.
 */
export function isSpecialDeparture(departure: SpecialLike): boolean {
  // Only a remark about the *journey* marks a bus. A schedule note ("runs on Mondays to
  // Fridays") on its own describes the route, not a departure that differs from its own
  // timetable — a weekday-only route is not a special one on a weekday, and printing the note
  // in violet on every bus of it says nothing a rider can act on. Where the operator does
  // publish a schedule note *about a special journey* the remark is classed `service` first
  // (that test runs before this one), so that sentence still comes through with its words.
  const observations = departure.alternatives?.length ? departure.alternatives : [departure];
  return observations.every(
    (observation) =>
      (observation.service.kind === "kmb" && (observation.service.serviceType ?? 1) !== 1) ||
      remarkKindOf(observation.remark?.en) === "service",
  );
}

/**
 * The words for a special departure, in the language on screen, or null when there are none.
 *
 * The caller has already decided the bus *is* special — this only asks whether the operator
 * wrote something worth printing beside it. Anything that describes the journey counts: a
 * special-service sentence, a note about the days, or an operator sentence we could not classify
 * ("Route 104 via Waterloo Road"). Two kinds never do: the company's own name, which is drawn as
 * an operator mark, and a status line, which is the absence of a bus rather than a property of
 * one. Because the caller gates on the verdict, a route-attribute note on an ordinary bus is
 * never mentioned at all.
 */
export function specialWords(departure: SpecialLike, lang: "en" | "tc" = "en"): string | null {
  const kind = remarkKindOf(departure.remark?.en);
  if (kind === "operator" || kind === "status") return null;
  const chosen =
    lang === "tc" ? departure.remark?.tc || departure.remark?.en : departure.remark?.en;
  return (chosen ?? "").trim() || null;
}

/** Two departures are the same bus when they land within a minute and drift alike. */
export const SAME_BUS_WINDOW_MS = 60_000;
const SAME_BUS_SPREAD_MS = 15_000;

/**
 * The same bus, published twice, is not two buses.
 *
 * KMB re-publishes a vehicle under a second service type with a slightly different prediction —
 * measured live, one bus on 2F answered 21:35:00 on type 1 and 21:35:08 on type 2. Dropping such
 * a copy is the difference between one row and two identical ones, and the survivor is the
 * ordinary service rather than the exception.
 *
 * The test is the *shape of the whole list*, not one pair: a re-publication keeps a constant
 * offset, while two genuinely different buses drift. On a live snapshot of 433 routes that
 * distinction held for every one of the 126 that were copies.
 */
export function sameDepartures(
  variant: readonly number[],
  ordinary: readonly number[],
  windowMs = SAME_BUS_WINDOW_MS,
  spreadMs = SAME_BUS_SPREAD_MS,
): boolean {
  if (variant.length === 0 || variant.length !== ordinary.length) return false;
  const a = [...variant].sort((x, y) => x - y);
  const b = [...ordinary].sort((x, y) => x - y);
  const offsets = a.map((at, i) => at - (b[i] as number));
  if (offsets.some((offset) => Math.abs(offset) > windowMs)) return false;
  // One observation always has zero spread, so a lone near-match cannot distinguish a copied
  // prediction from two different buses scheduled close together. Exact time is sufficient;
  // an offset needs a multi-arrival sequence to show that the two feeds drift together.
  if (offsets.length === 1 && offsets[0] !== 0) return false;
  return Math.max(...offsets) - Math.min(...offsets) <= spreadMs;
}

/**
 * Which departures are special after copies are dropped.
 *
 * A departure survives as special when it is special and no copy of it is also listed; when the
 * only listed version is the ordinary one, the bus is ordinary and the badge goes.
 */
export function specialDepartures<T extends SpecialLike & { etaIso: string | null }>(
  departures: readonly T[],
): T[] {
  // Reconciliation belongs to the scoped builder. Timestamp proximity alone must not
  // erase an explicit operator remark or identify a different native call as the same bus.
  return departures.filter(isSpecialDeparture);
}
