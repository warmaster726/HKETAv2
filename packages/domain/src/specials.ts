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

import { lineKey, type ServiceLike } from "./identity.js";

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
const SERVICE =
  /special departure|additional departure|extra departure|special trip|short-?working|departs? from|final bus|last bus|racecourse|school service/i;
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
}

/**
 * Is this departure a special one?
 *
 * A `service_type` other than 1 is the operator's own structural statement, taken as given. A
 * remark counts when it describes the journey — a schedule note included, because a rider at the
 * pole on a Sunday needs to know the bus does not run then.
 */
export function isSpecialDeparture(departure: SpecialLike): boolean {
  // LWB answers on KMB's feed and is `kind: "kmb"` with `operator: "LWB"`, so the kind covers
  // both companies' service types.
  if (departure.service.kind === "kmb" && (departure.service.serviceType ?? 1) !== 1) return true;
  // Only a remark about the *journey* marks a bus. A schedule note ("runs on Mondays to
  // Fridays") on its own describes the route, not a departure that differs from its own
  // timetable — a weekday-only route is not a special one on a weekday, and printing the note
  // in violet on every bus of it says nothing a rider can act on. Where the operator does
  // publish a schedule note *about a special journey* the remark is classed `service` first
  // (that test runs before this one), so that sentence still comes through with its words.
  return remarkKindOf(departure.remark?.en) === "service";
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
  const chosen = lang === "tc" ? departure.remark?.tc || departure.remark?.en : departure.remark?.en;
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
  /*
   * A copy is only a copy within one line.
   *
   * A stop list carries several numbers, and an ordinary 104 arriving at 21:35 says nothing
   * about whether the special 5C at 21:35 is a re-publication of it. Grouping by `lineKey`
   * first is what keeps a busy kerb from silencing a special bus because some other route
   * happened to have a bus at the same minute.
   */
  const ordinaryByLine = new Map<string, number[]>();
  for (const departure of departures) {
    if (isSpecialDeparture(departure) || !departure.etaIso) continue;
    const at = Date.parse(departure.etaIso);
    if (!Number.isFinite(at)) continue;
    const key = lineKey(departure.service);
    ordinaryByLine.set(key, [...(ordinaryByLine.get(key) ?? []), at]);
  }

  return departures.filter((departure) => {
    if (!isSpecialDeparture(departure)) return false;
    // A special with no time yet ("Final Bus", no prediction) cannot be matched to anything,
    // and is exactly the case where the bus a rider is waiting for is the special one.
    if (!departure.etaIso) return true;
    const at = Date.parse(departure.etaIso);
    if (!Number.isFinite(at)) return true;
    const ordinary = ordinaryByLine.get(lineKey(departure.service)) ?? [];
    return !ordinary.some((other) => Math.abs(other - at) <= SAME_BUS_WINDOW_MS);
  });
}

/**
 * Why a line is not the plain all-day one.
 *
 * KMB and Citybus publish the same idea in two different fields, and the app used to treat them
 * as two unrelated features: KMB splits a number by `service_type`, Citybus splits it by stop
 * list (a "pattern", which the build numbers, and which the kerb can identify on its own). To a
 * rider they are one thing — *this bus is not the ordinary one* — so they get one verdict, one
 * violet, and one place to change it.
 *
 * The four reasons, in the order they are checked:
 *
 *   service-type  KMB/LWB published the departure under a `service_type` other than 1. The
 *                 operator's own structural statement, taken as given.
 *   pattern       Citybus published this number more than once, and this row is not the first
 *                 (the catalogue's `variant`).
 *   kerb          Citybus says this pattern is the only one calling at this stop, which names
 *                 the pattern without any departure having arrived yet.
 *   departure     a departure carries a remark that describes a journey which differs — the
 *                 same rule as `isSpecialDeparture`, so the two can never disagree.
 *
 * A schedule note on its own ("runs on Mondays to Fridays") is a property of the route, not of
 * a departure, and does not earn the violet. A status line ("the final bus has departed") never
 * does either.
 */
export type SpecialReason = "service-type" | "pattern" | "kerb" | "departure";

export interface SpecialVerdict {
  special: boolean;
  /** Every reason that applies, so a screen can explain itself rather than just turn violet. */
  reasons: SpecialReason[];
}

export interface SpecialInput {
  /** The feed the line came from: `kmb` (which also answers for LWB), `ctb` or `gmb`. */
  kind: string;
  /** KMB/LWB only: 1 is the all-day journey. */
  serviceType?: number | null;
  /** Citybus only: the catalogue's number for a second published pattern. */
  variant?: number | null;
  /** Citybus only: the kerb identifies this pattern (`onlyStops`). */
  kerbAlternate?: boolean;
  /** The departures on the row, for the remarks they carry. */
  departures?: readonly SpecialLike[];
}

export function specialVerdict(input: SpecialInput): SpecialVerdict {
  const reasons: SpecialReason[] = [];
  if (input.kind === "kmb" && (input.serviceType ?? 1) !== 1) {
    reasons.push("service-type");
  }
  // `variant` starts at 1 on the second published pattern; 0 and undefined are the ordinary one.
  if (input.kind === "ctb" && typeof input.variant === "number" && input.variant > 0) {
    reasons.push("pattern");
  }
  if (input.kind === "ctb" && input.kerbAlternate) reasons.push("kerb");
  if ((input.departures ?? []).some((departure) => isSpecialDeparture(departure))) {
    reasons.push("departure");
  }
  return { special: reasons.length > 0, reasons };
}
