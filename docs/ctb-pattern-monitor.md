# Citybus pattern-resolution monitor

The `Citybus pattern monitor` workflow (`.github/workflows/ctb-pattern-monitor.yml`) is a blocking QA gate for Citybus GTFS-to-catalogue crosswalk regressions.

## When it runs

The gate has no GitHub `schedule:` trigger. Scheduled evaluations are started by the **Cloudflare Worker feed watch** in [`workers/api/src/feedWatch.ts`](../workers/api/src/feedWatch.ts), which asks the Transport Department's feed whether it changed and dispatches this workflow only when it did.

- The Worker's cron trigger is `17 */2 * * *` (every two hours), declared under `triggers.crons` in [`wrangler.jsonc`](../wrangler.jsonc).
- Each cycle makes **one small request** for `DATA_LAST_UPDATED_DATE.csv`, the feed's single-row revision marker. It does not download the feed: `stop_times.txt` alone was about 51 MB in the `2026-11-18` revision, and the full evaluation needs Node, the repository's tests and more CPU time than a Worker invocation is given.
- When the revision advances, the Worker calls GitHub's workflow-dispatch API for `ctb-pattern-monitor.yml` and records the revision only after GitHub accepts the request. A refused dispatch is retried on the next two-hour cycle rather than parked until the feed moves again.
- A revision that moves **backwards** (an older mirror copy, a rollback) does not dispatch and does not overwrite the stored baseline.
- An unreadable marker is treated as **unknown**, not as "no change" and not as a date; the stored baseline survives the failed probe.
- On demand through `workflow_dispatch`. Set `simulate_failure=true` only for an explicit alert-path test; it intentionally creates or updates the monitoring issue without changing the GTFS data.
- On relevant pull requests and pushes to `main` that change the resolver, Citybus schedule builder, route/stop data, or focused tests.

The dispatch carries `trigger`, `revision` and `requested_at` inputs. They are recorded in the run summary and the issue body for operations, and are **informational only**: the gate re-reads the feed from scratch, because the deployed Worker's revision is not evidence about the runner's checkout.

A pull request receives a failing check when the gate fails, but does not create a repository issue. Scheduled (Worker-dispatched) and manual runs create or update one deduplicated issue titled **[Citybus pattern monitor] Resolution gate failed**, assigned to the repository owner so they receive an issue-assignment notification (subject to GitHub notification settings). The issue body is refreshed with the latest diagnostic output; a later clean run comments on and closes it.

## Why the schedule moved off GitHub Actions

GitHub cron does not run on its schedule under load. Measured on this repository over the 33 hours to 2026-12-01, a `17 * * * *` trigger produced **four** runs (gaps of 5.7 h, 12.1 h and 15.4 h), each about 35 s. Every one of those runs rebuilt and re-counted the same unchanged artifact, because the feed's revision moves at most once a day.

The Worker schedule is the publisher's own cadence: the revision is probed often, but the expensive evaluation only runs when there is something new to evaluate. In practice that is about one dispatch a day instead of up to twelve.

## Configuration (required before the schedule works)

The trigger degrades safely — it logs and dispatches nothing rather than guessing a repository — so these must be set for scheduled runs to arrive at all.

1. **KV namespace.** `wrangler.jsonc` declares the `FEED_WATCH` binding with a placeholder id. Create the namespace and put its real id in the file:

   ```sh
   npx wrangler kv namespace create FEED_WATCH
   ```

   The namespace holds one key, `td-headway-revision`. Losing it costs one extra evaluation, never a missed one.

2. **Repository and workflow variables.** Set these as Worker secrets/variables for the deployed Worker:

   | Variable | Value | Required |
   |---|---|---|
   | `GITHUB_REPOSITORY` | `warmaster726/HKETAv2` | yes for dispatch |
   | `GITHUB_DISPATCH_TOKEN` | fine-grained token, **Actions: write** on that repository only | yes for dispatch |
   | `GITHUB_WORKFLOW_FILE` | defaults to `ctb-pattern-monitor.yml` | no |
   | `GITHUB_WORKFLOW_REF` | defaults to `main` | no |
   | `TD_GTFS_BASE` | defaults to `https://static.data.gov.hk/td/pt-headway-en` | no |

   The token is sent as a bearer credential to `api.github.com` and never appears in a URL or a log line. `Authorization` on the dispatch response is not echoed into the issue body.

3. **No additional GitHub secret is needed.** The workflow's own `permissions:` block already grants `contents: read` and `issues: write` for the job's `GITHUB_TOKEN`.

Verify after deploying: `npx wrangler tail hketa`, then read the one-line log for each cron cycle. It reports `outcome`, the observed and stored revisions, and whether a dispatch was sent:

```text
feed-watch cron="17 */2 * * *" at=… outcome=unchanged revision=2026-11-18 previous=2026-11-18 dispatch=false :: Revision 2026-11-18 is already the one last evaluated.
```

## Gate checks

Each run installs the locked dependencies, rebuilds the Citybus crosswalk from the latest published TD English GTFS feed, then checks:

1. Catalogue pattern mapping coverage agrees with the schedule artifact and route index.
2. No catalogue-pattern crosswalk is left ambiguous after applying the approved unique, strict-dominant, and exact-equivalent rules.
3. Attached schedule profiles have the expected Citybus namespace, native ordered calls, a 25% journey-duration tolerance, and usable journey-duration evidence.
4. Focused crosswalk, core schedule/resolution, and web following tests pass.

Expected `no exact GTFS route` and `no ordered stop-sequence match` cases are summarized but are **not** gate failures. A many-to-one GTFS-record-to-catalogue-pattern mapping is allowed. This keeps the gate focused on catalogue-pattern ambiguity and broken evidence, rather than raw GTFS record counts.

## Scope and limitation

This monitor checks the latest published schedule feed and the repository's current Citybus catalogue. It does not poll every live Citybus ETA, and it cannot detect unreported browser-only runtime incidents. A separate privacy-safe telemetry path would be needed to open issues from actual rider sessions; no such event sink is currently part of this app.

Two limits follow from the trigger design and are not defects to work around:

- **Revision detection is day-granular.** `DATA_LAST_UPDATED_DATE.csv` carries a date, not a timestamp or hash. Two publishes on one day are indistinguishable by this probe; the next day's revision still triggers. A same-day republication is picked up by the pull-request and push checks, or by a manual dispatch.
- **The probe proves nothing about content.** A moved revision dispatches an evaluation; it is not evidence that a pattern changed, and an unchanged revision is not evidence that the previously evaluated artifact is still correct. The gate's own checks remain the only source of truth.
