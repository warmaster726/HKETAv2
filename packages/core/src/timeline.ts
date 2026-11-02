/**
 * Following one departure down its route.
 *
 * A stop screen tells you when the next three buses reach *that stop*. A rider who taps
 * "15:40" is asking a different question: where will **that bus** have got to by the time it
 * reaches the stops further along? The operators do not publish a vehicle id, so there is no
 * direct answer — but every stop's own prediction list does contain an arrival for that bus,
 * and a bus cannot reach stop 12 before it reaches stop 11.
 *
 * So the departure is followed by consistency: from the tapped stop's time, each next stop's
 * prediction list is read for the *earliest arrival that is not before the previous stop's*.
 * That is a derivation from published predictions, not an estimate — no travel times, no
 * average speeds, no interpolated minutes. Where the chain has nothing to match, the stop is
 * reported as having no prediction rather than being given a made-up time.
 */

/** One stop's published predictions, as epoch milliseconds, in any order. */
export interface StopPredictions {
  /** Position on the route, 1-based, as the operator numbers it. */
  seq: number;
  times: readonly number[];
}

export type TraceState =
  /** The stop the rider tapped: the anchor of the whole trace. */
  | "anchor"
  /** A time was matched from the operator's own predictions for this stop. */
  | "traced"
  /** The bus is not projected to reach here — the feed has nothing to match. */
  | "no-prediction";

export interface TracedStop {
  seq: number;
  /** Predicted arrival of *this* departure, in epoch milliseconds. */
  atMs: number | null;
  state: TraceState;
}

/**
 * How far from the anchor a matched time is still believable.
 *
 * Each stop lists roughly the next hour of arrivals. A stop whose only match is three hours
 * out is not this bus, and showing it as one would be worse than showing nothing.
 */
export const TRACE_HORIZON_MS = 90 * 60 * 1000;

const uniqueSorted = (times: readonly number[]): number[] =>
  [...new Set(times.filter((t) => Number.isFinite(t)))].sort((a, b) => a - b);

/**
 * Follow the departure that is at `anchorSeq` at `anchorMs` to both ends of the route.
 *
 * `stops` must be the whole route, in call order. The anchor stop is returned with the time
 * the rider tapped, even when the feed's own list has moved on since the screen rendered —
 * that is the bus they asked about.
 */
export function traceDeparture(
  stops: readonly StopPredictions[],
  anchorSeq: number,
  anchorMs: number,
  horizonMs = TRACE_HORIZON_MS,
): TracedStop[] {
  const ordered = [...stops].sort((a, b) => a.seq - b.seq);
  const anchorIndex = ordered.findIndex((stop) => stop.seq === anchorSeq);
  if (anchorIndex === -1) return ordered.map((stop) => ({ seq: stop.seq, atMs: null, state: "no-prediction" as const }));

  const traced: TracedStop[] = ordered.map((stop) => ({ seq: stop.seq, atMs: null, state: "no-prediction" }));
  traced[anchorIndex] = { seq: anchorSeq, atMs: anchorMs, state: "anchor" };

  // Forwards: the earliest prediction at each stop that is not before the previous one.
  let previous = anchorMs;
  for (let i = anchorIndex + 1; i < ordered.length; i += 1) {
    const candidates = uniqueSorted(ordered[i]!.times).filter(
      (t) => t >= previous && t <= anchorMs + horizonMs,
    );
    const next = candidates[0];
    if (next === undefined) continue; // nothing to match: stays "no-prediction", chain bound holds
    traced[i] = { seq: ordered[i]!.seq, atMs: next, state: "traced" };
    previous = next;
  }

  // Backwards: the latest prediction at each stop that is not after the following one.
  previous = anchorMs;
  for (let i = anchorIndex - 1; i >= 0; i -= 1) {
    const candidates = uniqueSorted(ordered[i]!.times).filter(
      (t) => t <= previous && t >= anchorMs - horizonMs,
    );
    const next = candidates[candidates.length - 1];
    if (next === undefined) continue;
    traced[i] = { seq: ordered[i]!.seq, atMs: next, state: "traced" };
    previous = next;
  }

  return traced;
}


