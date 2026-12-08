/**
 * Durable feed-revision decisions for the Citybus pattern gate.
 *
 * The Worker probes the TD revision marker often; the evaluation is expensive, so something has
 * to remember the last revision that was actually evaluated. The first implementation kept that
 * in a Cloudflare KV namespace. KV worked, but it cost more than it was worth:
 *
 *   - a namespace to create and an id in committed config that makes `wrangler deploy` fail
 *     until it exists;
 *   - a second account (Cloudflare) that a deployment author had to know about;
 *   - state living outside the repository that audits it, invisible in review.
 *
 * The decision itself only needs *some* durable store, and the evaluation already has one:
 * GitHub Actions. This module is the store-independent half — read the cached baseline, probe the
 * marker, decide, and write the new state back — driven by an injected fetch and file paths so it
 * runs under `wrangler dev`, in the workflow, and in tests with no network and no Cloudflare.
 *
 * `packages/core/src/feedRevision.ts` still owns the decision table. Nothing here duplicates it.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  decideFeedRevision,
  emptyFeedWatchState,
  feedRevisionUrl,
  parseFeedRevisionDate,
  parseFeedWatchState,
  type FeedRevisionOutcome,
  type FeedWatchState,
} from "../../packages/core/src/feedRevision.js";

export interface FeedRevisionRequest {
  /** Appended to the workflow URL when set; used only to keep the baseline fresh there. */
  callbackUrl?: string;
  /** GitHub token for the callback. Optional: a missing token is a logged no-op, not a failure. */
  callbackToken?: string;
  /** Override the feed base. */
  feedBase?: string;
}

export interface FeedRevisionResult {
  outcome: FeedRevisionOutcome;
  revision: string | null;
  previous: string | null;
  /** Whether the expensive evaluation should run for this outcome. */
  evaluate: boolean;
  reason: string;
}

const PROBE_TIMEOUT_MS = 8_000;

/** Read the cached state file. A missing or unreadable file means "no baseline", never an error. */
export function loadFeedWatchState(path: string): FeedWatchState {
  if (!existsSync(path)) return emptyFeedWatchState();
  try {
    return parseFeedWatchState(readFileSync(path, "utf8"));
  } catch {
    return emptyFeedWatchState();
  }
}

/** Write state atomically enough for a single-writer cache: one write, no partial JSON. */
export function saveFeedWatchState(path: string, state: FeedWatchState): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state)}\n`);
}

async function probeRevision(
  feedBase?: string,
): Promise<{ text: string | null; error: string | null }> {
  try {
    const response = await fetch(feedRevisionUrl(feedBase), {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: { accept: "text/plain", "user-agent": "hketa-feed-watch/0.1" },
    });
    if (!response.ok) return { text: null, error: `HTTP ${response.status}` };
    return { text: await response.text(), error: null };
  } catch (error) {
    return { text: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Probe, decide, and record only the probe.
 *
 * The evaluated revision is **not** advanced here. An evaluation that dies — a failed refresh, a
 * broken test — must be retried on the next trigger, and advancing first would mark it done and
 * leave the gate silently unmonitored until the feed happened to move again. The caller advances
 * the baseline with `recordEvaluatedRevision` after a clean evaluation, and the cached state file
 * is saved only from that path.
 */
export async function decideFeedRevisionForRun(
  request: FeedRevisionRequest,
  statePath: string,
  now: Date = new Date(),
): Promise<FeedRevisionResult> {
  const state = loadFeedWatchState(statePath);
  const { text, error } = await probeRevision(request.feedBase);
  const revision = parseFeedRevisionDate(text);
  const decision = decideFeedRevision(state.lastEvaluatedRevision, revision);

  let reason = decision.reason;
  if (error && decision.outcome === "unreadable") reason = `${reason} Probe error: ${error}.`;

  try {
    saveFeedWatchState(statePath, {
      lastEvaluatedRevision: state.lastEvaluatedRevision,
      lastDispatchedAt: state.lastDispatchedAt,
      lastProbe: { at: now.toISOString(), outcome: decision.outcome, revision },
    });
  } catch (saveError) {
    reason = `${reason} State write failed: ${saveError instanceof Error ? saveError.message : String(saveError)}`;
  }

  return {
    outcome: decision.outcome,
    revision,
    previous: state.lastEvaluatedRevision,
    evaluate: decision.dispatch,
    reason,
  };
}

/**
 * Mark a revision as evaluated. Called only after the evaluation finished cleanly.
 *
 * Safe to call twice: the cache entry is replaced, and an older revision never overwrites a newer
 * baseline (which can happen if an overlapping run finishes late).
 */
export function recordEvaluatedRevision(
  statePath: string,
  revision: string | null,
  now: Date = new Date(),
): FeedWatchState {
  const state = loadFeedWatchState(statePath);
  if (!revision) return state;
  if (state.lastEvaluatedRevision && revision < state.lastEvaluatedRevision) return state;
  const next: FeedWatchState = {
    lastEvaluatedRevision: revision,
    lastDispatchedAt: now.toISOString(),
    lastProbe: { at: now.toISOString(), outcome: "changed", revision },
  };
  saveFeedWatchState(statePath, next);
  return next;
}

/**
 * Optional: tell the deployed Worker the revision this run evaluated, so its dashboard log stops
 * reporting a stale value. The Worker's schedule no longer gates anything, so this is housekeeping
 * and must never fail the run.
 */
async function notifyCallback(
  request: FeedRevisionRequest,
  revision: string | null,
  now: Date,
): Promise<void> {
  if (!request.callbackUrl || !request.callbackToken) return;
  try {
    await fetch(request.callbackUrl, {
      method: "POST",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${request.callbackToken}`,
        "content-type": "application/json",
        "user-agent": "hketa-feed-watch/0.1",
      },
      body: JSON.stringify({ revision, at: now.toISOString() }),
    });
  } catch {
    // Deliberately ignored: the cache is the source of truth.
  }
}
