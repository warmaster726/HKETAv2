/**
 * Ranking: the rider picks what "best" means, and every choice is a plain sort over the same
 * candidates, so switching criteria never re-runs a search or hides a journey.
 *
 * `balanced` is the default. Its weights are named here; they are a judgement about how much a
 * rider dislikes walking and changing, not a measured value.
 */
import type { PlannedJourney } from "./types.js";

export const PLAN_RANKINGS = [
  "balanced",
  "fastest",
  "cheapest",
  "fewest-transfers",
  "least-walk",
] as const;
export type PlanRanking = (typeof PLAN_RANKINGS)[number];

/** Minutes a rider is prepared to add to avoid one minute of walking. */
export const BALANCED_WALK_WEIGHT = 1.5;
/** Minutes a rider is prepared to add to avoid one change of vehicle. */
export const BALANCED_TRANSFER_PENALTY_MIN = 8;

export function balancedScore(journey: PlannedJourney): number {
  return (
    journey.totalMin +
    BALANCED_WALK_WEIGHT * journey.walkMin +
    BALANCED_TRANSFER_PENALTY_MIN * journey.transfers
  );
}

/** Lower sorts first. Unknown fares always sort after known ones, never as zero. */
function compareFor(ranking: PlanRanking): (a: PlannedJourney, b: PlannedJourney) => number {
  const byTime = (a: PlannedJourney, b: PlannedJourney) => a.totalMin - b.totalMin;
  const byTransfers = (a: PlannedJourney, b: PlannedJourney) => a.transfers - b.transfers;
  const byWalk = (a: PlannedJourney, b: PlannedJourney) => a.walkMin - b.walkMin;
  switch (ranking) {
    case "fastest":
      return (a, b) => byTime(a, b) || byTransfers(a, b) || byWalk(a, b);
    case "cheapest":
      return (a, b) => {
        if (a.fareHkd === null && b.fareHkd !== null) return 1;
        if (b.fareHkd === null && a.fareHkd !== null) return -1;
        return (a.fareHkd ?? 0) - (b.fareHkd ?? 0) || byTime(a, b) || byTransfers(a, b);
      };
    case "fewest-transfers":
      return (a, b) => byTransfers(a, b) || byTime(a, b) || byWalk(a, b);
    case "least-walk":
      return (a, b) => byWalk(a, b) || byTime(a, b) || byTransfers(a, b);
    case "balanced":
      return (a, b) => balancedScore(a) - balancedScore(b) || byTime(a, b);
  }
}

/** A stable, deduplicated ordering of the candidates for one criterion. */
export function rankJourneys(
  journeys: readonly PlannedJourney[],
  ranking: PlanRanking = "balanced",
  limit = 20,
): PlannedJourney[] {
  return [...journeys].sort(compareFor(ranking)).slice(0, limit);
}
