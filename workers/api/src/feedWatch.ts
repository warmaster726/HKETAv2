/**
 * Feed-change trigger for the Citybus pattern gate.
 *
 * The full Citybus GTFS-to-catalogue evaluation is a Node job: it downloads the TD English
 * headway feed (about 51 MB of `stop_times.txt` in the `2026-11-18` revision), parses it, and
 * re-runs the crosswalk builder and its tests. Cloudflare gives a Worker 30 s of CPU, a much
 * smaller measurement window than that job needs, and it needs the repository's tests, which
 * are not in the deployed bundle. So the Worker does not evaluate anything here.
 *
 * What it does is ask the cheap question on a schedule: *has the feed's revision changed?*
 * That is one request for a one-row CSV. On the default deployment it dispatches the
 * `Citybus pattern monitor` workflow each odd-hour cycle; the workflow's Actions-cache revision
 * gate decides whether the expensive refresh and evaluation are needed. An optional KV binding
 * lets the Worker suppress dispatches for unchanged revisions before starting a workflow run.
 *
 * This handler runs before the region gate by construction — a scheduled event has no request
 * and no visitor country — so it never inherits the Hong Kong-only rule that guards the app.
 *
 * Both bindings are optional. Without them the cycle refuses to dispatch rather than guessing
 * a repository or silently doing nothing; `reason` always says which.
 */
import {
  decideFeedRevision,
  dispatchAllowed,
  feedRevisionUrl,
  parseFeedRevisionDate,
  parseFeedWatchState,
  type FeedWatchState,
} from "../../../packages/core/src/feedRevision.js";
import { dispatchWorkflow as dispatchGithubWorkflow } from "./scheduledJobs.js";

/** Everything the trigger reads from the environment. Each field is optional by design. */
export interface FeedTriggerEnv {
  /** KV namespace holding the last-observed revision. Namespace `FEED_WATCH` in wrangler.jsonc. */
  FEED_WATCH?: {
    get: (key: string) => Promise<string | null>;
    put: (key: string, value: string) => Promise<void>;
  };
  /** Owner/repository whose workflow should be dispatched, e.g. `warmaster726/HKETAv2`. */
  GITHUB_REPOSITORY?: string;
  /** Fine-grained token with Actions:write on that repository, and nothing else. */
  GITHUB_DISPATCH_TOKEN?: string;
  /** Branch the workflow is dispatched from. The gate reads data from the checked-out ref. */
  GITHUB_WORKFLOW_REF?: string;
  /** Override the feed base. Exists for tests and for a future TD host move. */
  TD_GTFS_BASE?: string;
}

/** The KV key. One key, so a read and a write are always of a complete state. */
const STATE_KEY = "td-headway-revision";

const DEFAULT_WORKFLOW_FILE = "ctb-pattern-monitor.yml";

/** Bounds the revision probe: it is a one-row file, and the cycle budget is short. */
const PROBE_TIMEOUT_MS = 8_000;

export interface FeedTriggerResult {
  outcome: string;
  dispatch: boolean;
  revision: string | null;
  previous: string | null;
  reason: string;
}

async function readRevision(
  env: FeedTriggerEnv,
): Promise<{ text: string | null; error: string | null }> {
  const url = feedRevisionUrl(env.TD_GTFS_BASE);
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: { accept: "text/plain", "user-agent": "hketa-feed-watch/0.1" },
      // The whole point is to notice a change; an edge cache would defeat it.
      cf: { cacheTtl: 0, cacheEverything: false },
    } as RequestInit);
    if (!response.ok) return { text: null, error: `HTTP ${response.status}` };
    return { text: await response.text(), error: null };
  } catch (error) {
    return { text: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Ask GitHub to run the Citybus evaluation.
 *
 * The request itself is `scheduledJobs.dispatchWorkflow`, the same function the weekly jobs use:
 * one place builds the URL, the bearer header and the body, so a change to the API version or the
 * ref handling cannot drift between the two schedules.
 */
async function dispatchWorkflow(
  env: FeedTriggerEnv,
  revision: string,
  now: Date,
): Promise<{ ok: boolean; reason: string }> {
  // `revision` is informational on the run; the gate re-reads the feed itself and must not
  // trust a value that arrived from outside its own checkout.
  return dispatchGithubWorkflow(env, DEFAULT_WORKFLOW_FILE, {
    trigger: "feed-revision",
    revision,
    requested_at: now.toISOString(),
  });
}

/**
 * One scheduled cycle. Never throws: a monitor that dies leaves a schedule running blind, so
 * every branch ends in a logged result.
 */
export async function runFeedWatch(
  env: FeedTriggerEnv,
  now: Date = new Date(),
): Promise<FeedTriggerResult> {
  // KV is optional. The evaluation's durable baseline lives in a GitHub Actions cache entry, so
  // the workflow itself can skip unchanged revisions. A bound KV store lets the Worker avoid
  // starting those short no-op workflow runs; without it, every scheduled odd-hour cycle dispatches.
  const store = env.FEED_WATCH;

  let stored: string | null = null;
  if (store) {
    try {
      stored = await store.get(STATE_KEY);
    } catch {
      // A store read failure is not a reason to skip the probe; it only means no baseline here.
      stored = null;
    }
  }
  const state: FeedWatchState = parseFeedWatchState(stored);

  const { text, error } = await readRevision(env);
  const revision = parseFeedRevisionDate(text);

  if (!store) {
    // KV is an optional dispatch-deduplication optimization, not a prerequisite for the schedule.
    // The workflow has its own durable revision gate in the Actions cache, so dispatch each odd-hour
    // cycle and let that gate skip unchanged feeds. This keeps the monitor alive in the default
    // configuration without making the expensive evaluation run every two hours.
    const sent = await dispatchWorkflow(env, revision ?? "", now);
    const observed = revision
      ? `Observed feed revision ${revision}.`
      : `The revision marker was unreadable (${error ?? "no date in response"}); the workflow will probe it independently.`;
    return {
      outcome: sent.ok ? "scheduled" : "dispatch-failed",
      dispatch: sent.ok,
      revision,
      previous: null,
      reason:
        `${observed} FEED_WATCH is not bound; dispatching this cycle and relying on the workflow's ` +
        `cached revision gate to skip unchanged feeds. ${sent.reason}`,
    };
  }

  const decision = decideFeedRevision(state.lastEvaluatedRevision, revision);

  let dispatch = false;
  let reason = decision.reason;

  if (decision.dispatch) {
    if (!dispatchAllowed(state.lastDispatchedAt, now)) {
      reason = `${decision.reason} Dispatch suppressed: the previous dispatch was less than the minimum interval ago.`;
    } else {
      const sent = await dispatchWorkflow(env, revision as string, now);
      dispatch = sent.ok;
      reason = `${decision.reason} ${sent.reason}`;
    }
  } else if (error && decision.outcome === "unreadable") {
    reason = `${decision.reason} Probe error: ${error}.`;
  }

  const next: FeedWatchState = {
    // Only a dispatched revision advances the baseline. A failed dispatch must be retried on the
    // next cycle, otherwise one transient GitHub error would park the gate until the feed moves again.
    lastEvaluatedRevision: dispatch ? revision : state.lastEvaluatedRevision,
    lastDispatchedAt: dispatch ? now.toISOString() : state.lastDispatchedAt,
    lastProbe: { at: now.toISOString(), outcome: decision.outcome, revision },
  };
  try {
    await store.put(STATE_KEY, JSON.stringify(next));
  } catch (error) {
    reason = `${reason} State write failed: ${error instanceof Error ? error.message : String(error)}`;
  }

  return {
    outcome: decision.outcome,
    dispatch,
    revision,
    previous: state.lastEvaluatedRevision,
    reason,
  };
}
