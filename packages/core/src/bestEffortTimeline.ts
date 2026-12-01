import {DEPARTURE_GRACE_MS} from '@hkbus/domain';
import {TRACE_HORIZON_MS, type StopPredictions} from './timeline.js';

export interface FollowMemory {
  seq: number;
  atMs: number;
  window: number[];
  seenAt: number;
}
export interface FollowSession {
  anchorAtMs: number;
  anchorWindow: number[];
  memory: FollowMemory[];
  /** Local tracked-departure token; not a vehicle or operator trip ID. */
  departureInstanceId?: string;
}
export interface FollowedStop {
  seq: number;
  atMs: number | null;
  state: 'anchor' | 'inferred' | 'earlier' | 'no-prediction';
  /** Present only when this prediction was linked to a confirmed pattern-origin anchor. */
  departureInstanceId?: string;
}
export interface BestEffortOptions {
  now: number;
  /** When this snapshot was received; clock ticks must not renew old evidence. */
  observedAt: number;
  initialWindow?: readonly number[];
  /** Assigned by the caller only for an exact departure at this pattern's first call. */
  departureInstanceId?: string | null;
  previous?: FollowSession;
  /** Reject weak cross-call links when presenting times for one selected departure. */
  conservative?: boolean;
}

const MINUTE = 60_000;
const sorted = (times: readonly number[]) =>
  [...new Set(times.filter(Number.isFinite))].sort((a,b) => a-b);

/**
 * Temporal continuity at ONE native call, never a travel-time estimate. Require reciprocal
 * unique nearest neighbours, a clear runner-up margin, and less than half a headway of drift.
 * Single-prediction windows get only one minute of drift; fuller windows at most three.
 */
export function refreshDepartureTime(
  reference: number, referenceWindow: readonly number[], currentWindow: readonly number[],
): number | null {
  if (!Number.isFinite(reference)) return null;
  const before = sorted([...referenceWindow,reference]);
  const current = sorted(currentWindow);
  if (current.includes(reference)) return reference;
  const index = before.indexOf(reference);
  const headway = Math.min(
    index > 0 ? reference-before[index-1]! : Infinity,
    index+1 < before.length ? before[index+1]!-reference : Infinity,
  );
  const limit = Number.isFinite(headway) ? Math.min(3*MINUTE,headway*0.45) : MINUTE;
  const ranked = current.map(time => ({time,d:Math.abs(time-reference)})).sort((a,b) => a.d-b.d);
  const best = ranked[0];
  if (!best || best.d > limit) return null;
  if (ranked[1] && ranked[1].d-best.d < Math.max(15_000,best.d)) return null;
  const reverse = before.map(time => ({time,d:Math.abs(time-best.time)})).sort((a,b) => a.d-b.d);
  return reverse[0]?.time === reference && (!reverse[1] || reverse[1].d > reverse[0].d)
    ? best.time : null;
}

/**
 * Favour maximum observed window overlap, requiring a mandatory unique selected counterpart.
 * This is explicitly INFERRED: equal-size rolling windows are not vehicle identification.
 * No nearest-time travel guess is made here.
 */
function adjacentHeadway(window: readonly number[], i: number): number {
  return Math.min(i > 0 ? window[i]! - window[i-1]! : Infinity,
    i+1 < window.length ? window[i+1]! - window[i]! : Infinity);
}

function windowMatch(
  from: readonly number[], to: readonly number[], selected: number, forward: boolean, conservative: boolean,
): number | null {
  const n = from.length, m = to.length;
  const allowed = (i: number,j: number) => {
    const delta = forward ? to[j]!-from[i]! : from[i]!-to[j]!;
    return delta >= 0 && delta <= TRACE_HORIZON_MS;
  };
  const matrix = () => Array.from({length:n+1},() => Array<number>(m+1).fill(0));
  const prefix = matrix(), suffix = matrix();
  for (let i=1; i<=n; i++) {
    for (let j=1; j<=m; j++) {
      prefix[i]![j] = Math.max(
        prefix[i-1]![j]!, prefix[i]![j-1]!,
        allowed(i-1,j-1) ? prefix[i-1]![j-1]!+1 : 0,
      );
    }
  }
  for (let i=n-1; i>=0; i--) {
    for (let j=m-1; j>=0; j--) {
      suffix[i]![j] = Math.max(
        suffix[i+1]![j]!, suffix[i]![j+1]!,
        allowed(i,j) ? suffix[i+1]![j+1]!+1 : 0,
      );
    }
  }
  const optimum = prefix[n]![m]!;
  // Two isolated ETAs in chronological order could be any two departures.
  if (conservative && optimum < 2) return null;
  // Can an optimal alignment omit the selected departure? If so, leave this call unknown.
  for (let j=0; j<=m; j++) {
    if (prefix[selected]![j]! + suffix[selected+1]![j]! === optimum) return null;
  }
  const candidates: number[] = [];
  for (let j=0; j<m; j++) {
    if (allowed(selected,j) && prefix[selected]![j]!+1+suffix[selected+1]![j+1]! === optimum) {
      candidates.push(j);
    }
  }
  if (candidates.length !== 1) return null;
  const match = candidates[0]!;
  // Headway is a veto, not identity evidence. Pruning the alignment matrix by headway
  // can hide valid alternatives (including a bus several places later in the window).
  if (conservative && Math.abs(to[match]!-from[selected]!) >=
      Math.min(adjacentHeadway(from,selected),adjacentHeadway(to,match))) return null;
  return match;
}

/**
 * Useful, labelled best-effort following with remembered predictions before the bus and
 * refreshed matches ahead. Emit only operator-published timestamps. Past values are earlier
 * PREDICTIONS, never asserted arrival records. Missing/ambiguous calls stay gaps without
 * blanking the rest of the route. Journey/call identity and session reset belong to the caller.
 */
export function followDepartureBestEffort(
  stops: readonly StopPredictions[], anchorSeq: number, selectedAtMs: number, options: BestEffortOptions,
): {stops: FollowedStop[]; session: FollowSession} {
  const {now,observedAt} = options;
  const ordered = [...stops].sort((a,b) => a.seq-b.seq);
  const result: FollowedStop[] = ordered.map(s => ({seq:s.seq,atMs:null,state:'no-prediction'}));
  const anchorIndex = ordered.findIndex(s => s.seq === anchorSeq);
  const previous = options.previous;
  const departureInstanceId = options.departureInstanceId ?? previous?.departureInstanceId ?? undefined;
  let anchorAtMs = previous?.anchorAtMs ?? selectedAtMs;
  let anchorWindow = sorted(previous?.anchorWindow ?? options.initialWindow ?? [selectedAtMs]);
  const memory = new Map((previous?.memory ?? [])
    .filter(m => Math.abs(m.atMs-anchorAtMs) <= TRACE_HORIZON_MS && now-m.atMs <= TRACE_HORIZON_MS)
    .map(m => [m.seq,m]));
  const finish = () => ({stops:result,session:{anchorAtMs,anchorWindow,memory:[...memory.values()],
    ...(departureInstanceId ? {departureInstanceId} : {})}});
  if (anchorIndex < 0 || !Number.isFinite(anchorAtMs) || !Number.isFinite(now)) return finish();
  const live = Number.isFinite(observedAt) && now-observedAt <= MINUTE;
  const windows = ordered.map(s => live
    ? sorted(s.times).filter(t => t >= now-DEPARTURE_GRACE_MS) : []);
  // Keep the actual selection, but do not print it as a current ETA after it disappears.
  if (!memory.has(anchorSeq)) {
    memory.set(anchorSeq,{seq:anchorSeq,atMs:anchorAtMs,window:anchorWindow,seenAt:observedAt});
  }
  let pivot = -1, pivotTime: number | null = null;
  if (anchorAtMs >= now-DEPARTURE_GRACE_MS) {
    pivotTime = refreshDepartureTime(anchorAtMs,anchorWindow,windows[anchorIndex]!);
    if (pivotTime !== null) {
      pivot = anchorIndex;
      anchorAtMs = pivotTime;
      anchorWindow = windows[anchorIndex]!;
    }
  }
  // Once the tapped call passes, use recent upcoming evidence, not a later bus at that call.
  if (pivot < 0) {
    const seeds = [...memory.values()].filter(m =>
      m.atMs >= now-DEPARTURE_GRACE_MS && now-m.seenAt <= 3*MINUTE &&
      (anchorAtMs >= now-DEPARTURE_GRACE_MS || m.seq > anchorSeq),
    ).sort((a,b) => Math.abs(a.seq-anchorSeq)-Math.abs(b.seq-anchorSeq));
    for (const seed of seeds) {
      const i = ordered.findIndex(s => s.seq === seed.seq);
      if (i < 0) continue;
      const match = refreshDepartureTime(seed.atMs,seed.window,windows[i]!);
      if (match !== null && Math.abs(match-anchorAtMs) <= TRACE_HORIZON_MS) {
        pivot = i; pivotTime = match; break;
      }
    }
  }
  const put = (i: number,time: number,state: FollowedStop['state']) => {
    result[i] = {seq:ordered[i]!.seq,atMs:time,state,
      ...(departureInstanceId ? {departureInstanceId} : {})};
    if (state !== 'earlier') {
      memory.set(ordered[i]!.seq,{seq:ordered[i]!.seq,atMs:time,window:windows[i]!,seenAt:observedAt});
    }
  };
  if (pivot >= 0 && pivotTime !== null) {
    put(pivot,pivotTime,pivot === anchorIndex && pivotTime === selectedAtMs ? 'anchor' : 'inferred');
    for (const step of [1,-1]) {
      let window = windows[pivot]!, bus = window.indexOf(pivotTime);
      for (let i=pivot+step; i>=0 && i<ordered.length; i+=step) {
        // The original call already failed its continuity check: cross-call inference must
        // not bypass that limit and silently install a later bus back at the tapped stop.
        if (i === anchorIndex) continue;
        const old = memory.get(ordered[i]!.seq);
        // Never replace an earlier prediction with another bus's future ETA at the same call.
        if (old && old.atMs < now-DEPARTURE_GRACE_MS) continue;
        const next = windows[i]!;
        if (!next.length) continue;
        let chosen: number | null = null;
        if (old && now-old.seenAt <= 3*MINUTE) {
          chosen = refreshDepartureTime(old.atMs,old.window,next);
        }
        const bound = window[bus]!;
        if (chosen !== null && (step === 1 ? chosen < bound : chosen > bound)) chosen = null;
        // A remembered bus cannot be replaced by a new cross-call alignment after its
        // same-call continuity failed. That would silently turn a lost match into another bus.
        if (chosen === null && !old) {
          const match = windowMatch(window,next,bus,step === 1,options.conservative ?? false);
          if (match !== null) chosen = next[match]!;
        }
        if (chosen === null || Math.abs(chosen-anchorAtMs) > TRACE_HORIZON_MS) continue;
        put(i,chosen,'inferred');
        window = next;
        bus = next.indexOf(chosen);
      }
    }
    // Later matches can supply both chronological bounds for a previously uncertain gap.
    for (let i=0; !options.conservative && i<ordered.length; i++) {
      if (i === anchorIndex || result[i]!.atMs !== null || !windows[i]!.length) continue;
      const old = memory.get(ordered[i]!.seq);
      // A known call that failed temporal continuity cannot be re-assigned by neighbours.
      if (old) continue;
      const left = result.slice(0,i).reverse().find(s => s.atMs !== null)?.atMs;
      const right = result.slice(i+1).find(s => s.atMs !== null)?.atMs;
      if (left == null || right == null) continue;
      const candidates = windows[i]!.filter(t =>
        t >= left && t <= right && Math.abs(t-anchorAtMs) <= TRACE_HORIZON_MS);
      if (candidates.length === 1) put(i,candidates[0]!,'inferred');
    }
  }
  for (let i=0; i<ordered.length; i++) {
    if (result[i]!.atMs !== null) continue;
    const old = memory.get(ordered[i]!.seq);
    // Keep recent evidence in its original cell, explicitly historical; never renew seenAt.
    const wasMatched = previous?.memory.some(m => m.seq === old?.seq && Number.isFinite(m.seenAt));
    if (old && now-old.atMs <= TRACE_HORIZON_MS && (
      old.atMs < now-DEPARTURE_GRACE_MS ||
      (wasMatched && now-old.seenAt <= 3*MINUTE)
    )) {
      put(i,old.atMs,'earlier');
    }
  }
  return finish();
}
