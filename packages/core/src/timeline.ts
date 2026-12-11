import { DEPARTURE_GRACE_MS } from "@hkbus/domain";

/** One published call's prediction window, in any order. No vehicle IDs are inferred. */
export interface StopPredictions {
  seq: number;
  /** Every published time at this call: live predictions and timetable times together. */
  times: readonly number[];
  /**
   * The subset of `times` the operator published as a timetable rather than a prediction
   * (KMB “Scheduled Bus”, NLB's no-GPS row, a minibus “未開出”). Matching treats both alike —
   * they are equally the operator's own numbers for this call — but the line view must not
   * present a reprint of the timetable as a live arrival.
   */
  scheduled?: readonly number[];
}

export type TraceState = "anchor" | "traced" | "no-prediction";
export interface TracedStop {
  seq: number;
  atMs: number | null;
  state: TraceState;
}

export const TRACE_HORIZON_MS = 90 * 60 * 1000;

const uniqueSorted = (times: readonly number[], now: number): number[] =>
  [...new Set(times.filter((t) => Number.isFinite(t) && t >= now - DEPARTURE_GRACE_MS))].sort(
    (a, b) => a - b,
  );

/**
 * Match prediction windows without assuming they contain the same set of buses.
 * Even equal-sized windows can have different leading/trailing vehicles. Consider ALL
 * maximal order-preserving associations, not just the alignment with the most matches.
 * A usable edge must occur in every such association; no time/rank/distance tiebreak.
 */
function forcedMatch(
  from: readonly number[],
  to: readonly number[],
  selected: number,
  forward: boolean,
  horizon: number,
): number | null {
  const edges: Array<{ i: number; j: number }> = [];
  for (let i = 0; i < from.length; i++)
    for (let j = 0; j < to.length; j++) {
      const elapsed = forward ? to[j]! - from[i]! : from[i]! - to[j]!;
      if (elapsed >= 0 && elapsed <= horizon) edges.push({ i, j });
    }
  const candidates = edges.filter((edge) => edge.i === selected);
  if (candidates.length !== 1) return null;
  const match = candidates[0]!;
  // Any incomparable edge belongs to a maximal association that omits this match.
  // Conversely, an edge comparable to every other edge can be inserted into any
  // association omitting it, so every maximal association must contain it.
  const forced = edges.every(
    (edge) =>
      edge === match ||
      (edge.i < match.i && edge.j < match.j) ||
      (edge.i > match.i && edge.j > match.j),
  );
  return forced ? match.j : null;
}

/**
 * Follow an unexpired selection only while the current anchor window still contains its time.
 * If the anchor changes/disappears, do not freeze its old ETA or switch to the nearest bus.
 * Across calls, require a forced, order-preserving window match; ambiguous/non-matching
 * windows end the trace in that direction. Entirely absent windows remain explicit gaps.
 * These are conservative matches of published predictions, not GPS/vehicle identification.
 */
export function traceDeparture(
  stops: readonly StopPredictions[],
  anchorSeq: number,
  anchorMs: number,
  horizonMs = TRACE_HORIZON_MS,
  now = Number.NEGATIVE_INFINITY,
): TracedStop[] {
  const ordered = [...stops].sort((a, b) => a.seq - b.seq);
  const traced: TracedStop[] = ordered.map((stop) => ({
    seq: stop.seq,
    atMs: null,
    state: "no-prediction",
  }));
  const anchorIndex = ordered.findIndex((stop) => stop.seq === anchorSeq);
  if (anchorIndex < 0 || !Number.isFinite(anchorMs) || !Number.isFinite(horizonMs) || horizonMs < 0)
    return traced;
  const windows = ordered.map((stop) => uniqueSorted(stop.times, now));
  const selected = windows[anchorIndex]!.indexOf(anchorMs);
  if (selected < 0) return traced;
  traced[anchorIndex] = { seq: anchorSeq, atMs: anchorMs, state: "anchor" };
  for (const step of [1, -1]) {
    let window = windows[anchorIndex]!,
      bus = selected;
    for (let i = anchorIndex + step; i >= 0 && i < ordered.length; i += step) {
      const next = windows[i]!;
      if (next.length === 0) continue;
      const match = forcedMatch(window, next, bus, step === 1, horizonMs);
      if (match === null || Math.abs(next[match]! - anchorMs) > horizonMs) break;
      traced[i] = { seq: ordered[i]!.seq, atMs: next[match]!, state: "traced" };
      window = next;
      bus = match;
    }
  }
  return traced;
}
