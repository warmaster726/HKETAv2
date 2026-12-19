/**
 * Routine trigger for the Citybus pattern monitor.
 *
 * Every odd-hour cycle dispatches the workflow for a bounded live-ETA runtime shard. The same
 * cycle cheaply probes the TD GTFS revision marker; the workflow's own Actions-cache gate decides
 * whether the expensive crosswalk refresh and tests are needed. Optional KV retains probe state
 * for observability, but must never suppress the routine runtime dispatch when a revision is
 * unchanged.
 *
 * The full GTFS evaluation remains a Node job: it downloads and parses a large feed and runs
 * repository tests, so it does not run in the Worker. This handler runs before the region gate by
 * construction — a scheduled event has no request and no visitor country.
 *
 * GitHub repository/dispatch bindings are optional by configuration, not by silently guessing a
 * destination. Without them the cycle refuses to dispatch and `reason` says which value is absent.
 */
import {
  decideFeedRevision,
  feedRevisionUrl,
  parseFeedRevisionDate,
  parseFeedWatchState,
  type FeedWatchState,
} from "../../../packages/core/src/feedRevision.js";
import { dispatchWorkflow as dispatchGithubWorkflow } from "./scheduledJobs.js";

/** Everything the trigger reads from the environment. Each field is optional by design. */
export interface FeedTriggerEnv {
  /** Optional KV namespace holding the last revision for which evaluation was started. */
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
/** Six odd-hour slots cover the target bounds over twelve hours, twice per UTC day. */
export const CTB_RUNTIME_SHARDS = 6;

/** Bounds the revision probe: it is a one-row file, and the cycle budget is short. */
const PROBE_TIMEOUT_MS = 8_000;

export interface FeedTriggerResult {
  outcome: string;
  dispatch: boolean;
  revision: string | null;
  previous: string | null;
  reason: string;
}

/** Deterministic zero-based shard for the two-hourly odd-UTC-hour routine. */
export function ctbRuntimeShard(at: Date, shards = CTB_RUNTIME_SHARDS): number {
  if (!(at instanceof Date) || !Number.isFinite(at.getTime())) {
    throw new TypeError("A valid Date is required to select a Citybus runtime shard");
  }
  if (!Number.isInteger(shards) || shards < 1) throw new Error("shards must be a positive integer");
  return Math.floor(at.getUTCHours() / 2) % shards;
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

/** Ask GitHub to run both the routine runtime shard and the independent revision gate. */
async function dispatchWorkflow(
  env: FeedTriggerEnv,
  revision: string,
  now: Date,
  trigger: "feed-revision" | "runtime-schedule",
): Promise<{ ok: boolean; reason: string }> {
  // The revision is informational on the run; the gate re-reads the feed itself and must not
  // trust a value that arrived from outside its own checkout.
  const shard = ctbRuntimeShard(now);
  return dispatchGithubWorkflow(env, DEFAULT_WORKFLOW_FILE, {
    trigger,
    revision,
    requested_at: now.toISOString(),
    runtime_shard: String(shard),
    runtime_shards: String(CTB_RUNTIME_SHARDS),
  });
}

/**
 * One scheduled cycle. Never throws: a monitor that dies leaves a schedule running blind, so
 * every branch ends in a logged result. KV can describe revision state but cannot skip runtime.
 */
export async function runFeedWatch(
  env: FeedTriggerEnv,
  now: Date = new Date(),
): Promise<FeedTriggerResult> {
  const store = env.FEED_WATCH;
  let stored: string | null = null;
  if (store) {
    try {
      stored = await store.get(STATE_KEY);
    } catch {
      // A store read failure is not a reason to skip the probe or routine runtime dispatch.
      stored = null;
    }
  }
  const state: FeedWatchState = parseFeedWatchState(stored);
  const { text, error } = await readRevision(env);
  const revision = parseFeedRevisionDate(text);
  const decision = store ? decideFeedRevision(state.lastEvaluatedRevision, revision) : null;
  const evaluationRequested = !store || Boolean(decision?.dispatch);
  const trigger = evaluationRequested ? "feed-revision" : "runtime-schedule";
  const sent = await dispatchWorkflow(env, revision ?? "", now, trigger);
  const shard = ctbRuntimeShard(now);
  const outcome = sent.ok ? (decision?.outcome ?? "scheduled") : "dispatch-failed";

  if (!store) {
    const observed = revision
      ? `Observed feed revision ${revision}.`
      : `The revision marker was unreadable (${error ?? "no date in response"}); the workflow will probe it independently.`;
    return {
      outcome,
      dispatch: sent.ok,
      revision,
      previous: null,
      reason:
        `${observed} Routine runtime shard ${shard}/${CTB_RUNTIME_SHARDS} is requested every cycle; ` +
        `FEED_WATCH is not bound and the workflow's cached revision gate controls GTFS evaluation. ${sent.reason}`,
    };
  }

  let reason = decision!.reason;
  if (error && decision!.outcome === "unreadable") reason += ` Probe error: ${error}.`;
  reason += decision!.dispatch
    ? ` Routine runtime shard ${shard}/${CTB_RUNTIME_SHARDS} is included with the revision dispatch.`
    : ` Routine runtime shard ${shard}/${CTB_RUNTIME_SHARDS} is still dispatched; only the GTFS evaluation is gated.`;
  reason += ` ${sent.reason}`;

  const evaluationStarted = sent.ok && Boolean(decision!.dispatch);
  const next: FeedWatchState = {
    // Runtime-only dispatches never advance the revision baseline. A failed evaluation dispatch
    // is retried on the next cycle instead of waiting for another feed move.
    lastEvaluatedRevision: evaluationStarted ? revision : state.lastEvaluatedRevision,
    lastDispatchedAt: evaluationStarted ? now.toISOString() : state.lastDispatchedAt,
    lastProbe: { at: now.toISOString(), outcome: decision!.outcome, revision },
  };
  try {
    await store.put(STATE_KEY, JSON.stringify(next));
  } catch (error) {
    reason += ` State write failed: ${error instanceof Error ? error.message : String(error)}`;
  }

  return {
    outcome,
    dispatch: sent.ok,
    revision,
    previous: state.lastEvaluatedRevision,
    reason,
  };
}
