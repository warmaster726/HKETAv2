/**
 * Cheap change detection for the Transport Department (TD) headway GTFS feed.
 *
 * The Citybus GTFS pattern gate needs the whole feed: `stop_times.txt` alone is roughly
 * 51 MB in the `2026-11-18` revision, and the builder parses every candidate trip before
 * it can say whether a catalogue pattern still resolves. That work belongs on a runner,
 * not at the edge. What *is* cheap is asking the feed whether it changed: the publisher
 * ships a single-row `DATA_LAST_UPDATED_DATE.csv` beside the tables, so one small request
 * answers "is there anything new to evaluate?" without downloading a byte of `stop_times`.
 *
 * This module holds only the pure rules — how to read that date, where to ask for it, and
 * what to do about the answer. The Worker supplies the clock, the store and the fetch, so
 * the rules can be tested without a network and without Cloudflare.
 *
 * A revision date is **day-granular**: two refreshes on the same day are indistinguishable
 * by this probe. That is a limit of the publisher's metadata, not of this code, and it is
 * why the probe is a *trigger* and never a claim that the feed content changed.
 */

/** The TD English headway GTFS base URL, shared by every builder that reads this feed. */
export const TD_HEADWAY_GTFS_BASE = "https://static.data.gov.hk/td/pt-headway-en";

/** The one-file revision marker. Its body is a CSV whose only data row carries the date. */
export const TD_FEED_REVISION_FILE = "DATA_LAST_UPDATED_DATE.csv";

/**
 * A revision stamp as the feed publishes it: an ISO date with day granularity.
 *
 * Anything else — an HTML error page, an empty body, a rewritten schema — is `null`, which
 * callers must treat as *unknown*, not as "no change" and not as a date.
 */
export function parseFeedRevisionDate(text: string | null | undefined): string | null {
  const match = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text ?? "");
  if (!match?.[1]) return null;
  // Reject impossible dates that still match the shape, e.g. 2026-13-45.
  const parsed = new Date(`${match[1]}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== match[1]) return null;
  return match[1];
}

/** Absolute URL of the revision marker for a feed base (defaults to the TD English feed). */
export function feedRevisionUrl(base: string = TD_HEADWAY_GTFS_BASE): string {
  let end = base.length;
  while (base[end - 1] === "/") end -= 1;
  return `${base.slice(0, end)}/${TD_FEED_REVISION_FILE}`;
}

/**
 * What the probe concluded this cycle.
 *
 * `first-observation` is deliberately distinct from `changed`: recording a baseline for the
 * first time is not evidence that the feed moved, and an operator reading the log or the
 * monitor issue should not be told that it did.
 */
export type FeedRevisionOutcome =
  "changed" | "first-observation" | "unchanged" | "older-revision" | "unreadable" | "unreachable";

export interface FeedRevisionDecision {
  outcome: FeedRevisionOutcome;
  /** The revision the feed reports now, when one could be read. */
  revision: string | null;
  /** The revision from the previous observation, when one was stored. */
  previous: string | null;
  /** Whether a full evaluation should run for this outcome. */
  dispatch: boolean;
  /** One sentence for the run log. Never used as user-facing copy. */
  reason: string;
}

/**
 * Decide whether a full pattern evaluation is warranted.
 *
 * A date that moves *backwards* is not a reason to re-evaluate: it means the mirror served an
 * older copy (a cache, a rollback, or a partially updated origin), and re-running would either
 * reproduce the previous result or, worse, attach an older timetable to the catalogue. The
 * stored baseline is kept so the next forward move is still detected.
 */
export function decideFeedRevision(
  previous: string | null,
  current: string | null,
): FeedRevisionDecision {
  if (current === null) {
    return {
      outcome: "unreadable",
      revision: null,
      previous,
      dispatch: false,
      reason: "The revision marker could not be read as an ISO date; treating the feed as unknown.",
    };
  }
  if (previous === null) {
    return {
      outcome: "first-observation",
      revision: current,
      previous: null,
      dispatch: true,
      reason: `No stored baseline; recording ${current} and evaluating once.`,
    };
  }
  if (current === previous) {
    return {
      outcome: "unchanged",
      revision: current,
      previous,
      dispatch: false,
      reason: `Revision ${current} is already the one last evaluated.`,
    };
  }
  if (current < previous) {
    return {
      outcome: "older-revision",
      revision: current,
      previous,
      dispatch: false,
      reason: `Revision moved backwards from ${previous} to ${current}; keeping the baseline and not evaluating.`,
    };
  }
  return {
    outcome: "changed",
    revision: current,
    previous,
    dispatch: true,
    reason: `Revision moved from ${previous} to ${current}.`,
  };
}

/** The persisted probe state. Stored as one JSON value so it is read and written together. */
export interface FeedWatchState {
  /** The last revision a full evaluation was started for. */
  lastEvaluatedRevision: string | null;
  /** When that evaluation was dispatched, ISO 8601. */
  lastDispatchedAt: string | null;
  /** The most recent probe result, whether or not it dispatched. */
  lastProbe: { at: string; outcome: FeedRevisionOutcome; revision: string | null } | null;
}

/** An empty state, used when the store has nothing (first run, or a fresh account). */
export function emptyFeedWatchState(): FeedWatchState {
  return { lastEvaluatedRevision: null, lastDispatchedAt: null, lastProbe: null };
}

/**
 * Read state defensively.
 *
 * A missing, unparsable or partially written value must degrade to "no baseline" rather than
 * throwing inside a scheduled handler: a monitoring trigger that dies silently is worse than
 * one that re-evaluates once.
 */
export function parseFeedWatchState(raw: string | null | undefined): FeedWatchState {
  if (!raw) return emptyFeedWatchState();
  try {
    const value = JSON.parse(raw) as Partial<FeedWatchState>;
    const revision =
      typeof value.lastEvaluatedRevision === "string" ? value.lastEvaluatedRevision : null;
    const probe = value.lastProbe;
    return {
      lastEvaluatedRevision: revision,
      lastDispatchedAt: typeof value.lastDispatchedAt === "string" ? value.lastDispatchedAt : null,
      lastProbe:
        probe && typeof probe.at === "string" && typeof probe.outcome === "string"
          ? {
              at: probe.at,
              outcome: probe.outcome,
              revision: typeof probe.revision === "string" ? probe.revision : null,
            }
          : null,
    };
  } catch {
    return emptyFeedWatchState();
  }
}

/** Minute-resolution floor for dispatches, so a manual poke cannot start a dispatch storm. */
export const MIN_DISPATCH_INTERVAL_MS = 10 * 60 * 1000;

/** Whether a dispatch is allowed now, given the last one. */
export function dispatchAllowed(lastDispatchedAt: string | null, now: Date): boolean {
  if (!lastDispatchedAt) return true;
  const previous = Date.parse(lastDispatchedAt);
  if (Number.isNaN(previous)) return true;
  return now.getTime() - previous >= MIN_DISPATCH_INTERVAL_MS;
}
