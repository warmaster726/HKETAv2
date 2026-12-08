import { DEPARTURE_GRACE_MS } from "@hkbus/domain";
import { type StopPredictions } from "./timeline.js";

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
  state: "anchor" | "inferred" | "no-prediction";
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
  /**
   * The tapped anchor is a scheduled/timetable departure whose published times are static
   * (e.g. a KMB “Scheduled Bus” row or an NLB timetable row). A static timetable never
   * drifts: if the exact own time is gone from the window, that row vanished, and a nearby
   * time is another departure — so same-call renewal accepts only the exact own time.
   */
  scheduledAnchor?: boolean;
}

const MINUTE = 60_000;
const sorted = (times: readonly number[]) =>
  [...new Set(times.filter(Number.isFinite))].sort((a, b) => a - b);

/**
 * Temporal continuity at ONE native call, never a travel-time estimate. Require reciprocal
 * unique nearest neighbours, a clear runner-up margin, and less than half a headway of drift.
 * Single-prediction windows get only one minute of drift; fuller windows at most three.
 */
export function refreshDepartureTime(
  reference: number,
  referenceWindow: readonly number[],
  currentWindow: readonly number[],
  strict = false,
): number | null {
  if (!Number.isFinite(reference)) return null;
  // A static scheduled time does not drift: renewal is exact presence or nothing.
  if (strict) return sorted(currentWindow).includes(reference) ? reference : null;
  const before = sorted([...referenceWindow, reference]);
  const current = sorted(currentWindow);
  if (current.includes(reference)) return reference;
  const index = before.indexOf(reference);
  const headway = Math.min(
    index > 0 ? reference - before[index - 1]! : Infinity,
    index + 1 < before.length ? before[index + 1]! - reference : Infinity,
  );
  const limit = Number.isFinite(headway) ? Math.min(3 * MINUTE, headway * 0.45) : MINUTE;
  const ranked = current
    .map((time) => ({ time, d: Math.abs(time - reference) }))
    .sort((a, b) => a.d - b.d);
  const best = ranked[0];
  if (!best || best.d > limit) return null;
  if (ranked[1] && ranked[1].d - best.d < Math.max(15_000, best.d)) return null;
  const reverse = before
    .map((time) => ({ time, d: Math.abs(time - best.time) }))
    .sort((a, b) => a.d - b.d);
  return reverse[0]?.time === reference && (!reverse[1] || reverse[1].d > reverse[0].d)
    ? best.time
    : null;
}

/**
 * A forced counterpart among every maximum-overlap, order-preserving window alignment.
 *
 * Unlike a pairwise "closest time" guess, this only answers when the same published time is
 * the counterpart in *every* best way to line the two calls up. It is strong evidence when it
 * answers, and deliberately silent when it cannot distinguish two buses.
 */
function forcedMatch(
  from: readonly number[],
  to: readonly number[],
  selected: number,
  forward: boolean,
): number | null {
  const n = from.length,
    m = to.length;
  const allowed = (i: number, j: number) => {
    const delta = forward ? to[j]! - from[i]! : from[i]! - to[j]!;
    return delta >= 0;
  };
  const matrix = () => Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  const prefix = matrix(),
    suffix = matrix();
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      prefix[i]![j] = Math.max(
        prefix[i - 1]![j]!,
        prefix[i]![j - 1]!,
        allowed(i - 1, j - 1) ? prefix[i - 1]![j - 1]! + 1 : 0,
      );
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      suffix[i]![j] = Math.max(
        suffix[i + 1]![j]!,
        suffix[i]![j + 1]!,
        allowed(i, j) ? suffix[i + 1]![j + 1]! + 1 : 0,
      );
    }
  }
  const optimum = prefix[n]![m]!;
  // Can an optimal alignment omit the selected departure? If so, leave this call unknown.
  for (let j = 0; j <= m; j++) {
    if (prefix[selected]![j]! + suffix[selected + 1]![j]! === optimum) return null;
  }
  const candidates: number[] = [];
  for (let j = 0; j < m; j++) {
    if (
      allowed(selected, j) &&
      prefix[selected]![j]! + 1 + suffix[selected + 1]![j + 1]! === optimum
    ) {
      candidates.push(j);
    }
  }
  return candidates.length === 1 ? candidates[0]! : null;
}

/** A five-minute lead over the runner-up means the alternative is another bus, not our pace. */
const DECISIVE_PACE_MS = 5 * MINUTE;

/** Drift bound for a pace reading: 45% of the neighbouring headway, capped at three minutes. */
const driftLimitFor = (win: readonly number[], idx: number): number => {
  const t = win[idx]!;
  const before = win[idx - 1],
    after = win[idx + 1];
  let headway = Infinity;
  if (before !== undefined) headway = Math.min(headway, t - before);
  if (after !== undefined) headway = Math.min(headway, after - t);
  return Number.isFinite(headway) ? Math.min(3 * MINUTE, headway * 0.45) : 3 * MINUTE;
};

interface ChainChoice {
  time: number;
  /** How much better this candidate matches the departure's own pace than the runner-up. */
  margin: number;
}

/**
 * The next published time for the same departure when the windows cannot force one answer.
 *
 * Operators publish the next two or three buses at a call in arrival order. A bus keeps its
 * place in that queue while it travels, so the departure's own recent segment pace is the
 * signal: the same bus reaches the next call about as long after this one as it took to
 * reach this one. Rank only breaks a tie, with a lower rank (an ahead bus finished) preferred
 * over an unexplained newcomer. Rank alone is not evidence: without a pace reading, the same
 * queue slot may belong to another departure — especially in a static timetable list, where a
 * wrong pairing never drifts back — so no candidate is returned at all and the call stays a
 * gap. The chosen value is always one of the operator's own timestamps.
 */
function continueChain(
  previousWindow: readonly number[],
  previousIndex: number,
  next: readonly number[],
  previousGap: number | null,
): ChainChoice | null {
  if (previousIndex < 0 || previousIndex >= previousWindow.length) return null;
  if (!Number.isFinite(previousGap)) return null;
  const previousTime = previousWindow[previousIndex]!;
  const allowed = next
    .map((time, index) => ({ time, index }))
    .filter((candidate) => candidate.time >= previousTime);
  if (allowed.length === 0) return null;
  const rankDistance = (candidate: { index: number }) => Math.abs(candidate.index - previousIndex);
  // A pace reading is only good to the app's own drift bound. A candidate beyond it is not
  // this departure continuing its pace; a static timetable has no drift to forgive, and a live
  // feed publishes its buses together, so a bus stranger to the pace prediction is another
  // departure no matter how decisively it beats the runner-up.
  const driftLimit = driftLimitFor(previousWindow, previousIndex);
  {
    const scored = allowed
      .map((candidate) => ({
        ...candidate,
        score: Math.abs(candidate.time - previousTime - previousGap!),
      }))
      .filter((candidate) => candidate.score <= driftLimit);
    if (scored.length === 0) return null;
    const ranked = [...scored].sort((a, b) => a.score - b.score);
    const bestScore = ranked[0]!.score;
    const best = scored.filter((candidate) => candidate.score === bestScore);
    const chosen = best.reduce((a, b) => {
      const distanceA = rankDistance(a),
        distanceB = rankDistance(b);
      if (distanceA !== distanceB) return distanceA < distanceB ? a : b;
      if (a.index !== b.index) return a.index < b.index ? a : b;
      return a.time < b.time ? a : b;
    });
    return { time: chosen.time, margin: (ranked[1]?.score ?? Infinity) - bestScore };
  }
}

/**
 * Follow the tapped departure along the published calls on both sides of the selected stop.
 *
 * Every emitted value is an operator-published timestamp for that call; nothing is interpolated
 * or averaged. The tapped call anchors a downstream best-effort chain and a conservative reverse
 * alignment through earlier calls, but earlier calls are shown only while their ETA is still
 * current (not yet passed). Reverse matches require unique order-preserving alignment; the
 * downstream chain then:
 *
 * 1. updates the tapped call through bounded same-call continuity;
 * 2. a call already matched in this session updates the same way, and a failed continuity check
 *    leaves that call a gap instead of installing another bus there;
 * 3. a new call keeps the departure's queue position and recent pace when that pace is
 *    decisive, and otherwise takes a forced unique window alignment; when neither forces an
 *    answer, the queue position follows the pace.
 *
 * A gap at one downstream call never blanks calls after it: the next call continues from the last
 * call that was resolved. An earlier call is shown only while its matched ETA is still current;
 * once passed, it is removed. This remains prediction matching, not vehicle identification.
 * Past evidence is never renewed; memory supports the upcoming chain across refreshes and after
 * the tapped call passes.
 */
export function followDepartureBestEffort(
  stops: readonly StopPredictions[],
  anchorSeq: number,
  selectedAtMs: number,
  options: BestEffortOptions,
): { stops: FollowedStop[]; session: FollowSession } {
  const { now, observedAt } = options;
  const ordered = [...stops].sort((a, b) => a.seq - b.seq);
  const result: FollowedStop[] = ordered.map((s) => ({
    seq: s.seq,
    atMs: null,
    state: "no-prediction",
  }));
  const anchorIndex = ordered.findIndex((s) => s.seq === anchorSeq);
  const previous = options.previous;
  const strictRenew = options.scheduledAnchor === true;
  const renew = (
    reference: number,
    referenceWindow: readonly number[],
    currentWindow: readonly number[],
  ) => refreshDepartureTime(reference, referenceWindow, currentWindow, strictRenew);
  const departureInstanceId =
    options.departureInstanceId ?? previous?.departureInstanceId ?? undefined;
  let anchorAtMs = previous?.anchorAtMs ?? selectedAtMs;
  // The continuity window may arrive raw from the tap (joint copies can be older than the grace
  // period); past evidence never shapes the headway limit or the reciprocal check.
  let anchorWindow = sorted(
    (previous?.anchorWindow ?? options.initialWindow ?? [selectedAtMs]).filter(
      (t) => t >= now - DEPARTURE_GRACE_MS,
    ),
  );
  const memory = new Map(
    (previous?.memory ?? [])
      .filter((m) => Number.isFinite(m.atMs) && m.atMs >= now - DEPARTURE_GRACE_MS)
      .map((m) => [m.seq, m]),
  );
  const finish = () => ({
    stops: result,
    session: {
      anchorAtMs,
      anchorWindow,
      memory: [...memory.values()].filter((m) => m.atMs >= now - DEPARTURE_GRACE_MS),
      ...(departureInstanceId ? { departureInstanceId } : {}),
    },
  });
  if (anchorIndex < 0 || !Number.isFinite(anchorAtMs) || !Number.isFinite(now)) return finish();
  const live = Number.isFinite(observedAt) && now - observedAt <= MINUTE;
  // Only current, unexpired predictions can answer a call. A clock tick cannot revive old data.
  const windows = ordered.map((s) =>
    live ? sorted(s.times).filter((t) => t >= now - DEPARTURE_GRACE_MS) : [],
  );

  /*
   * Where the chain starts.
   *
   * While the tapped departure is still ahead, the tapped call is the anchor and its prediction
   * may move by the bounded same-call rule. Once it has passed, the next remembered call carries
   * the chain forward; this is the same bus a few minutes into its run, not a new bus at the
   * stop it already left.
   */
  let pivot = -1,
    pivotTime: number | null = null;
  if (anchorAtMs >= now - DEPARTURE_GRACE_MS) {
    const refreshed = renew(anchorAtMs, anchorWindow, windows[anchorIndex]!);
    if (refreshed !== null) {
      pivot = anchorIndex;
      pivotTime = refreshed;
      anchorAtMs = refreshed;
      anchorWindow = windows[anchorIndex]!;
    }
  }
  if (pivot < 0) {
    const seeds = [...memory.values()]
      .filter(
        (m) =>
          m.seq > anchorSeq && m.atMs >= now - DEPARTURE_GRACE_MS && now - m.seenAt <= 3 * MINUTE,
      )
      .sort((a, b) => a.atMs - b.atMs || a.seq - b.seq);
    for (const seed of seeds) {
      const index = ordered.findIndex((s) => s.seq === seed.seq);
      if (index < 0) continue;
      const refreshed = renew(seed.atMs, seed.window, windows[index]!);
      if (refreshed === null) continue;
      pivot = index;
      pivotTime = refreshed;
      break;
    }
  }

  /*
   * Only current, unexpired predictions can be shown or remembered. There is no total elapsed-time
   * horizon: continue through as many downstream calls as the route publishes and the current
   * windows can support. Same-call continuity, ordered matching, pace checks, and expiry still
   * constrain which published times can be attributed to the followed departure.
   */
  const put = (index: number, time: number, state: FollowedStop["state"]) => {
    if (!Number.isFinite(time) || time < now - DEPARTURE_GRACE_MS) return;
    result[index] = {
      seq: ordered[index]!.seq,
      atMs: time,
      state,
      ...(departureInstanceId ? { departureInstanceId } : {}),
    };
    memory.set(ordered[index]!.seq, {
      seq: ordered[index]!.seq,
      atMs: time,
      window: windows[index]!,
      seenAt: observedAt,
    });
  };

  if (pivot >= 0 && pivotTime !== null) {
    let window = windows[pivot]!;
    let index = window.indexOf(pivotTime);
    if (index < 0) index = 0;
    // The departure's own pace over this call list; the first unknown step falls back to rank.
    let gap: number | null = null;
    let resolvedAt = pivot;
    put(pivot, pivotTime, pivot === anchorIndex ? "anchor" : "inferred");
    for (let i = pivot + 1; i < ordered.length; i++) {
      const next = windows[i]!;
      if (!next.length) continue;
      // A skipped call widens the elapsed time but not the expected one-segment pace.
      const steps = i - resolvedAt;
      const old = memory.get(ordered[i]!.seq);
      if (old && now - old.seenAt <= 3 * MINUTE) {
        const refreshed = renew(old.atMs, old.window, next);
        // A known call whose own continuity failed must not silently take another bus.
        if (refreshed === null || refreshed < window[index]!) continue;
        put(i, refreshed, "inferred");
        gap = (refreshed - window[index]!) / steps;
        window = next;
        index = next.indexOf(refreshed);
        resolvedAt = i;
        continue;
      }
      const forced = forcedMatch(window, next, index, true);
      let forcedTime = forced !== null && next[forced]! >= window[index]! ? next[forced]! : null;
      /*
       * A forced counterpart far beyond the pace prediction is not this departure continuing its
       * pace — it is the remaining candidate after the tapped departure's own time went
       * unpublished at this call. With a pace reading it must stay inside the drift bound too.
       */
      if (forcedTime !== null && gap !== null) {
        const predicted = window[index]! + gap * (i - resolvedAt);
        if (Math.abs(forcedTime - predicted) > driftLimitFor(window, index)) forcedTime = null;
      }
      const chain = continueChain(window, index, next, gap);
      /*
       * The queue position wins only when it continues the departure's own pace by a decisive
       * margin — that needs a pace reading, so the first downstream call (and any call after a
       * skipped one) can never be decided by rank alone: without a pace, the same queue slot may
       * belong to another departure, and a static timetable never drifts far enough to reveal
       * the mistake. The call stays a gap instead. Otherwise the forced counterpart decides;
       * the alignment compares every bus in both windows at once and is the better answer. With
       * a pace reading whose margin is not decisive, the queue position breaks the tie,
       * preferring the same rank, then a lower rank.
       */
      let chosen: number | null = null;
      if (chain !== null && chain.margin >= DECISIVE_PACE_MS) {
        chosen = chain.time;
      } else {
        chosen = forcedTime ?? chain?.time ?? null;
      }
      if (chosen === null) continue;
      gap = (chosen - window[index]!) / steps;
      put(i, chosen, "inferred");
      window = next;
      index = next.indexOf(chosen);
      resolvedAt = i;
    }
    /*
     * A call the chain could not resolve on its own is still the same bus when exactly one of
     * its published times falls between the nearest resolved calls on either side. That is
     * elimination, not interpolation: the value is the operator's own timestamp.
     */
    for (let i = pivot + 1; i < ordered.length; i++) {
      if (result[i]!.atMs !== null || !windows[i]!.length) continue;
      const old = memory.get(ordered[i]!.seq);
      if (old && now - old.seenAt <= 3 * MINUTE) continue;
      const left = result
        .slice(pivot, i)
        .reverse()
        .find((stop) => stop.atMs !== null)?.atMs;
      if (left == null) continue;
      const right = result.slice(i + 1).find((stop) => stop.atMs !== null)?.atMs ?? null;
      /*
       * Elimination always respects the pace. Without one there is nothing to corroborate any
       * candidate with — and a bracket singleton is usually the far edge of a tracked feed
       * (the last listed bus), i.e. another scheduled departure, not this one. Such a call
       * stays a gap.
       */
      if (gap === null) continue;
      const predicted = window[index]! + gap * (i - resolvedAt);
      const bound = driftLimitFor(window, index);
      const candidates = windows[i]!.filter(
        (time) =>
          time >= left && (right == null || time <= right) && Math.abs(time - predicted) <= bound,
      );
      if (candidates.length === 1) put(i, candidates[0]!, "inferred");
    }

    // A tapped departure can still be upstream of the selected stop. If that anchor is current,
    // walk earlier calls using only forced, order-preserving matches. Skip an empty/ambiguous call
    // and keep matching from the closest resolved window; stop once its ETA has already passed.
    // When the anchor has passed and the pivot moves downstream, upstream calls are not revisited.
    if (pivot === anchorIndex) {
      let reverseWindow = windows[pivot]!;
      let reverseIndex = reverseWindow.indexOf(pivotTime);
      for (let i = pivot - 1; i >= 0; i--) {
        const previousCall = windows[i]!;
        if (previousCall.length === 0) continue;
        const forced = forcedMatch(reverseWindow, previousCall, reverseIndex, false);
        if (forced === null) continue;
        const time = previousCall[forced]!;
        if (time < now) break;
        put(i, time, "inferred");
        reverseWindow = previousCall;
        reverseIndex = forced;
      }
    }
  }
  return finish();
}
