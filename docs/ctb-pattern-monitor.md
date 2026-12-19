# Citybus runtime and pattern-resolution monitor

**Role:** maintained operating guide for the `Citybus pattern monitor` workflow. The workflow has
two independent jobs to do: a **routine live-ETA diagnostic** and a **GTFS revision/crosswalk QA
gate**. An unchanged GTFS revision skips only the second one. Code, workflow configuration, and
artifacts are authoritative; inventory numbers in this guide are not live counts.

## What runs, and when

| Part                      | Routine                                           | What it decides                                                                                       |
| ------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Cloudflare Worker         | `0 * * * *`, odd UTC hours at minute zero         | Dispatches `ctb-pattern-monitor.yml` and selects the next zero-based runtime shard                    |
| Live Citybus runtime scan | **Every dispatch**                                | Which actual duplicate ETA observations remain `ambiguous` or `unknown` after the production resolver |
| TD GTFS revision gate     | Every dispatch, but expensive work is conditional | Whether the feed revision requires a crosswalk refresh and focused tests                              |
| KMB runtime monitor       | Even UTC hours, separately                        | The analogous KMB scan; it does not share Citybus coverage or artifacts                               |

Six Citybus runtime shards rotate over twelve hours, so the target set is covered twice per UTC
day. This is routine polling, **not continuous streaming**. There is no GitHub `schedule:` trigger;
the Worker remains the repository's standing clock in `workers/api/src/scheduledJobs.ts`.

The Worker sends `runtime_shard` and `runtime_shards=6`. Optional `FEED_WATCH` KV retains probe
history for logs, but **cannot suppress a routine dispatch**. The durable GTFS baseline remains in
the Actions cache owned by the workflow.

## Live runtime scope

The implementation is split between:

- `packages/core/src/ctbRuntimeDuplicates.ts` — target selection, exact observation grouping, and
  final production-resolver outcomes;
- `workers/api/src/ctbRuntimeMonitor.ts` — bounded live stop/route ETA collection, retries,
  upstream timestamps, empty/partial coverage, and report construction;
- `scripts/run-ctb-runtime-monitor.mts` — the Actions/local entry point and JSON output.

For each selected bound with multiple Citybus catalogue patterns, the monitor queries a stop only
when that stop is published in at least two patterns. Citybus has no route-level ETA endpoint, so
these are real per-stop/per-route requests. A URL shared by both directions is coalesced within a
shard. Bounds are dealt deterministically across the rotating shards.

Citybus ETA rows do **not** carry a native pattern/variant ID. The monitor therefore does not copy
one feed row into every catalogue variant or claim that a catalogue row was observed. It retains
the actual rows and groups them only when all of these match:

1. route and direction;
2. operator-qualified stop ID;
3. exact ETA timestamp and arrival state;
4. data timestamp; and
5. remark text.

`seq` and destination are deliberately retained on each observation rather than used alone as a
grouping shortcut. At least two distinct actual observations must have different individual native
candidate sets. The combined observations are then passed as `alternatives` to the same
`resolveDeparture` implementation used by the app, which evaluates call sequence, destination,
native evidence, and applicable GTFS evidence together.

Only final `ambiguous` or `unknown` groups are reported. Resolved groups and single ETA rows with
multiple possible patterns are outside this duplicate-event monitor. GTFS supported, outside-window,
and not-applicable/unmapped evidence is explanatory, not an inclusion filter. Duplicate rows are
not proof that one physical bus generated them.

### Coverage and failure semantics

- `complete` means every requested query **in that shard** succeeded. It does not mean all Citybus
  routes or bounds were scanned in that run.
- `partial` means an ETA query/parse failed or incomplete catalogue call evidence limited target
  selection. Partial coverage must not be read as a complete zero-finding result. A catalogue-proven
  lack of shared stops is recorded as `out-of-scope`, not as an upstream failure.
- Successful responses with no rows for the targeted direction(s), rows without `seq`, returned row
  counts, and upstream generation-time ranges are recorded separately.
- A ten-minute scan deadline bounds outage behavior. Queries not attempted by then are counted as
  `skipped`, included in failed/partial coverage, and retained in the report instead of letting the
  Actions job simply be killed. In-flight requests retain their own shorter timeout/retry limits.
- Queries occur over a short crawl, not an atomic snapshot. The report retains the committed route
  index timestamp and earliest/latest upstream timestamps.
- The runtime scan uses the checked-out committed catalogue. A later GTFS refresh in the same
  workflow does not retroactively change that scan's input snapshot.

Incomplete runtime coverage fails the Actions run after artifacts are written. Unresolved findings
alone are diagnostic and do not fail the run. The existing deduplicated GitHub issue is specifically
for **GTFS resolution-gate failures**, not for every runtime finding.

## GTFS revision gate

The existing gate is unchanged in purpose. Every run re-reads the revision marker. If the revision
has not moved and `force_evaluate` is false, it skips the large GTFS download, crosswalk refresh,
and focused GTFS tests. A moved revision or `force_evaluate=true` runs those checks. Only a clean
GTFS evaluation advances the Actions-cache baseline.

This skip is independent of the runtime result: an unchanged revision can be a successful GTFS skip
while the live runtime shard completes, finds unresolved duplicates, or reports partial coverage.

## Results and retention

Each run writes a summary and uploads:

| Artifact                                 | Contents                                                                                                                                                                    | Retention |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `ctb-final-unresolved-patterns-<run-id>` | Complete runtime JSON for the shard: scope, query coverage, failures/skips, actual observation `seq`/destination/remark/candidate keys, final candidates, and GTFS evidence | 7 days    |
| `ctb-pattern-monitor-<run-id>`           | Compact structured run result and GTFS diagnostic text                                                                                                                      | 7 days    |
| `ctb-weekly-report`                      | Rolling seven-day JSON and Markdown with separate GTFS-run and compact runtime aggregates                                                                                   | 7 days    |

The weekly runtime state stores per-pattern totals rather than copying every raw event into every
later report. Counts are per-scan observations: the same unresolved ETA seen in multiple scans
contributes once to each scan. Complete event-level evidence remains in the per-run runtime
artifact. Runs are deduplicated by Actions run ID and entries outside seven days are removed.

## Run it manually

**Actions → Citybus pattern monitor → Run workflow** defaults to runtime shard `0` of `6`. Select
another zero-based shard to inspect a different portion of the target set. `force_evaluate` controls
only the GTFS gate; it does not enable or disable the runtime scan. `simulate_failure` tests the
GTFS issue-alert path.

For a live local diagnostic, with the network access and upstream-request caution described in
`data-sources.md`:

```bash
npm run monitor:ctb-runtime -- \
  --output /tmp/ctb-final-unresolved-patterns.json \
  --shard 0 --shards 6
```

Omitting shard options locally also selects shard `0` of `6`. A deliberate `--shards 1` scan covers
the full target set in one process, is substantially heavier, and can reach the ten-minute deadline;
any resulting skips are reported as partial. Tests use mocked responses and do not establish current
upstream availability or live duplicate frequency.

## Configuration and deployment

The Worker needs the existing `GITHUB_REPOSITORY`, `GITHUB_WORKFLOW_REF`, and secret
`GITHUB_DISPATCH_TOKEN` with Actions read/write permission on the repository. These are documented
in `wrangler.jsonc` and `docs/deployment.md`; no credential is stored in the workflow or reports.
`FEED_WATCH` KV is optional and is no longer a dispatch-suppression optimization.

After merging, the main-only deployment must update the Worker as well as the workflow. Until
`main` declares the new dispatch inputs, an older Worker/workflow combination can reject them with
HTTP 422. To test before merge, dispatch the branch manually from Actions rather than pointing a
production Worker at an unreviewed branch.

Confirm operations from:

1. **Worker Logs** — the odd-hour `feed-watch` line includes the runtime shard and dispatch result.
2. **Actions → Citybus pattern monitor** — the runtime step runs before the revision gate; an
   unchanged revision says **No GTFS evaluation**, not “no monitor run.”
3. **Artifacts** — inspect the full per-run runtime JSON and rolling seven-day report. A red run can
   mean incomplete runtime coverage or a GTFS gate failure; read the separate outcomes.

## Limits

This monitor does not provide continuous capture, durable browser-session history, every-operator
coverage, or a census of every unresolved single Citybus ETA. It covers only the selected rotating
multi-pattern/shared-stop duplicate-observation scope. No rider-specific local-follow session is
available, so the report is a resolver-level diagnostic rather than a browser-session replay.
Missing upstream data remains unknown, and a scheduled GTFS result is not evidence of a live
vehicle's identity.
