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
  /\bonly operates\b|\boperates on\b|\bmonday\b|\btuesday\b|\bwednesday\b|\bthursday\b|\bfriday\b|\bsaturday\b|\bsunday\b|public holiday|except holiday/i;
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
  service: { kind: string; serviceType?: number };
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
  if (departure.service.kind === "kmb" && (departure.service.serviceType ?? 1) !== 1) return true;
  const kind = remarkKindOf(departure.remark?.en);
  return kind === "service" || kind === "schedule";
}

/** The words for a special departure, in the language on screen, or null when there are none. */
export function specialWords(departure: SpecialLike, lang: "en" | "tc" = "en"): string | null {
  const kind = remarkKindOf(departure.remark?.en);
  if (kind !== "service" && kind !== "schedule") return null;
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
  const out: T[] = [];
  for (const dep of departures) {
    if (!isSpecialDeparture(dep)) continue;
    const at = dep.etaIso ? Date.parse(dep.etaIso) : Number.NaN;
    const copiedByOrdinary = departures.some(
      (other) =>
        other !== dep &&
        !isSpecialDeparture(other) &&
        Number.isFinite(at) &&
        other.etaIso !== null &&
        Math.abs(Date.parse(other.etaIso) - at) <= SAME_BUS_WINDOW_MS,
    );
    if (!copiedByOrdinary) out.push(dep);
  }
  return out;
}
