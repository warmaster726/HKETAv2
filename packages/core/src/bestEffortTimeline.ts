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
  /**
   * `anchor` is the call the rider tapped. `inferred` is the same departure at a later call.
   * `no-prediction` is a call the current evidence cannot attribute to this departure.
   */
  state: 'anchor' | 'inferred' | 'no-prediction';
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
 * A forced counterpart among every maximum-overlap, order-preserving window alignment.
 *
 * Unlike a pairwise "closest time" guess, this only answers when the same published time is
 * the counterpart in *every* best way to line the two calls up. It is strong evidence when it
 * answers, and deliberately silent when it cannot distinguish two buses.
 */
function forcedMatch(
  from: readonly number[], to: readonly number[], selected: number, forward: boolean,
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
  return candidates.length === 1 ? candidates[0]! : null;
}

/** A five-minute lead over the runner-up means the alternative is another bus, not our pace. */
const DECISIVE_PACE_MS = 5 * MINUTE;

interface ChainChoice {
  time: number;
  /** How much better this candidate matches the departure's own pace than the runner-up. */
  margin: number;
}

/**
 * The next published time for the same departure when the windows cannot force one answer.
 *
 * Operators publish the next two or three buses at a call in arrival order. A bus keeps its
 * place in that queue while it travels, so the same queue position (rank) is the first signal.
 * A bus ahead may finish its run, which moves this departure one place forward; a bus that
 * starts mid-route may join ahead of it. The previous segment's own travel time therefore
 * decides between candidates when several remain: the same bus reaches the next call about as
 * long after this one as it took to reach this one. Rank only breaks a tie, with a lower rank
 * (an ahead bus finished) preferred over an unexplained newcomer. The chosen value is always
 * one of the operator's own timestamps.
 */
function continueChain(
  previousWindow: readonly number[], previousIndex: number, next: readonly number[],
  previousGap: number | null,
): ChainChoice | null {
  if (previousIndex < 0 || previousIndex >= previousWindow.length) return null;
  const previousTime = previousWindow[previousIndex]!;
  const allowed = next
    .map((time,index) => ({time,index}))
    .filter(candidate => candidate.time >= previousTime);
  if (allowed.length === 0) return null;
  const rankDistance = (candidate: {index: number}) => Math.abs(candidate.index-previousIndex);
  const prefer = (a: {time:number;index:number}, b: {time:number;index:number}) => {
    if (a.index === b.index) return a.time < b.time ? a : b;
    return a.index < b.index ? a : b;
  };
  if (Number.isFinite(previousGap)) {
    const scored = allowed.map(candidate => ({
      ...candidate,
      score: Math.abs(candidate.time-previousTime-previousGap!),
    }));
    const ranked = [...scored].sort((a,b) => a.score-b.score);
    const bestScore = ranked[0]!.score;
    const best = scored.filter(candidate => candidate.score === bestScore);
    const chosen = best.reduce((a,b) => {
      const distanceA = rankDistance(a), distanceB = rankDistance(b);
      if (distanceA !== distanceB) return distanceA < distanceB ? a : b;
      if (a.index !== b.index) return a.index < b.index ? a : b;
      return a.time < b.time ? a : b;
    });
    return {time:chosen.time, margin:(ranked[1]?.score ?? Infinity)-bestScore};
  }
  const exact = allowed.find(candidate => candidate.index === previousIndex);
  if (exact) return {time:exact.time,margin:Infinity};
  const chosen = allowed.reduce((best,candidate) => rankDistance(candidate) !== rankDistance(best)
    ? (rankDistance(candidate) < rankDistance(best) ? candidate : best)
    : prefer(candidate,best));
  return {time:chosen.time,margin:Infinity};
}

/**
 * Follow the tapped departure forward through the published calls.
 *
 * Every emitted value is an operator-published timestamp for that call; nothing is interpolated
 * or averaged. The chain starts at the tapped call and moves downstream only:
 *
 * 1. the tapped call's own prediction may update through bounded same-call continuity;
 * 2. a call already matched in this session updates the same way, and a failed continuity check
 *    leaves that call a gap instead of installing another bus there;
 * 3. a new call keeps the departure's queue position and recent pace when that pace is
 *    decisive, and otherwise takes a forced unique window alignment; when neither forces an
 *    answer, the queue position follows the pace.
 *
 * A gap at one call never blanks the calls after it: the next call continues from the last call
 * that was resolved. Predictions the bus has already passed are not emitted at all, so the page
 * shows no earlier or later departure as if it were this bus. Past evidence is never renewed;
 * memory exists only to keep an upcoming chain alive across refreshes and after the tap passes.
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
  // The continuity window may arrive raw from the tap (joint copies can be older than the grace
  // period); past evidence never shapes the headway limit or the reciprocal check.
  let anchorWindow = sorted((previous?.anchorWindow ?? options.initialWindow ?? [selectedAtMs])
    .filter(t => t >= now-DEPARTURE_GRACE_MS));
  const memory = new Map((previous?.memory ?? [])
    .filter(m => Number.isFinite(m.atMs) && m.atMs >= now-DEPARTURE_GRACE_MS &&
      Math.abs(m.atMs-anchorAtMs) <= TRACE_HORIZON_MS)
    .map(m => [m.seq,m]));
  const finish = () => ({
    stops: result,
    session: {
      anchorAtMs, anchorWindow,
      memory: [...memory.values()].filter(m => m.atMs >= now-DEPARTURE_GRACE_MS &&
        m.atMs-anchorAtMs <= TRACE_HORIZON_MS),
      ...(departureInstanceId ? {departureInstanceId} : {}),
    },
  });
  if (anchorIndex < 0 || !Number.isFinite(anchorAtMs) || !Number.isFinite(now)) return finish();
  const live = Number.isFinite(observedAt) && now-observedAt <= MINUTE;
  // Only current, unexpired predictions can answer a call. A clock tick cannot revive old data.
  const windows = ordered.map(s => live
    ? sorted(s.times).filter(t => t >= now-DEPARTURE_GRACE_MS) : []);

  /*
   * Where the chain starts.
   *
   * While the tapped departure is still ahead, the tapped call is the anchor and its prediction
   * may move by the bounded same-call rule. Once it has passed, the next remembered call carries
   * the chain forward; this is the same bus a few minutes into its run, not a new bus at the
   * stop it already left.
   */
  let pivot = -1, pivotTime: number | null = null;
  if (anchorAtMs >= now-DEPARTURE_GRACE_MS) {
    const refreshed = refreshDepartureTime(anchorAtMs,anchorWindow,windows[anchorIndex]!);
    if (refreshed !== null) {
      pivot = anchorIndex;
      pivotTime = refreshed;
      anchorAtMs = refreshed;
      anchorWindow = windows[anchorIndex]!;
    }
  }
  if (pivot < 0) {
    const seeds = [...memory.values()]
      .filter(m => m.seq > anchorSeq && m.atMs >= now-DEPARTURE_GRACE_MS &&
        now-m.seenAt <= 3*MINUTE)
      .sort((a,b) => a.atMs-b.atMs || a.seq-b.seq);
    for (const seed of seeds) {
      const index = ordered.findIndex(s => s.seq === seed.seq);
      if (index < 0) continue;
      const refreshed = refreshDepartureTime(seed.atMs,seed.window,windows[index]!);
      if (refreshed === null) continue;
      pivot = index;
      pivotTime = refreshed;
      break;
    }
  }

  /*
   * Only current, unexpired predictions can be shown or remembered.
   *
   * A candidate is never emitted beyond the 90-minute horizon from the selected departure: a
   * continuity drift or a chained call past that bound stays a gap (§5.5b), rather than printing
   * a time the operator's feed cannot be read as this departure for.
   */
  const put = (index: number,time: number,state: FollowedStop['state']) => {
    if (!Number.isFinite(time) || time < now-DEPARTURE_GRACE_MS) return;
    if (time-anchorAtMs > TRACE_HORIZON_MS) return;
    result[index] = {
      seq:ordered[index]!.seq,atMs:time,state,
      ...(departureInstanceId ? {departureInstanceId} : {}),
    };
    memory.set(ordered[index]!.seq,{
      seq:ordered[index]!.seq,atMs:time,window:windows[index]!,seenAt:observedAt,
    });
  };

  if (pivot >= 0 && pivotTime !== null) {
    let window = windows[pivot]!;
    let index = window.indexOf(pivotTime);
    if (index < 0) index = 0;
    // The departure's own pace over this call list; the first unknown step falls back to rank.
    let gap: number | null = null;
    let resolvedAt = pivot;
    put(pivot,pivotTime,pivot === anchorIndex ? 'anchor' : 'inferred');
    for (let i=pivot+1; i<ordered.length; i++) {
      const next = windows[i]!;
      if (!next.length) continue;
      // A skipped call widens the elapsed time but not the expected one-segment pace.
      const steps = i-resolvedAt;
      const old = memory.get(ordered[i]!.seq);
      if (old && now-old.seenAt <= 3*MINUTE) {
        const refreshed = refreshDepartureTime(old.atMs,old.window,next);
        // A known call whose own continuity failed must not silently take another bus.
        if (refreshed === null || refreshed < window[index]!) continue;
        put(i,refreshed,'inferred');
        gap = (refreshed-window[index]!)/steps;
        window = next;
        index = next.indexOf(refreshed);
        resolvedAt = i;
        continue;
      }
      const forced = forcedMatch(window,next,index,true);
      const forcedTime = forced !== null && next[forced]! >= window[index]! ? next[forced]! : null;
      const chain = continueChain(window,index,next,gap);
      /*
       * The queue position wins only when it continues the departure's own pace by a decisive
       * margin — that needs a pace reading, so the first downstream call (and any call after a
       * skipped one) cannot be decided by rank alone. Otherwise the forced counterpart decides;
       * the alignment compares every bus in both windows at once and is the better answer. Only
       * when it cannot distinguish two buses does the queue position decide, preferring the same
       * rank, then a lower rank.
       */
      let chosen: number | null = null;
      if (chain !== null && gap !== null && chain.margin >= DECISIVE_PACE_MS) {
        chosen = chain.time;
      } else {
        chosen = forcedTime ?? chain?.time ?? null;
      }
      if (chosen === null || chosen-anchorAtMs > TRACE_HORIZON_MS) continue;
      gap = (chosen-window[index]!)/steps;
      put(i,chosen,'inferred');
      window = next;
      index = next.indexOf(chosen);
      resolvedAt = i;
    }
    /*
     * A call the chain could not resolve on its own is still the same bus when exactly one of
     * its published times falls between the nearest resolved calls on either side. That is
     * elimination, not interpolation: the value is the operator's own timestamp.
     */
    for (let i=pivot+1; i<ordered.length; i++) {
      if (result[i]!.atMs !== null || !windows[i]!.length) continue;
      const old = memory.get(ordered[i]!.seq);
      if (old && now-old.seenAt <= 3*MINUTE) continue;
      const left = result.slice(pivot,i).reverse().find(stop => stop.atMs !== null)?.atMs;
      if (left == null) continue;
      const right = result.slice(i+1).find(stop => stop.atMs !== null)?.atMs ?? null;
      const candidates = windows[i]!.filter(time =>
        time >= left && (right == null || time <= right) &&
        time-anchorAtMs <= TRACE_HORIZON_MS);
      if (candidates.length === 1) put(i,candidates[0]!,'inferred');
    }
  }
  return finish();
}
