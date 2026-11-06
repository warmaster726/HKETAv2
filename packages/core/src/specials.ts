/**
 * Which departures are actually special — the app's door into one rule.
 *
 * Three separate things get called "special" in the feeds, and only one of them should put a
 * badge on a bus: a variant (a second `service_type`, or a Citybus pattern), a remark about the
 * trip ("only operates on Mondays to Fridays", "departs from Exchange Square"), and a remark
 * about the stop ("the final bus has departed") — which is not a special bus at all.
 *
 * The classification, the verdict on one departure, and the "same bus published twice" test
 * live in `@hkbus/domain/specials`. This module is only the adapter: it takes the app's
 * `LocalizedNames` remarks and the catalogue's rows and hands them over. One implementation is
 * the point — the stop screen, the saved board and the line view all come through here, so a
 * rule fixed once cannot still be wrong somewhere else.
 */
import {
  isSpecialDeparture as ruleIsSpecialDeparture,
  remarkKindOf,
  sameDepartures as ruleSameDepartures,
  specialDepartures as ruleSpecialDepartures,
  specialWords as ruleSpecialWords,
  specialVerdict,
  SAME_BUS_WINDOW_MS,
} from "@hkbus/domain";
import type { LocalizedNames } from "./types.js";

export { SAME_BUS_WINDOW_MS };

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

/** The parts of a departure the classification needs. */
export type Remarked = {
  service: {
    kind: string;
    operator?: string;
    serviceType?: number;
    route?: string;
    routeCode?: string | null;
    direction?: string;
    routeId?: number;
    routeSeq?: number;
  };
  remark?: LocalizedNames | null;
};

export function remarkKind(remark: LocalizedNames | null | undefined): RemarkKind {
  return remarkKindOf(remark?.en) as RemarkKind;
}

/** Is this departure a *special* one rather than the plain all-day service? */
export function isSpecialDeparture(arrival: Remarked): boolean {
  return ruleIsSpecialDeparture(arrival as never);
}

/**
 * The operator's words for a special departure, or null when it wrote none.
 *
 * A schedule note is included here but *only* for a bus that is special in its own right: a
 * weekday-only route is an attribute of the route and is never mentioned, while a weekday-only
 * special journey is exactly what the note is for. `isSpecialDeparture` decides the first part.
 */
export function specialWords(arrival: Remarked, lang: "en" | "tc" = "en"): string | null {
  return ruleSpecialWords(arrival as never, lang);
}

/** Are these two lists of departure times the same buses? */
export function sameDepartures(
  variant: readonly number[],
  ordinary: readonly number[],
  windowMs?: number,
  spreadMs?: number,
): boolean {
  return ruleSameDepartures(variant, ordinary, windowMs, spreadMs);
}

/** The special departures in a list, with re-publications of an ordinary bus folded away. */
export function specialDepartures<T extends Remarked & { etaIso: string | null }>(
  arrivals: readonly T[],
): T[] {
  return ruleSpecialDepartures(arrivals as never) as unknown as T[];
}

/**
 * Is this catalogue row a special pattern?
 *
 * The same verdict the stop screen and the saved board use, asked of a route row rather than of
 * a departure: KMB's `service_type`, Citybus's numbered pattern, and — when a kerb is given —
 * a pattern only that kerb calls at. `kerbAlternate` is what lets a saved line say "this is the
 * alternate" before any bus has been predicted for it.
 */
export function patternIsSpecial(
  row: { operator: string; variant?: number | null; serviceType?: number | null },
  options: { kerbAlternate?: boolean } = {},
): boolean {
  return specialVerdict({
    kind: row.operator === "CTB" ? "ctb" : row.operator === "GMB" ? "gmb" : "kmb",
    serviceType: row.serviceType,
    variant: row.variant,
    kerbAlternate: options.kerbAlternate,
  }).special;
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
