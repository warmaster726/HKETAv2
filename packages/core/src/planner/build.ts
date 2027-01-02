/** Builds planner patterns from loaded bus/minibus routes. */
import { busCumulativeMinutes } from "./search.js";
import { BUS_WAIT_MIN } from "./model.js";
import type { Bilingual, PlanMode, PlanNode, PlanPattern } from "./types.js";

export interface BusPatternInput {
  id: string;
  mode: Exclude<PlanMode, "mtr">;
  operator: string;
  label: string;
  destination: Bilingual;
  /** Calls in the order the vehicle makes them, each with coordinates. */
  calls: readonly PlanNode[];
  fareHkd: number | null;
  fareAtStopHkd?: Readonly<Record<string, number | null>>;
}

/**
 * A bus pattern over its calls. Returns null for a route with fewer than two usable calls,
 * since one call cannot be ridden.
 */
export function busPattern(input: BusPatternInput): PlanPattern | null {
  const calls = input.calls.filter(
    (call) => Number.isFinite(call.lat) && Number.isFinite(call.lng),
  );
  if (calls.length < 2) return null;
  return {
    id: input.id,
    mode: input.mode,
    operator: input.operator,
    label: input.label,
    destination: input.destination,
    stops: calls.map((call) => call.id),
    cumMin: busCumulativeMinutes(calls),
    fareHkd: input.fareHkd,
    fareAtStopHkd: input.fareAtStopHkd,
    waitMin: BUS_WAIT_MIN,
  };
}
