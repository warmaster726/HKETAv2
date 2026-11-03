import type { Operator, ServiceRef } from "./types.js";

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
export interface FareTable {
  /** The fare at the first stop — the end-to-end price. */
  full: number;
  /** Stops where boarding costs less than `full`, keyed by operator stop id. */
  cheap?: Record<string, number>;
  /**
   * Stops the operator lists on the route but does not price, because nobody boards there.
   *
   * Citybus prints every stop of a run, and a drop-off-only stop — the tail of a route, a
   * kerb that exists for alighting — carries no fare. Such a stop is not "the full fare":
   * there is no fare at all, and the row says nothing rather than quoting a number the rider
   * cannot pay.
   */
  noboard?: readonly string[];
}

/** Fare tables for the whole network, keyed by {@link fareTableKey}. */
export type FareBook = Record<string, FareTable>;

export function fareTableKey(operator: Operator, code: string, direction: "O" | "I"): string {
  return `${operator}:${code}:${direction}`;
}

/**
 * The fare for boarding `code` in `direction` at `stopId`.
 *
 * `null` when the operator publishes no table for the route, or publishes one that does not
 * mention this stop — a special variant running a different loop, for instance. A missing
 * answer is left missing: showing the full fare there would overcharge on paper.
 */
export function boardingFare(
  book: FareBook | undefined,
  operator: Operator,
  code: string,
  direction: "O" | "I",
  stopId: string,
): number | null {
  const table = book?.[fareTableKey(operator, code, direction)];
  if (!table) return null;
  const cheap = table.cheap?.[stopId];
  if (typeof cheap === "number") return cheap;
  // Priced anywhere in the table wins over "not priced at all": a stop another pattern of
  // the same number does sell tickets at is a boarding point.
  if (table.noboard?.includes(stopId)) return null;
  return table.full;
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
 * Minibuses are excluded on purpose: TD's file prices a whole route with one `fullFare` and
 * publishes no sections, so there is nothing per stop to show and the line view already
 * shows the fare it has.
 */
export function serviceBoardingFare(
  book: FareBook | undefined,
  service: ServiceRef,
  stopId: string,
): number | null {
  if (service.kind === "gmb") return null;
  return boardingFare(book, service.operator, service.route, service.direction, stopId);
}

/** The cheapest boarding fare a table offers, when some stops cost less than the full one. */
export function lowestFare(table: FareTable | undefined): number | null {
  if (!table) return null;
  const fares = Object.values(table.cheap ?? {});
  if (fares.length === 0) return null;
  const lowest = Math.min(...fares);
  return lowest < table.full ? lowest : null;
}
