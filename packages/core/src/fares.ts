import { isHolidayFareDay } from "@hkbus/domain";
import {
  boardingFare as ruleBoardingFare,
  tableKey,
  type FareDay,
  type FareEntry,
} from "@hkbus/domain";
import type { GmbFlatFares, GmbFullFares } from "./gmbFares.js";
import { gmbFlatFare, gmbFullFare } from "./gmbFares.js";
import type { GmbStopFares } from "./gmbStopFares.js";
import { gmbStopFare } from "./gmbStopFares.js";
import type { Operator, RouteEntry, ServiceRef } from "./types.js";

/**
 * What boarding costs, stop by stop.
 *
 * A franchised bus fare is not one number: it is a table. KMB's own stop list for 1A falls
 * from $8.2 at Sau Mau Ping to $5.8 two stops before Star Ferry, and Citybus publishes the
 * same shape for its cross-harbour numbers. A rider standing at a mid-route pole pays the
 * section fare, so "Fare $8.2" on a line they are boarding at stop 30 is simply wrong.
 *
 * The table is stored per (operator, code, direction) rather than per catalogue row, because
 * KMB's service types of one route almost always run the same stops at the same fares and
 * duplicating the table for each of them quadruples the payload for no information. Only the
 * stops that cost *less* than the full fare are listed: 43% of the 30,903 KMB stop entries
 * measured in November 2026 were sectional, and the rest would be one repeated number.
 */
export type FareTable = FareEntry;

/** Fare tables for the whole network, keyed by {@link fareTableKey}. */
export type FareBook = Record<string, FareTable>;

export function fareTableKey(
  operator: Operator,
  code: string,
  direction: "O" | "I",
  routeId?: number,
): string {
  const key = tableKey(operator, code, direction);
  return operator === "NLB" && routeId !== undefined ? `${key}:${routeId}` : key;
}

/**
 * The fare for boarding `code` in `direction` at `stopId`.
 *
 * `null` when the operator publishes no table for the route, or publishes one that does not
 * mention this stop — a special variant running a different loop, for instance. A missing
 * answer is left missing: showing the full fare there would overcharge on paper.
 *
 * The precedence — an explicit "no boarding" kerb beats everything, then a section fare, then
 * the full fare — is `boardingFare` in `@hkbus/domain`, where the screen's four states are
 * defined. This is the adapter: the app's book is keyed by table, the rule takes that key.
 */
export function boardingFare(
  book: FareBook | undefined,
  operator: Operator,
  code: string,
  direction: "O" | "I",
  stopId: string,
  dayOrRouteId?: FareDay | number,
  now: Date = new Date(),
): number | null {
  const routeId = typeof dayOrRouteId === "number" ? dayOrRouteId : undefined;
  const day =
    typeof dayOrRouteId === "object" ? dayOrRouteId : { holiday: isHolidayFareDay(now.getTime()) };
  return ruleBoardingFare(book, fareTableKey(operator, code, direction, routeId), stopId, day).fare;
}

/** Why a stop has no fare, when it has none. */
export type BoardingFareStatus =
  /** The operator publishes a fare for boarding here — `boardingFare` returns it. */
  | "priced"
  /** The operator lists the stop but sells no ticket there: a drop-off-only tail stop, or a
   *  bus-bus interchange kerb you can only change at. Nothing is owed and nothing is quoted. */
  | "no-boarding"
  /** The operator publishes no table for this number and direction at all — a special variant
   *  running a different loop, or a route whose price list could not be had. */
  | "unpublished";

/**
 * The same lookup as {@link boardingFare}, saying *why* it is blank.
 *
 * A blank cell means two different things and a rider deserves to know which: "you cannot
 * board here" and "we have no prices for this journey" are not the same sentence.
 */
export function boardingFareStatus(
  book: FareBook | undefined,
  operator: Operator,
  code: string,
  direction: "O" | "I",
  stopId: string,
  dayOrRouteId?: FareDay | number,
  now: Date = new Date(),
): BoardingFareStatus {
  const routeId = typeof dayOrRouteId === "number" ? dayOrRouteId : undefined;
  const day =
    typeof dayOrRouteId === "object" ? dayOrRouteId : { holiday: isHolidayFareDay(now.getTime()) };
  const { status } = ruleBoardingFare(
    book,
    fareTableKey(operator, code, direction, routeId),
    stopId,
    day,
  );
  if (status === "no-boarding") return "no-boarding";
  if (status === "unpriced") return "unpublished";
  return "priced";
}

/**
 * The sections a table describes, as `[fare, how many stops]` runs.
 *
 * Used to explain a table in one line ("$8.2 → $7.9 → $6.7 → $5.8") without walking the
 * rider through every stop.
 */
export function fareRuns(table: FareTable | undefined): Array<[number, number]> {
  if (!table) return [];
  const counts = new Map<number, number>();
  counts.set(table.full, 1);
  for (const fare of Object.values(table.cheap ?? {})) {
    counts.set(fare, (counts.get(fare) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[0] - a[0]);
}

/**
 * The same lookup, straight off a service reference.
 *
 * Minibuses use the native XML OD matrix's final-destination projection (or flat-route
 * fallback) because their fares are keyed by native routeId/routeSeq and stop IDs.
 */
export function serviceBoardingFare(
  book: FareBook | undefined,
  service: ServiceRef,
  stopId: string,
  gmbFares?: GmbFlatFares,
  day?: FareDay,
  gmbStopFares?: GmbStopFares,
): number | null {
  // Prefer the exact native stop projection. A null result is an explicit no-fare entry on a
  // known stop, while undefined means there is no projection for that route identity.
  if (service.kind === "gmb") {
    const mapped = gmbStopFare(gmbStopFares, service.routeId, service.routeSeq, stopId);
    return mapped !== undefined ? mapped : gmbFlatFare(gmbFares, service.routeId, service.routeSeq);
  }
  const key = fareTableKey(
    service.operator,
    service.route,
    service.direction,
    service.kind === "nlb" ? service.routeId : undefined,
  );
  return ruleBoardingFare(book, key, stopId, day ?? { holiday: isHolidayFareDay(Date.now()) }).fare;
}

/** What a saved line costs, and which question the number answers. */
export interface LineFare {
  /** HKD, adult. */
  amount: number;
  /**
   * `boarding` — the fare at this kerb, straight off a franchised fare table or the native
   *              GMB final-destination projection (including a genuinely flat fare).
   * `route`    — the published price for the whole route when no verified stop-level fare is
   *              available, or when the operator publishes no table at all.
   */
  basis: "boarding" | "route";
}

/**
 * What boarding this line at this stop costs — for a saved line, where only the service and the
 * kerb are known.
 *
 * Two operators answer two different questions, and the saved-lines board has to carry both
 * without pretending they are the same number:
 *
 *   KMB, LWB, Citybus   a fare *table*. The same bus costs less halfway along, so what the row
 *                       shows is the section fare at that kerb (`boardingFare`). When the
 *                       operator publishes no table for the number, or a table that does not
 *                       mention the stop, the answer is nothing — quoting the end-to-end fare
 *                       there would overcharge on paper, which is why this does not fall back
 *                       to `RouteEntry.fare` for a bus.
 *   green minibus       use the exact XML fare from this stop to the route sequence's final
 *                       stop when available; otherwise show the published route-level fare.
 *                       Native ON_SEQ/OFF_SEQ cells are staged in private KV for a future,
 *                       separately reviewed destination-aware consumer.
 *
 * The catalogue is passed in rather than read here: it is only needed for the minibus case, and
 * the board already holds it.
 */
export function serviceFareAtStop(
  book: FareBook | undefined,
  routes: readonly RouteEntry[],
  service: ServiceRef,
  stopId: string,
  gmbFares?: GmbFlatFares,
  gmbFull?: GmbFullFares,
  day?: FareDay,
  gmbStopFares?: GmbStopFares,
): LineFare | null {
  const boarding = serviceBoardingFare(book, service, stopId, gmbFares, day, gmbStopFares);
  if (boarding !== null) return { amount: boarding, basis: "boarding" };
  if (service.kind !== "gmb") return null;
  // A mapped null means the operator matrix does not price this boarding point; do not
  // substitute the whole-route fare and turn an explicit gap into an overquote.
  if (gmbStopFare(gmbStopFares, service.routeId, service.routeSeq, stopId) === null) return null;
  // A minibus number can belong to more than one operator's route, so the numeric ids decide
  // which row this is — the code alone ("69") is shared across regions.
  const entry = routes.find(
    (row) =>
      row.operator === service.operator &&
      row.routeId === service.routeId &&
      row.routeSeq === service.routeSeq &&
      (service.routeCode === null || row.code.toUpperCase() === service.routeCode.toUpperCase()),
  );
  if (entry && typeof entry.fare === "number" && entry.fare > 0) {
    return { amount: entry.fare, basis: "route" };
  }
  const published = gmbFullFare(gmbFull, service.routeId, service.routeSeq);
  return published === null ? null : { amount: published, basis: "route" };
}

/** The cheapest boarding fare a table offers, when some stops cost less than the full one. */
export function lowestFare(table: FareTable | undefined, day?: FareDay): number | null {
  if (!table) return null;
  // A holiday table is a different column, so "from $X" has to be read off the same one the
  // row prices use: "11" starts at $11.9 on a weekday and $20.6 on a Sunday.
  if (day?.holiday && table.holiday) {
    const top = Math.max(...Object.values(table.holiday).filter((fare) => fare > 0), 0);
    const holiday = Object.values(table.holiday).filter((fare) => fare > 0 && fare < top);
    if (holiday.length > 0) return Math.min(...holiday);
  }
  const fares = Object.values(table.cheap ?? {});
  if (fares.length === 0) return null;
  const lowest = Math.min(...fares);
  return lowest < table.full ? lowest : null;
}

/** The single fare table in force on the Hong Kong date, including route summaries. */
export function fareTableForDate(
  table: FareTable | undefined,
  now: Date = new Date(),
): FareTable | undefined {
  if (!table) return undefined;
  if (table.holiday && isHolidayFareDay(now.getTime())) {
    const prices = Object.values(table.holiday).filter((fare) => fare > 0);
    return prices.length
      ? { ...table, full: Math.max(...prices), cheap: table.holiday }
      : undefined;
  }
  return table.priced?.length === 0 ? undefined : table;
}
