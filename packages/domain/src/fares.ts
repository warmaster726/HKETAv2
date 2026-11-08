/**
 * What a rider pays to get on *here*.
 *
 * The operators publish fares per route direction, and the number that matters is the one for
 * the kerb the rider is standing at — not the end-to-end fare. KMB's own stop list for 1A falls
 * from $8.2 to $5.8 along the route; Citybus publishes a table per pattern with a child and a
 * senior price beside the adult one. Three states have to survive to the screen, because they
 * are three different things to a rider:
 *
 *   a price        board here, pay this
 *   no boarding    the operator sells no ticket at this kerb — a dash, not a blank
 *   unpriced       nobody has told us; say nothing rather than guess
 *
 * The book is keyed by pattern (`operator:number:bound[:variant]`), because two patterns of one
 * number can price the same kerb differently: 970X's Tin Wan peak departure charges the section
 * fare at a kerb where the full-length trip charges the whole fare.
 */

export interface FareEntry {
  /** The end-to-end adult fare for this pattern. */
  full: number;
  /** Published Sunday/general-holiday boarding prices, when different by day. */
  holiday?: Record<string, number>;
  /** Explicit priced stops; absent means the traditional full-fare fallback applies. */
  priced?: readonly string[];
  /** Kerbs whose boarding fare is below the full fare, by stop id. */
  cheap?: Record<string, number>;
  /** Kerbs where nobody boards: the operator publishes no ticket there. */
  noboard?: readonly string[];
}

export type FareBook = Readonly<Record<string, FareEntry>>;

export type FareStatus = "full" | "section" | "no-boarding" | "unpriced";

export interface BoardingFare {
  /** Adult fare in HKD, or null when there is nothing honest to print. */
  fare: number | null;
  status: FareStatus;
}

const UNPRICED: BoardingFare = { fare: null, status: "unpriced" };

/**
 * Which table a fare question belongs to.
 *
 * One table per (company, number, direction), not per catalogue row: a number's service types
 * almost always run the same stops at the same fares, and duplicating the table for each of
 * them quadruples the payload to say the same thing. The build keys the file this way and the
 * screen asks the same question, so the two cannot drift apart.
 */
export function tableKey(operator: string, code: string, direction: string): string {
  return `${operator}:${code}:${direction}`;
}

/**
 * The fare at one kerb on one pattern.
 *
 * `noboard` is checked before `cheap` and before the full fare, because a kerb the operator
 * lists as "no boarding" is a statement about this kerb, while `full` is a statement about the
 * whole pattern. The old app printed the full fare at such kerbs, telling riders they could
 * board a bus that will not open its doors.
 */
export function boardingFare(
  book: FareBook | null | undefined,
  pattern: string,
  stopId: string,
  holiday = false,
): BoardingFare {
  const entry = book?.[pattern];
  if (!entry) return UNPRICED;
  if (entry.noboard?.includes(stopId)) return { fare: null, status: "no-boarding" };
  if (holiday && entry.holiday) {
    const fare = entry.holiday[stopId];
    return typeof fare === "number" && fare > 0 ? { fare, status: "section" } : UNPRICED;
  }
  if (entry.priced && !entry.priced.includes(stopId)) return UNPRICED;
  const section = entry.cheap?.[stopId];
  if (typeof section === "number" && Number.isFinite(section) && section > 0) {
    return { fare: section, status: section < entry.full ? "section" : "full" };
  }
  return typeof entry.full === "number" && entry.full > 0
    ? { fare: entry.full, status: "full" }
    : UNPRICED;
}

/**
 * The minibuses' fare.
 *
 * A green minibus charges one price for the whole run, published per route rather than per
 * pattern, so there is no section fare and no no-boarding list to consult.
 */
export function minibusFare(
  flat: Readonly<Record<string, number>>,
  routeId: number | undefined,
  routeSeq: number | undefined,
): BoardingFare {
  const key = `${routeId ?? ""}:${routeSeq ?? ""}`;
  const fare = flat[key];
  return typeof fare === "number" && fare > 0 ? { fare, status: "full" } : UNPRICED;
}

/** The cheapest fare anywhere on a pattern — the "from $X" a line's header can carry. */
export function cheapestFare(entry: FareEntry | undefined): number | null {
  if (!entry) return null;
  const sections = Object.values(entry.cheap ?? {}).filter((fare) => fare > 0 && fare < entry.full);
  return sections.length > 0 ? Math.min(...sections) : null;
}
