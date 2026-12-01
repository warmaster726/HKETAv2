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
 * That is one request for a one-row CSV. When the answer is yes, it asks GitHub to start the
 * `Citybus pattern monitor` workflow, which already knows how to refresh, evaluate and report.
 * Everything else in the cycle is a log line and one small KV write.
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
  /** Workflow file name. Defaults to the Citybus monitor so a missing variable is still correct. */
  GITHUB_WORKFLOW_FILE?: string;
  /** Branch the workflow is dispatched from. The gate reads data from the checked-out ref. */
  GITHUB_WORKFLOW_REF?: string;
  /** Override the feed base. Exists for tests and for a future TD host move. */
  TD_GTFS_BASE?: string;
}

/** The KV key. One key, so a read and a write are always of a complete state. */
const STATE_KEY = "td-headway-revision";

const DEFAULT_WORKFLOW_FILE = "ctb-pattern-monitor.yml";
const DEFAULT_WORKFLOW_REF = "main";

/** Bounds the revision probe: it is a one-row file, and the cycle budget is short. */
const PROBE_TIMEOUT_MS = 8_000;

export interface FeedTriggerResult {
  outcome: string;
  dispatch: boolean;
  revision: string | null;
  previous: string | null;
  reason: string;
}

async function readRevision(env: FeedTriggerEnv): Promise<{text: string | null; error: string | null}> {
  const url = feedRevisionUrl(env.TD_GTFS_BASE);
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: {accept: "text/plain", "user-agent": "hketa-feed-watch/0.1"},
      // The whole point is to notice a change; an edge cache would defeat it.
      cf: {cacheTtl: 0, cacheEverything: false},
    } as RequestInit);
    if (!response.ok) return {text: null, error: `HTTP ${response.status}`};
    return {text: await response.text(), error: null};
  } catch (error) {
    return {text: null, error: error instanceof Error ? error.message : String(error)};
  }
}

async function dispatchWorkflow(
  env: FeedTriggerEnv,
  revision: string,
  now: Date,
): Promise<{ok: boolean; reason: string}> {
  const repository = env.GITHUB_REPOSITORY?.trim();
  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!repository) return {ok: false, reason: "GITHUB_REPOSITORY is not configured."};
  if (!token) return {ok: false, reason: "GITHUB_DISPATCH_TOKEN is not configured."};
  const workflow = env.GITHUB_WORKFLOW_FILE?.trim() || DEFAULT_WORKFLOW_FILE;
  const ref = env.GITHUB_WORKFLOW_REF?.trim() || DEFAULT_WORKFLOW_REF;

  const url = `https://api.github.com/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  try {
    const response = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "user-agent": "hketa-feed-watch/0.1",
        "x-github-api-version": "2022-11-28",
      },
      // `revision` is informational on the run; the gate re-reads the feed itself and must not
      // trust a value that arrived from outside its own checkout.
      body: JSON.stringify({
        ref,
        inputs: {trigger: "feed-revision", revision, requested_at: now.toISOString()},
      }),
    });
    if (response.status === 204) return {ok: true, reason: `Dispatched ${workflow} on ${ref}.`};
    const body = (await response.text()).slice(0, 300);
    return {ok: false, reason: `GitHub refused the dispatch (HTTP ${response.status}): ${body}`};
  } catch (error) {
    return {ok: false, reason: `Dispatch request failed: ${error instanceof Error ? error.message : String(error)}`};
  }
}

/**
 * One scheduled cycle. Never throws: a monitor that dies leaves a schedule running blind, so
 * every branch ends in a logged result.
 */
export async function runFeedWatch(env: FeedTriggerEnv, now: Date = new Date()): Promise<FeedTriggerResult> {
  // KV is optional. The evaluation's durable baseline lives in a GitHub Actions cache entry, so
  // the Worker only needs somewhere to avoid dispatching twice for one revision. With no binding
  // it cannot remember anything, and dispatching blind would start a run every two hours — worse
  // than the cron this replaced — so it probes, logs, and sends nothing.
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

  const {text, error} = await readRevision(env);
  const revision = parseFeedRevisionDate(text);

  if (!store) {
    return {
      outcome: revision ? "store-missing" : "unreachable",
      dispatch: false,
      revision,
      previous: null,
      reason: revision
        ? `Feed revision ${revision} read. FEED_WATCH is not bound, so this cycle cannot tell whether ` +
          "the revision is already being evaluated and deliberately dispatches nothing. " +
          "Bind the namespace, or rely on the workflow's own revision gate."
        : `Feed revision unreadable (${error ?? "no date in response"}); FEED_WATCH is not bound.`,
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
    lastProbe: {at: now.toISOString(), outcome: decision.outcome, revision},
  };
  try {
    await store.put(STATE_KEY, JSON.stringify(next));
  } catch (error) {
    reason = `${reason} State write failed: ${error instanceof Error ? error.message : String(error)}`;
  }

  return {outcome: decision.outcome, dispatch, revision, previous: state.lastEvaluatedRevision, reason};
}
