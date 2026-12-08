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
  /** Explicit priced stops; absent retains the traditional full-fare fallback. */
  priced?: readonly string[];
  /** Kerbs whose boarding fare is below the full fare, by stop id. */
  cheap?: Record<string, number>;
  /**
   * The boarding fare on a Sunday or public holiday, by stop id.
   *
   * Only New Lantao Bus publishes one, and on its routes it is dearer than the weekday price
   * ("11" costs $12.7 to Tai O on a weekday and $21.4 on a holiday). A kerb with no entry here
   * charges the ordinary fare on a holiday too, which is why the weekday table is the fallback
   * rather than a blank.
   */
  holiday?: Record<string, number>;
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
  day?: FareDay | boolean,
): BoardingFare {
  const entry = book?.[pattern];
  if (!entry) return UNPRICED;
  if (entry.noboard?.includes(stopId)) return { fare: null, status: "no-boarding" };

  /*
   * One price, chosen by the date — not both prices printed beside each other.
   *
   * A holiday price is a different number for the same kerb, so a screen that showed "$12.7 /
   * $21.4" would be asking the rider to work out which one they are about to pay. The day
   * decides (`isHolidayFareDay`), and the table's own holiday column answers; where the
   * operator published no holiday price for this kerb, the ordinary one is what it charges.
   */
  const holiday = typeof day === "boolean" ? day : day?.holiday;
  const holidayFare = holiday ? entry.holiday?.[stopId] : undefined;
  if (typeof holidayFare === "number" && Number.isFinite(holidayFare) && holidayFare > 0) {
    const top = holidayFull(entry);
    return { fare: holidayFare, status: top !== null && holidayFare < top ? "section" : "full" };
  }

  // An explicit journey table knows which stops have prices: never fill a gap with the full
  // fare or the other day's column. Legacy tables without a priced-stop list keep their API.
  if (holiday && entry.holiday && entry.priced) return UNPRICED;
  if (entry.priced && !entry.priced.includes(stopId)) return UNPRICED;
  const section = entry.cheap?.[stopId];
  if (typeof section === "number" && Number.isFinite(section) && section > 0) {
    return { fare: section, status: section < entry.full ? "section" : "full" };
  }
  return typeof entry.full === "number" && entry.full > 0
    ? { fare: entry.full, status: "full" }
    : UNPRICED;
}

/** Which day's prices a question is about. Absent means the ordinary weekday table. */
export interface FareDay {
  /** Sunday or a public holiday — the days New Lantao Bus charges `holiday`. */
  holiday: boolean;
}

/** The dearest holiday fare in a table: what "full fare" means on a holiday. */
export function holidayFull(entry: FareEntry | undefined): number | null {
  const values = Object.values(entry?.holiday ?? {}).filter((fare) => fare > 0);
  return values.length > 0 ? Math.max(...values) : null;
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
export function cheapestFare(entry: FareEntry | undefined, day?: FareDay): number | null {
  if (!entry) return null;
  if (day?.holiday && entry.holiday) {
    const top = holidayFull(entry);
    const holiday = Object.values(entry.holiday).filter(
      (fare) => fare > 0 && top !== null && fare < top,
    );
    if (holiday.length > 0) return Math.min(...holiday);
  }
  const sections = Object.values(entry.cheap ?? {}).filter((fare) => fare > 0 && fare < entry.full);
  return sections.length > 0 ? Math.min(...sections) : null;
}
