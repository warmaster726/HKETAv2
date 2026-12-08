#!/usr/bin/env node
/**
 * Revision gate and recorder for the Citybus pattern monitor.
 *
 * Two subcommands, because the two moments are different:
 *
 *   gate     Probe the feed, compare with the cached baseline, and set `should_evaluate`.
 *            Nothing is recorded: an evaluation that fails must be retried next trigger.
 *   record   Advance the baseline. The workflow calls this only after a clean evaluation, and
 *            Actions saves the cache entry only when it ran.
 *
 * Both run inside the workflow. The state file lives at `.cache/feed-watch/state.json` and is
 * restored and saved by `actions/cache`, so the durable baseline is a cache entry rather than a
 * Cloudflare KV namespace. See `scripts/lib/feed-revision.mts` for why.
 *
 * Exit code is 0 for every decided outcome; "nothing changed" is a successful skip, not a failure.
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { decideFeedRevisionForRun, recordEvaluatedRevision } from "./lib/feed-revision.mts";

const statePath = process.env.FEED_WATCH_STATE_PATH ?? join(".cache", "feed-watch", "state.json");
const command = process.argv[2] ?? "gate";
const feedBase = process.env.TD_GTFS_BASE;

function emit(pairs: Record<string, string>): void {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) return;
  for (const [key, value] of Object.entries(pairs)) appendFileSync(output, `${key}=${value}\n`);
}

if (command === "gate") {
  const result = await decideFeedRevisionForRun(feedBase ? { feedBase } : {}, statePath);
  emit({ should_evaluate: String(result.evaluate), revision: result.revision ?? "" });
  console.log(
    `feed-revision-gate: outcome=${result.outcome} revision=${result.revision ?? "unknown"} ` +
      `previous=${result.previous ?? "none"} should_evaluate=${result.evaluate}`,
  );
  console.log(`feed-revision-gate: ${result.reason}`);
} else if (command === "record") {
  const revision = process.argv[3] ?? process.env.FEED_WATCH_REVISION ?? "";
  if (!revision) {
    console.error("feed-revision-record: no revision supplied; baseline left unchanged.");
    process.exitCode = 1;
  } else {
    const state = recordEvaluatedRevision(statePath, revision);
    console.log(
      `feed-revision-record: evaluated revision ${state.lastEvaluatedRevision} recorded ` +
        `(probe ${state.lastProbe?.outcome ?? "unknown"}).`,
    );
  }
} else {
  console.error(`feed-revision: unknown command "${command}" (expected "gate" or "record")`);
  process.exitCode = 1;
}
