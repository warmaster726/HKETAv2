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
  /**
   * Calls that published predictions without the departure's own time, keyed by sequence and
   * stamped with the snapshot that saw the loss. This is what makes "no ETA here" a fact about
   * the departure rather than an invitation for the next bus to take its place.
   */
  snappedAt?: Array<[number, number]>;
  /** Snapshot in which the tapped call last still held the departure's own prediction. */
  anchorSeenAt?: number;
  /**
   * When the departure is expected at each unresolved call, on its own pace. Recorded when the
   * call was last anchored, so a drop is later read against the time the bus should have been
   * there — not against the clock at the moment someone looked again.
   */
  boundAt?: Array<[number, number]>;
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
  /**
   * For a shown time: did the operator publish it as a live prediction, or as a timetable
   * time? Following matches both kinds equally, so without this a republished timetable is
   * indistinguishable from tracking — the ambiguity a rider cannot resolve from the number.
   */
  basis?: "live" | "scheduled";
  /**
   * For a gap: did this call publish no time at all, or publish times none of which can be
   * shown as this departure? The rider's next move differs — wait for the operator, or stop
   * trusting this chain at that call — and so does the diagnosis.
   */
  reason?: "no-times" | "unmatched";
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
  /**
   * How long a snapped-off prediction may be re-attached by calling it the same bus later.
   *
   * A call that lost the departure's row is a gap; without this bound, a feed that has simply
   * stopped listing the bus at that call would let the gap be refilled by whichever departure
   * later holds the same slot — exactly the wrong-bus case. Defaults to `SNAP_BUDGET_MS`.
   */
  snapBudgetMs?: number;
  /**
   * How long a remembered call may carry the chain after the current snapshot stopped
   * listing it (`CHAIN_CARRY_MS` by default). `0` disables carrying: a call is only followed
   * from evidence present in the current snapshot.
   */
  chainCarryMs?: number;
}

const MINUTE = 60_000;
const sorted = (times: readonly number[]) =>
  [...new Set(times.filter(Number.isFinite))].sort((a, b) => a - b);

/**
 * After the departure's own row disappears from a call, how far in time a later snapshot may
 * still call a reappearing time the same bus.
 *
 * This is the same three minutes the app already gives an arrival before it treats it as gone
 * (`DEPARTURE_GRACE_MS`): a row that returns within that window is the operator republishing
 * the same bus, a little shifted or after a failed read. A row that returns later is whichever
 * departure now holds that slot — and on a five-minute headway that is the bus behind, which is
 * exactly the number that must not be printed as this one.
 */
export const SNAP_BUDGET_MS = DEPARTURE_GRACE_MS;
/** How long a remembered, currently unpublished call may carry the downstream chain. */
export const CHAIN_CARRY_MS = 3 * MINUTE;
/** How long a loss record is kept at all; no budget may exceed it. */
const SNAP_BUDGET_LIMIT_MS = 10 * MINUTE;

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
 * The counterpart a departure must have at the next call if the reasoning below is to be
 * applied to it at all.
 *
 * Two questions, answered together, because a "forced" answer to either one alone is not
 * evidence:
 *
 * 1. **Unique.** Among *every* maximum-overlap, order-preserving way to line the two windows
 *    up, does the selected departure always pair with the same published time? If one best
 *    alignment can leave it out, the windows cannot tell it apart from its neighbours.
 * 2. **Unanimous.** Does the selected departure keep the answer under both readings of the
 *    same two windows — is it the same bus when the windows are placed by time (the newest
 *    time wins) and when they are placed by queue position (the first listed bus wins)?
 *
 * The two readings exist because a feed does not always mean the same thing by "in order".
 * A live feed publishes real times, so an alignment that pairs an early time with a late one
 * is the only one that can be true. A static timetable publishes a departure per hour, so two
 * buses can be listed at the same minute and by-time alignment becomes a coin toss between
 * them — while the queue still says which one follows which. Time is the default, but a bus
 * that the queue agrees with only contradicts its number when the departure it was paired
 * with left its own window; that is the wrong-bus case this rule exists to stop.
 *
 * Returns the index in `to`, or `null` when either reading cannot name exactly one
 * counterpart.
 */
function attachedCounterpart(
  from: readonly number[],
  to: readonly number[],
  selected: number,
  forward: boolean,
  queueMode = false,
): number | null {
  const byTime = forcedMatch(from, to, selected, forward);
  if (!queueMode) return byTime;
  // In a static list the same minute belongs to every departure at that call, so a by-time
  // answer that the queue cannot place is another departure's reprint; only the queue's own
  // answer, at that same minute, is this one.
  const byQueue = forcedMatch(from, to, selected, forward, true);
  return byQueue !== null && to[byQueue] === (byTime === null ? to[byQueue] : to[byTime])
    ? byQueue
    : null;
}

/**
 * A forced counterpart among every maximum-overlap, order-preserving window alignment.
 *
 * `byQueue` compares positions instead of clock times: the windows are already in arrival
 * order, so two windows may only be paired in an order-preserving way and no time decides
 * which of two equal listings is which. It is the reading a static timetable needs, where a
 * minute is reprinted for every departure.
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
  byQueue = false,
): number | null {
  const n = from.length,
    m = to.length;
  const allowed = (i: number, j: number) => {
    if (byQueue) return true;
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
  /** How far the candidate is from the departure's own pace — the reading's own error. */
  score: number;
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
  // The same bus at a later call cannot sit behind where it was here: another departure has
  // passed it at this stop, which no feed reports. Positions compare across a shifted window,
  // and only times (below) can say otherwise.
  if (next.length === 1 && previousIndex > 0) return null;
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
    return {
      time: chosen.time,
      margin: (ranked[1]?.score ?? Infinity) - bestScore,
      score: bestScore,
    };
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
/**
 * Are the two windows changing the way a live feed changes, or the way a timetable reprints?
 *
 * A live prediction drifts a little between snapshots; a static list is reprinted on the
 * minute, so a bus keeps exactly the same number while the bus ahead of it is replaced. The
 * test is whether a watched time survived into the new window while the rank around it
 * changed: at least one time carried over, and the time that row now holds is not the same
 * number. That is a feed that keeps minutes still, so its order — not its arithmetic — is the
 * evidence.
 *
 * No overlap at all is not evidence of a timetable; it is a window that was rewritten (a new
 * bus came into view), and the caller treats a missing number inside the budget as a loss,
 * which does not need this answer.
 */
function reprintsInPlace(before: readonly number[], after: readonly number[]): boolean {
  const shared = before.filter((time) => after.includes(time));
  if (shared.length === 0) return false;
  return before.some((time, index) => shared.includes(time) && after[index] !== time);
}

/**
 * Follow the tapped departure along the published calls on both sides of the selected stop.
 *
 * Every emitted value is an operator-published timestamp for that call; nothing is interpolated
 * or averaged. The tapped call anchors a downstream best-effort chain and a conservative reverse
 * alignment through earlier calls, but earlier calls are shown only while their ETA is still
 * current (not yet passed). Reverse matches require a unique order-preserving alignment; the
 * downstream chain then updates the tapped call through bounded same-call continuity, and for
 * every later call either renews what it already matched, re-attaches a row that came back
 * inside the snap budget, or attaches a new call from the readings that agree about it.
 *
 * A gap at one downstream call never blanks calls after it: the next call continues from the last
 * call that was resolved. An earlier call is shown only while its matched ETA is still current;
 * once passed, it is removed. A call the departure has left stays empty — it is never refilled
 * with whichever departure holds that slot now.
 *
 * Three things a caller must be able to tell apart are reported per call: a live prediction, a
 * timetable reprint (`basis`), and a gap, which is either a call that published nothing or one
 * that published only other departures' times (`reason`). This remains prediction matching, not
 * vehicle identification, and past evidence is never renewed.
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
  const snapBudget = options.snapBudgetMs ?? SNAP_BUDGET_MS;
  const chainCarry = options.chainCarryMs ?? CHAIN_CARRY_MS;
  /** Is a loss older than the moment the departure could possibly come back? */
  const expiredLoss = (at: number) => now - at > snapBudget || observedAt - at >= snapBudget;
  /*
   * Can this snapshot re-attach `time` at this call to the departure, given the snapshot in
   * which the call lost it? Only inside the snap budget: a row that comes back within a couple
   * of minutes of being dropped is the same bus being republished (or a failed read); a row
   * that comes back later is whichever departure now holds that slot.
   */
  const revivable = (lostAt: number) => !expiredLoss(lostAt);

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
  /*
   * What each call owes the departure.
   *
   * `snappedAt` is the snapshot in which a call that does publish predictions failed to hold
   * the departure's own time. `boundAt` is the moment the departure, on its own pace, is
   * expected to reach that call. Both are evidence ages measured on `observedAt`, never on
   * the clock, and both exist so that a later window full of other buses cannot be mistaken
   * for the followed one: once a call is this bus's *past* without this bus in it, the call
   * stays a gap instead of being refilled by whoever holds that slot now.
   */
  const snappedAt = new Map<number, number>(
    (previous?.snappedAt ?? []).filter(
      ([, at]) => Number.isFinite(at) && at >= observedAt - SNAP_BUDGET_LIMIT_MS,
    ),
  );
  const boundAt = new Map<number, number>(previous?.boundAt ?? []);
  let anchorSeenAt = previous?.anchorSeenAt ?? (previous ? Number.NEGATIVE_INFINITY : observedAt);
  const finish = () => ({
    stops: result,
    session: {
      anchorAtMs,
      anchorWindow,
      memory: [...memory.values()].filter((m) => m.atMs >= now - DEPARTURE_GRACE_MS),
      // A loss inside its budget still governs how the call may be re-attached; an older one
      // only matters while the call it belongs to is still remembered.
      snappedAt: [...snappedAt.entries()].filter(
        ([seq, at]) =>
          at >= observedAt - snapBudget ||
          (memory.has(seq) && at >= observedAt - SNAP_BUDGET_LIMIT_MS),
      ),
      boundAt: [...boundAt.entries()].filter(
        ([seq, at]) => at >= now - DEPARTURE_GRACE_MS && ordered.some((call) => call.seq === seq),
      ),
      anchorSeenAt,
      ...(departureInstanceId ? { departureInstanceId } : {}),
    },
  });
  const live = Number.isFinite(observedAt) && now - observedAt <= MINUTE;
  // Only current, unexpired predictions can answer a call. A clock tick cannot revive old data.
  const windows = ordered.map((s) =>
    live ? sorted(s.times).filter((t) => t >= now - DEPARTURE_GRACE_MS) : [],
  );
  /*
   * Whether a published time was live or a timetable time is the operator's own label, kept
   * per call: the same number may be live at one stop and a reprint at the next, because a
   * bus only becomes trackable once it departs.
   */
  const scheduledTimes = ordered.map((s) => new Set(s.scheduled ?? []));
  const basisOf = (index: number, time: number): FollowedStop["basis"] =>
    scheduledTimes[index]!.has(time) ? "scheduled" : "live";
  /** A gap says whether the call published nothing, or published none of this departure's. */
  const markGaps = () => {
    for (const [index, stop] of result.entries()) {
      if (stop.atMs !== null) continue;
      stop.reason = windows[index]!.length ? "unmatched" : "no-times";
    }
    return finish();
  };
  // An unusable invocation still reports gaps (never silence), and still reports the session.
  if (anchorIndex < 0 || !Number.isFinite(anchorAtMs) || !Number.isFinite(now)) return markGaps();
  /** The departure's own lost its call: remember when, unless the call is already past. */
  const lose = (index: number) => {
    const seq = ordered[index]!.seq;
    if (!snappedAt.has(seq)) snappedAt.set(seq, observedAt);
    return snappedAt.get(seq)!;
  };
  /** Where the departure was actually seen at the call it can no longer be read at. */
  const established = new Map<number, number>();

  /* ------------------------------------------------- where the chain starts -- */

  /*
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
      anchorSeenAt = observedAt;
      snappedAt.delete(anchorSeq);
    } else if (windows[anchorIndex]!.length && !revivable(lose(anchorIndex))) {
      /*
       * The tapped call is publishing and this departure is not in it, past the moment it
       * could come back. There is still one thing to read from a timetable: a first call's
       * published time is the origin departure, so it is this bus's own scheduled time and
       * every call behind it is reached after it. That is the schedule, not a seat-of-the-
       * pants match; the calls downstream are still matched and still dropped when missed.
       */
      if (strictRenew && anchorIndex === 0) {
        pivot = anchorIndex;
        pivotTime = anchorAtMs;
        anchorSeenAt = observedAt;
      }
    } else if (!windows[anchorIndex]!.length) {
      // An empty answer from this call is not evidence about the departure: it may be a
      // transient read failure, and the tap's own time remains the last thing the operator
      // said about it.
      if (observedAt - anchorSeenAt <= chainCarry && anchorIndex === 0 && strictRenew) {
        pivot = anchorIndex;
        pivotTime = anchorAtMs;
      }
    }
  }
  if (pivot < 0) {
    const seeds = [...memory.values()]
      .filter(
        (m) =>
          m.seq > anchorSeq &&
          m.atMs >= now - DEPARTURE_GRACE_MS &&
          observedAt - m.seenAt <= chainCarry,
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

  /* ------------------------------------------------------- the forward chain -- */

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
      basis: basisOf(index, time),
      ...(departureInstanceId ? { departureInstanceId } : {}),
    };
    memory.set(ordered[index]!.seq, {
      seq: ordered[index]!.seq,
      atMs: time,
      window: windows[index]!,
      seenAt: observedAt,
    });
    snappedAt.delete(ordered[index]!.seq);
    boundAt.delete(ordered[index]!.seq);
  };

  let gap: number | null = null;
  let resolvedAt = -1;
  /*
   * Is the queue's pace reading evidence, or just the least unlikely number in the window?
   *
   * A reading whose error is smaller than this call's own headway is the same bus: the segment
   * took about as long as the departure has been taking, so nothing has been substituted. A
   * reading that is a whole headway or more off is not a slow bus, it is the bus behind (or
   * ahead) — and at the middle call, where the chain has no previous pace to judge against,
   * there is no reading at all that could earn the slot.
   */
  const paceIsEvidence = (reading: ChainChoice, index: number, middle: boolean) => {
    const headway =
      index + 1 < windows.length && windows[index]!.length
        ? windows[index + 1]![0]! - windows[index]![0]!
        : Number.POSITIVE_INFINITY;
    return reading.score < headway && (middle ? reading.margin >= DECISIVE_PACE_MS : true);
  };

  /** The departure has passed this call without being published there. */
  const abandoned = (index: number, predicted: number | null) => {
    const known = boundAt.get(ordered[index]!.seq);
    const expected = predicted ?? known ?? null;
    if (expected !== null) return now > expected + snapBudget;
    // Without a pace there is no "when", so an old loss is the only clock there is.
    const lostAt = snappedAt.get(ordered[index]!.seq);
    return lostAt !== undefined && !revivable(lostAt);
  };

  if (pivot >= 0 && pivotTime !== null) {
    let window = windows[pivot]!;
    let index = window.indexOf(pivotTime);
    if (index < 0) index = 0;
    let previousWindow = window;
    resolvedAt = pivot;
    put(pivot, pivotTime, pivot === anchorIndex ? "anchor" : "inferred");
    for (let i = pivot + 1; i < ordered.length; i++) {
      const next = windows[i]!;
      if (!next.length) continue;
      const steps = i - resolvedAt;
      // A skipped call widens the elapsed time but not the expected one-segment pace.
      const predicted = gap === null ? null : window[index]! + gap * steps;
      const old = memory.get(ordered[i]!.seq);
      if (old && observedAt - old.seenAt <= chainCarry) {
        const refreshed = renew(old.atMs, old.window, next);
        if (refreshed !== null && refreshed >= window[index]!) {
          put(i, refreshed, "inferred");
          gap = (refreshed - window[index]!) / steps;
          previousWindow = window;
          window = next;
          index = next.indexOf(refreshed);
          resolvedAt = i;
          continue;
        }
        // A known call whose own continuity failed must not silently take another bus. The
        // operator may simply have republished it a moment later, which is the snap budget's
        // business, and only where the queue agrees with the number.
        const lostAt = lose(i);
        if (!established.has(ordered[i]!.seq)) established.set(ordered[i]!.seq, old.atMs);
        if (revivable(lostAt)) {
          const again = attachedCounterpart(window, next, index, true, true);
          const anchorTime = established.get(ordered[i]!.seq)!;
          /*
           * A row that comes back a headway later is the next departure at this call, not a
           * late reprint of this one: the budget is how long the disappearance may last, and
           * it is also how far the same bus's own time may have moved.
           */
          if (
            again !== null &&
            next[again]! >= window[index]! &&
            Math.abs(next[again]! - anchorTime) <= snapBudget
          ) {
            const time = next[again]!;
            put(i, time, "inferred");
            gap = (time - window[index]!) / steps;
            previousWindow = window;
            window = next;
            index = again;
            resolvedAt = i;
          }
        }
        continue;
      }
      if (snappedAt.has(ordered[i]!.seq) && !revivable(snappedAt.get(ordered[i]!.seq)!)) continue;
      if (abandoned(i, predicted)) continue;

      /*
       * Two readings of the same new call. The alignments say which published time can only be
       * this departure's; the queue position and the departure's own pace ask whether that is
       * plausible. They cross-check each other and either can veto the other.
       */
      let attached = attachedCounterpart(window, next, index, true);
      /* A forced counterpart far beyond the pace prediction is not this departure continuing its
       * pace — it is the remaining candidate after the tapped departure's own time went
       * unpublished at this call. With a pace reading it must stay inside the drift bound too. */
      if (attached !== null && predicted !== null) {
        if (Math.abs(next[attached]! - predicted) > driftLimitFor(window, index)) attached = null;
      }
      /*
       * With no pace yet — the first downstream call, where the chain has nothing to compare
       * against — the departure's own slot is the bound: a bus in a lower slot arrived after the
       * one behind this departure got there, which no route reports. A longer step is not
       * evidence by itself (a slow segment looks exactly like a substitution), so length is only
       * judged once the chain has a pace of its own.
       */
      if (attached !== null && predicted === null && attached < index) attached = null;

      /*
       * Nor can it be a time the departure's own earlier estimate says it cannot be that late
       * for. When the chain restarted from a carried call rather than from the tap, there is no
       * pace in this snapshot; the last bound recorded for this call is still the operator's
       * own earlier prediction, and a candidate a drift bound beyond it is another departure.
       */
      const bound = predicted ?? boundAt.get(ordered[i]!.seq) ?? null;
      if (
        attached !== null &&
        bound !== null &&
        Math.abs(next[attached]! - bound) > driftLimitFor(window, index)
      ) {
        attached = null;
      }
      const chain = continueChain(window, index, next, gap);
      let chosen: number | null = null;
      if (attached !== null) {
        /*
         * The middle call has no pace yet, so the queue's margin cannot be judged; but the
         * window must still put this departure in the same place. A timestamped feed reports
         * each bus separately, so both readings agree. A timetable reprints one minute for
         * every departure, which makes the by-time reading meaningless, and the queue — the
         * only evidence such a list carries — has to name the same minute.
         */
        if ((predicted === null || i === anchorIndex) && reprintsInPlace(previousWindow, next)) {
          const byQueue = attachedCounterpart(window, next, index, true, true);
          chosen = byQueue !== null && next[byQueue] === next[attached] ? next[attached]! : null;
        } else {
          chosen = next[attached]!;
        }
      } else if (
        chain !== null &&
        paceIsEvidence(chain, index, predicted === null || i === anchorIndex)
      ) {
        /*
         * The queue position is the reading the alignments left standing. It has to earn the
         * call, though: a reading whose error is a whole headway or more is not this bus
         * continuing its pace but the bus behind it, and a static timetable never drifts far
         * enough to reveal the mistake.
         */
        chosen = chain.time;
      }
      if (chosen === null) {
        // A call that publishes predictions but cannot be attached to this departure is a loss,
        // recorded now so the snap budget above is measured from the loss — and the departure's
        // expected arrival is kept, so a later snapshot reads the gap against the time the bus
        // should have been here rather than against the clock.
        lose(i);
        if (predicted !== null) boundAt.set(ordered[i]!.seq, predicted);
        else if (window[index] !== undefined) established.set(ordered[i]!.seq, window[index]!);
        continue;
      }
      put(i, chosen, "inferred");
      gap = (chosen - window[index]!) / steps;
      previousWindow = window;
      window = next;
      index = next.indexOf(chosen);
      resolvedAt = i;
    }
    /*
     * Calls the chain never reached are still on the departure's line: keep the time the
     * departure is expected there, so the next snapshot can tell a call it has not got to yet
     * from one it should already have passed.
     */
    for (let i = pivot + 1; gap !== null && i < ordered.length; i++) {
      if (boundAt.has(ordered[i]!.seq) || result[i]!.atMs !== null) continue;
      boundAt.set(ordered[i]!.seq, window[index]! + gap * (i - resolvedAt));
    }
    /*
     * A call the chain could not resolve on its own is still the same bus when exactly one of
     * its published times falls between the nearest resolved calls on either side. That is
     * elimination, not interpolation: the value is the operator's own timestamp.
     */
    for (let i = ordered.length - 1; i > pivot; i--) {
      if (result[i]!.atMs !== null || !windows[i]!.length) continue;
      const old = memory.get(ordered[i]!.seq);
      if (old && observedAt - old.seenAt <= chainCarry) continue;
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
      // A call this bus should already have reached, with no trace of it there, is a gap; a
      // remaining departure in that window is the next bus, and elimination would name it.
      if (abandoned(i, predicted)) continue;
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
        const forced = attachedCounterpart(reverseWindow, previousCall, reverseIndex, false);
        if (forced === null) continue;
        const time = previousCall[forced]!;
        if (time < now) break;
        put(i, time, "inferred");
        reverseWindow = previousCall;
        reverseIndex = forced;
      }
    }
  }
  return markGaps();
}
