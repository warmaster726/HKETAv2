# KMB GTFS overlap monitor

**Role:** operating guide for the live-data check that finds duplicated KMB ETA events for which
GTFS supports at least two service-type candidates. The check is diagnostic only: it records
overlaps but does not make resolver decisions or identify a live vehicle. Separately, the runtime
resolver may use a complete, unique GTFS fit for an exact same-event ETA copied across KMB service
types; overlapping fits remain unresolved.

**Where it runs:** this is not a GitHub Actions workflow. The scan is the `0 */2 * * *` Cloudflare
Worker Scheduled Event in [`wrangler.jsonc`](../wrangler.jsonc), run by
[`kmbRuntimeMonitor.ts`](../workers/api/src/kmbRuntimeMonitor.ts), and the same logic is available
locally through the `audit:kmb-gtfs-overlap` CLI. A separate hourly GitHub job used to run the CLI
on a runner and upload an artifact; it was redundant with the Worker trigger and has been removed
from the repository. See [why the schedule lives in the Worker](#why-the-schedule-lives-in-the-worker).

## What it checks

The monitor scopes to KMB route bounds with multiple catalogue `service_type`s. It fetches the
KMB `route-eta/{route}/{service_type}` responses, maps each call through the reviewed GTFS call
crosswalk (or a current `route-stop` response where the catalogue profile has no call map), then
groups the same route, bound, stop, exact ETA, and arrival state across service types. Each group is
passed to the core GTFS evaluator. A report event requires **at least two distinct catalogue
patterns to be schedule-supported**. A single supported candidate is not reported by this monitor;
incomplete or outside-window cases are likewise not this monitor's selected category.

The monitor does not change the resolver. It only considers exact same-event ETA groups observed
under at least two distinct KMB `service_type`s, and reports a GTFS overlap when at least two
patterns are supported. A KMB ETA advertised under one `service_type` remains native-first; this
scan does not reassign it. The same Worker run also reports exact duplicate events that the
production resolver still leaves ambiguous or unknown, so one schedule covers both views of the
same duplicate-event gate; see [kmb-runtime-duplicate-monitor.md](kmb-runtime-duplicate-monitor.md).

An overlap is a candidate ambiguity signal, not proof that the reports describe one physical bus:
coincident scheduled departures and matching live predictions can occur. GTFS support is schedule
evidence, not vehicle identity. In the current KMB profile snapshot, many intermediate calls rely
on the lower-precision whole-route envelope; every reported event includes its evidence basis.

## Routine

- Trigger: `0 */2 * * *` (every two hours, minute zero, UTC) in `wrangler.jsonc`. The Worker routes
  that cron to the KMB scan by its exact cron string in `workers/api/src/index.ts`; a cron added to
  `wrangler.jsonc` without a matching branch logs `unknown-worker-schedule` and does nothing.
- **Every run scans the complete target set** of KMB route/service-type endpoints and produces one
  full report. The CLI still supports one-shard runs for targeted local diagnostics.
- The monitor uses the deployed `/data/routes.index.json` GTFS schedules and their recorded
  revision. It does not download or rebuild GTFS on each run.
- Results appear as one structured `kmb-runtime-duplicate-monitor` log line plus one
  `kmb-runtime-unresolved-duplicate` warning per reported event in Cloudflare Workers
  Observability, and can be forwarded to an HTTPS webhook. A detected overlap is an observation,
  not a failed run. Exhausted API errors mark the run `partial` rather than presenting it as a
  clean result.
- The trigger is deployed with the Worker by `npx wrangler deploy`; there is no separate schedule
  to enable after a merge.

Local diagnostics, for example a shard of the same scan:

```bash
npm run audit:kmb-gtfs-overlap -- --shard 0 --shards 6 --output /tmp/kmb-overlaps.json
```

The fetch layer is live-network code. CI tests cover the pure candidate grouping, GTFS overlap
classification, and deterministic sharding using controlled schedules; they do not depend on the
upstream KMB API. The CLI can be run locally when a fresh diagnostic is needed, and the Worker scan
is the standing cadence.

## Why the schedule lives in the Worker

The scan is a read-only series of outbound requests: it needs no repository checkout, no build
step, no dependency install, and no GitHub token. Running it from GitHub Actions therefore paid for
a runner and a full `npm ci` every hour to produce an artifact nobody read, while the Worker already
ran the same resolver every two hours on a trigger that deploys itself. One owner for the cadence
also means one place to change it: the cron string in `wrangler.jsonc` and its branch in the Worker.

Nothing was lost by removing the hourly workflow:

- **Completeness.** Both the old `--all-targets` run and the Worker scan walk the complete
  route/service-type target set and mark partial scans as partial.
- **Investigation.** The Worker writes structured logs to Cloudflare, which has queryable
  retention; the removed job's artifact was kept for 14 days and never read automatically.
- **Alerting.** The Worker can forward findings to `KMB_RUNTIME_MONITOR_WEBHOOK_URL`; the removed
  job only produced an artifact.

What changed is cadence (hourly to every two hours) and the report's home (a Workers log rather
than a downloadable JSON file). If a future investigation needs the full JSON on a runner, the CLI
command above reproduces it on demand without a standing workflow.

## Limits

- ETA endpoints are fetched by route and service type, not as one atomic citywide snapshot; a scan
  is a short crawl and reports the upstream generation-time range.
- Exact time equality across types does not establish that rows refer to the same vehicle.
- A profile that cannot map the stop and sequence is not treated as schedule support.
- API outages, partial responses, or throttling are recorded as failures; a partial scan is not a
  zero-overlap result.
