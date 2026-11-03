/**
 * Which departures are actually special, and which variants are actually running.
 *
 * Three separate things get called "special" in the feeds, and only one of them should put
 * a badge on a bus:
 *
 *   a variant       the operator publishes the number under more than one `service_type`.
 *                   Sometimes that is a real short-working or racecourse run, and sometimes
 *                   it is the ordinary bus listed twice (KMB does both, and lists the copy
 *                   a few seconds apart: 2F answers 21:35:00 on type 1 and 21:35:08 on
 *                   type 2 for the same vehicle).
 *
 *   a remark about  "only operates on Mondays to Fridays", "departs from Exchange Square" —
 *   the trip        the operator's own words for a bus that runs a different pattern.
 *
 *   a remark about  "The final bus has departed from this stop". This is not a special
 *   the stop        departure at all: it is the feed telling you that nothing more is
 *                   coming. Printed as a special, it badged the *ordinary* service purple
 *                   on every row of a quiet stop, which is worse than printing nothing.
 *
 * `remarkKind` separates the last two, `isSpecialDeparture` says whether a single row is
 * special, `specialDepartures` decides which flagged rows survive a duplicate, and
 * `runningServiceTypes` answers the route-level question — is the special variant running
 * at all right now — which no single stop can answer.
 */
import { operatedByRemark } from "./joint.js";
import type { LocalizedNames } from "./types.js";

/** What an operator remark is actually about. */
export type RemarkKind =
  /** Names the company running the bus ("KMB Cycle"); shown as an operator mark, not text. */
  | "operator"
  /** A timeframe note, not a departure class: "This route only operates on Mondays to Fridays". */
  | "schedule"
  /** The trip runs a different pattern: "Special Departure", "Departs from …", "Final Bus". */
  | "service"
  /** Nothing is coming: "The final bus has departed from this stop". */
  | "status"
  /** Says nothing a rider can act on. */
  | null;

/**
 * The tensed forms first.
 *
 * "The final bus has departed" contains "final bus", so a single expression that looked for
 * either would class a status line as a service. The order of these tests is the design.
 */
const STATUS = /has departed|has left|no prediction|not available|temporar|suspend|has been cancelled|cancelled/i;
const SCHEDULE =
  /\bonly operates\b|\boperates on\b|\bmonday\b|\btuesday\b|\bwednesday\b|\bthursday\b|\bfriday\b|\bsaturday\b|\bsunday\b|public holiday|except holiday/i;
const SERVICE = /special departure|additional departure|extra departure|special trip|short-?working|departs? from|final bus|last bus|racecourse|school service/i;
const MODE = /^\s*scheduled bus\s*$/i;

export function remarkKind(remark: LocalizedNames | null | undefined): RemarkKind {
  const en = remark?.en?.trim() ?? "";
  if (!en) return null;
  if (operatedByRemark(remark)) return "operator";
  if (STATUS.test(en) || MODE.test(en)) return "status";
  if (SERVICE.test(en)) return "service";
  if (SCHEDULE.test(en)) return "schedule";
  return null;
}

type Remarked = {
  service: { kind: string; serviceType?: number };
  remark?: LocalizedNames | null;
};

/**
 * Is this departure a *special* one rather than the plain all-day service?
 *
 * A `service_type` other than 1 is the operator's structural statement that the bus is a
 * different journey, so it is taken as given. A remark only marks the departure when it
 * describes the trip — a schedule note ("only operates on Mondays to Fridays") counts,
 * because a rider standing at the pole on a Sunday needs to know that; a status line
 * ("the final bus has departed") does not, because it says nothing about this being a
 * special bus.
 */
export function isSpecialDeparture(arrival: Remarked): boolean {
  if (arrival.service.kind === "kmb" && arrival.service.serviceType !== 1) return true;
  const kind = remarkKind(arrival.remark);
  return kind === "service" || kind === "schedule";
}

/**
 * The line a departure belongs to, for "is this the same bus?" comparisons.
 *
 * Operator and direction are part of it: KMB and Citybus run some numbers together and
 * number their directions independently, so matching across either would let one company's
 * ordinary bus silence the other's special one.
 */
function lineKey(arrival: { service: { kind: string; operator?: string; route?: string; routeCode?: string | null; direction?: string; routeId?: number; routeSeq?: number } }): string {
  const s = arrival.service;
  if (s.kind === "gmb") return `GMB:${s.routeId ?? ""}:${s.routeSeq ?? ""}`;
  return `${s.operator ?? s.kind}:${s.route ?? s.routeCode ?? ""}:${s.direction ?? ""}`;
}

/**
 * The same bus, published twice, is not two buses.
 *
 * The comparison is deliberately not exact. KMB re-publishes a vehicle under a second
 * service type with a slightly different prediction — measured on a live snapshot, type 1
 * said 21:35:00 and type 2 said 21:35:08 for one bus on 2F — and it also re-publishes it
 * with a different *state* (live in one list, scheduled in the other). Either difference
 * used to leave a duplicate standing, badged as the special one, which is the exact
 * opposite of what the badge means.
 *
 * So two predictions are the same bus when they share a line and land within a minute of
 * each other, whatever the clock said to the second and whatever the state. A minute is safe
 * because the alternative is a headway: two *different* buses of one number at one stop are
 * minutes apart, while a re-publication of one bus was measured at 7–8 seconds.
 */
export const SAME_BUS_WINDOW_MS = 60_000;

/**
 * Are these two lists of departure times the same buses?
 *
 * A bus re-published under a second service type is the *same* prediction computed twice, so
 * every pair is out by about the same small amount — 2F's type 1 and type 2 differ by 7 and
 * 8 seconds across their whole list. Two different buses that merely land inside the window
 * do not behave like that: their offsets wander.
 *
 * So the lists pair up in time order, every pair has to fall inside the window, and the
 * offsets have to agree with each other to within `spreadMs`. Measured on a live snapshot of
 * 433 routes: of 6,783 variants that publish the same number of departures as the ordinary
 * service, 126 hold literally the same buses (constant offset, 2 s of wander) and the rest
 * are the next buses along the route, hundreds of seconds out. A looser rule that only asked
 * "is each one within 90 s of something" would have hidden 430 of them.
 */
export function sameDepartures(
  variant: readonly number[],
  ordinary: readonly number[],
  windowMs = SAME_BUS_WINDOW_MS,
  spreadMs = 15_000,
): boolean {
  if (variant.length === 0 || variant.length !== ordinary.length) return false;
  const sortedVariant = [...variant].sort((a, b) => a - b);
  const sortedOrdinary = [...ordinary].sort((a, b) => a - b);
  const offsets = sortedVariant.map((at, i) => at - (sortedOrdinary[i] as number));
  if (offsets.some((offset) => Math.abs(offset) > windowMs)) return false;
  return Math.max(...offsets) - Math.min(...offsets) <= spreadMs;
}

export function specialDepartures<T extends Remarked & { etaIso: string | null }>(
  arrivals: readonly T[],
): T[] {
  const ordinaryTimes = new Map<string, number[]>();
  for (const arrival of arrivals) {
    if (!arrival.etaIso || isSpecialDeparture(arrival)) continue;
    const at = Date.parse(arrival.etaIso);
    if (!Number.isFinite(at)) continue;
    const key = lineKey(arrival);
    const list = ordinaryTimes.get(key);
    if (list) list.push(at);
    else ordinaryTimes.set(key, [at]);
  }

  return arrivals.filter((arrival) => {
    if (!isSpecialDeparture(arrival)) return false;
    // A special with no time yet ("Final Bus", no prediction) cannot be matched to
    // anything, and is exactly the case where the bus a rider is waiting for is the
    // special one, so it stays.
    if (!arrival.etaIso) return true;
    const at = Date.parse(arrival.etaIso);
    if (!Number.isFinite(at)) return true;
    const ordinary = ordinaryTimes.get(lineKey(arrival)) ?? [];
    return !ordinary.some((other) => Math.abs(other - at) <= SAME_BUS_WINDOW_MS);
  });
}

/**
 * Which service types are running at all, in one direction of one route.
 *
 * A stop can only tell you what is coming to *that* kerb, and only for the next twenty
 * minutes. A route-level feed answers the bigger question — is the special variant out
 * today — which is what a rider wants before walking to a stop that only the special
 * serves. Rows with no prediction are ignored: a type published with an empty list is
 * evidence of a timetable, not of a bus.
 */
export function runningServiceTypes(
  rows: readonly { serviceType?: number; direction?: string; etaIso: string | null }[],
  direction?: "O" | "I",
): number[] {
  const running = new Set<number>();
  for (const row of rows) {
    if (!row.etaIso) continue;
    if (direction && row.direction && row.direction !== direction) continue;
    running.add(typeof row.serviceType === "number" ? row.serviceType : 1);
  }
  return [...running].sort((a, b) => a - b);
}
