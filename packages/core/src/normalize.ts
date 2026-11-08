import { DEPARTURE_GRACE_MS } from "@hkbus/domain";
export { DEPARTURE_GRACE_MS } from "@hkbus/domain";
import type { Arrival, Heading, LocalizedNames, ServiceRef } from "./types.js";

/** Best-effort bilingual name from the operator's three variants. */
export function names(
  en: string | null | undefined,
  tc: string | null | undefined,
  sc: string | null | undefined,
): LocalizedNames {
  return { en: (en ?? "").trim(), tc: (tc ?? "").trim(), sc: sc ? sc.trim() : null };
}

export function isEmptyNames(n: LocalizedNames): boolean {
  return !n.en && !n.tc && !(n.sc ?? "");
}

/** Normalize the operator's direction letter into a UI-facing heading. */
export function headingOf(service: ServiceRef): Heading {
  switch (service.kind) {
    case "kmb":
    case "ctb":
    case "nlb":
      // KMB/CTB/NLB: "O" = outbound (away from origin), "I" = inbound. NLB's direction is
      // derived from its own routeId at build time; by the time it reaches here it is a bound.
      return service.direction === "O" ? "outbound" : "inbound";
    case "gmb":
      // GMB route_seq 1/2 is a sequence id, not guaranteed to be a direction.
      // Callers that care should resolve it from the route catalogue.
      return service.routeSeq === 1 ? "outbound" : "inbound";
  }
}

/** Stable string key, used for dedupe, caching and pin identity. */
export function serviceKey(service: ServiceRef): string {
  switch (service.kind) {
    case "kmb":
      return `${service.operator}:${service.route}:${service.direction}:${service.serviceType}`;
    case "ctb":
      return `CTB:${service.route}:${service.direction}`;
    case "nlb":
      // A number's four journeys are four routeIds; two of them can share a bound.
      return `NLB:${service.route}:${service.direction}:${service.routeId}`;
    case "gmb":
      return `GMB:${service.routeId}:${service.routeSeq}`;
  }
}

/**
 * Bucket rows under the (route, direction) identity a stop's route list uses.
 *
 * A stop knows which `(route, direction)` pairs serve it long before it knows where each
 * bus is going, and a row can be split further by destination — Citybus publishes no
 * service types, so a short-working to another terminus is only distinguishable by where
 * it ends. Matching a stop's pairs against the rows therefore has to ignore the
 * destination, which is what this does and what `serviceKey` means.
 *
 * It exists because not doing it was invisible: keying the lookup on the full row key
 * (service *and* destination) silently matched nothing, and every Citybus line at every
 * stop read "No prediction" while the feed was answering normally.
 */
export function byRouteDirection<T extends { service: ServiceRef }>(
  groups: readonly T[],
): Map<string, T[]> {
  const buckets = new Map<string, T[]>();
  for (const group of groups) {
    const key = serviceKey(group.service);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(group);
    else buckets.set(key, [group]);
  }
  return buckets;
}

export function stopKey(ref: { operator: string; stopId: string }): string {
  return `${ref.operator}:${ref.stopId}`;
}

export function pinKey(service: ServiceRef, stop: { operator: string; stopId: string }): string {
  return `${serviceKey(service)}@${stopKey(stop)}`;
}

/**
 * Minutes until an absolute ETA. Derived at read time, never stored, so cached
 * payloads keep counting down correctly.
 *
 * Returns null for a missing ETA and negative values for a bus that has already
 * gone (the UI decides whether to show "arriving" or drop the row).
 */
export function minutesUntil(etaIso: string | null, now: Date = new Date()): number | null {
  if (!etaIso) return null;
  const t = Date.parse(etaIso);
  if (Number.isNaN(t)) return null;
  return Math.round((t - now.getTime()) / 60_000);
}

/**
 * How long after its own time a departure may still be shown.
 *
 * Departure times are published to the minute, so the 08:31 bus is due at 08:31:30 as much as
 * at 08:31:00, and a live prediction that slips past its minute by a few seconds should read
 * "Due" rather than vanish from under the rider's finger.
 */
// The grace duration is owned by the domain row/clock rule.

/**
 * The departures that have not gone yet.
 *
 * Every list in this app counts down to a bus, and a bus that has left is not a countdown. Two
 * ways a stale time used to survive for ever: a live prediction that had passed went on printing
 * "Due", and a timetable time that had passed went on printing its clock time — at 10:30 a line
 * still read 08:31, out of a payload fetched two hours earlier, because nothing in the app ever
 * asked whether that bus had gone.
 *
 * The rule belongs here, at the bottom of the stack, so no view can forget it: retiring an old
 * payload's times is then a property of the data rather than a thing three screens each have to
 * remember. A departure with no time at all is kept — "this line stops here and there is no
 * prediction" is an answer, and it never expires.
 */
export function upcomingOnly<D extends { etaIso: string | null }>(
  departures: readonly D[],
  now: number,
  graceMs: number = DEPARTURE_GRACE_MS,
): D[] {
  const floor = now - graceMs;
  return departures.filter((departure) => {
    if (!departure.etaIso) return true;
    const at = Date.parse(departure.etaIso);
    return Number.isNaN(at) || at >= floor;
  });
}

const STATE_ORDER: Record<Arrival["state"], number> = {
  live: 0,
  scheduled: 1,
  "no-signal": 2,
  suspended: 3,
};

/** Soonest first; rows without a prediction sink to the bottom, stably. */
export function sortArrivals(list: readonly Arrival[]): Arrival[] {
  return [...list].sort((a, b) => {
    const ta = a.etaIso ? Date.parse(a.etaIso) : Number.POSITIVE_INFINITY;
    const tb = b.etaIso ? Date.parse(b.etaIso) : Number.POSITIVE_INFINITY;
    if (ta !== tb) return ta - tb;
    if (a.state !== b.state) return STATE_ORDER[a.state] - STATE_ORDER[b.state];
    return a.etaSeq - b.etaSeq;
  });
}

/**
 * What an arrival's time means, from the two fields every feed provides.
 *
 * `no-signal` when there is no time at all; `scheduled` when the operator says the figure is
 * a timetable rather than a prediction; `live` otherwise. Written once because all three
 * adapters had their own copy of this rule and they had already drifted — Citybus checked the
 * remark, minibus checked the timestamp.
 */
export function arrivalState(
  time: string | null | undefined,
  remarkEn: string | null | undefined,
): Arrival["state"] {
  if (!time) return "no-signal";
  if (remarkEn && /scheduled/i.test(remarkEn)) return "scheduled";
  return "live";
}
