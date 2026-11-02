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
      // KMB/CTB: "O" = outbound (away from origin), "I" = inbound.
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
 * Is this departure a *special* one rather than the plain all-day service?
 *
 * Two things make a departure special, and both are the operator's own words:
 *
 *  - KMB publishes a `service_type` other than 1 for short-workings and special
 *    departures, and the app merges those rows with the regular service by terminus, so
 *    without this flag a short-working is indistinguishable from a normal bus;
 *  - a remark such as "only operates on Mondays to Fridays", "departs from …" or
 *    "special departure" marks a bus that runs to a different pattern.
 *
 * A timetable-derived ("scheduled") time is *not* special: the two are independent, and
 * the UI shows them as such.
 */
export function isSpecialDeparture(arrival: {
  service: ServiceRef;
  remark?: { en: string; tc: string; sc: string | null } | null;
}): boolean {
  if (arrival.service.kind === "kmb" && arrival.service.serviceType !== 1) return true;
  const remark = arrival.remark?.en ?? "";
  return /special|additional departure|departs? from|only operates|final|last bus|school|peak-only/i.test(
    remark,
  );
}


/**
 * The departures that are genuinely special, in the sense a rider cares about.
 *
 * KMB publishes some routes twice: once under `service_type` 1 and once under 2, with the
 * identical times, because the route itself is a short-working variant of a longer one. The
 * same bus therefore arrives twice in the feed, and flagging it "special" would put a badge
 * on a bus that is in fact the only bus there is.
 *
 * So a special departure counts only when no normal departure of the same route is
 * published at the same moment — which is exactly the case where the bus a rider is about
 * to catch is the special one.
 */
export function specialDepartures<T extends {
  service: ServiceRef;
  etaIso: string | null;
  remark?: { en: string; tc: string; sc: string | null } | null;
}>(arrivals: readonly T[]): T[] {
  const normalTimes = new Set(
    arrivals
      .filter((a) => a.etaIso && !isSpecialDeparture(a))
      .map((a) => `${a.service.kind === "gmb" ? a.service.routeCode : a.service.route}|${a.etaIso}`),
  );

  return arrivals.filter((a) => {
    if (!isSpecialDeparture(a)) return false;
    if (!a.etaIso) return true;
    const key = `${a.service.kind === "gmb" ? a.service.routeCode : a.service.route}|${a.etaIso}`;
    return !normalTimes.has(key);
  });
}
