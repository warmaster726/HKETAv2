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
