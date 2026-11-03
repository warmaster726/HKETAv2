import type { RouteEntry } from "./types.js";

/**
 * Which published pattern a bus is on, decided by a stop it was seen at.
 *
 * KMB says which journey a departure is with `service_type`. Citybus says nothing: one number
 * is one route in its ETA feed, and the only record of a second journey is a second stop
 * table on the operator's page. Two of those tables often share *both* termini — 6 runs
 * Central to Stanley either way — and differ only in the middle, so the destination cannot
 * tell them apart and neither can the pill in the switcher.
 *
 * The stops can. A bus answering for a stop that only one published pattern calls at is on
 * that pattern; that is an observation, not an inference, and it is the only thing in the
 * feed that distinguishes same-terminus patterns at all. "Only one pattern" means among every
 * pattern the operator publishes for the number and direction, which is why the build compares
 * the tables against each other rather than against the ordinary service alone. Where two patterns both call at the
 * stop, nothing is claimed — `null` — because the truth is that the data cannot say.
 */
export function patternAtStop(
  entries: readonly RouteEntry[],
  stopId: string,
): RouteEntry | null {
  // Only the kerbs that *distinguish* a pattern count. A stop the ordinary service also calls
  // at says nothing about which journey a bus is on, and answering with the variant anyway
  // would put every bus on the alternate.
  const distinct = entries.filter((entry) => entry.onlyStops?.includes(stopId));
  return distinct.length === 1 ? (distinct[0] as RouteEntry) : null;
}

/** The stops one pattern calls at and another does not, and how many they share. */
export function diffPatternStops(
  a: readonly string[],
  b: readonly string[],
): { onlyInA: string[]; onlyInB: string[]; shared: number } {
  const left = new Set(a);
  const right = new Set(b);
  return {
    onlyInA: a.filter((id) => !right.has(id)),
    onlyInB: b.filter((id) => !left.has(id)),
    shared: a.filter((id) => right.has(id)).length,
  };
}
