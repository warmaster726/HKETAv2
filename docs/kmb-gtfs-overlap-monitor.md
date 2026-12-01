# KMB GTFS overlap monitor

**Role:** operating guide for the hourly live-data monitor that finds duplicated KMB ETA events
for which GTFS supports at least two service-type candidates. The monitor is diagnostic only: it
records overlaps but does not make resolver decisions or identify a live vehicle. Separately, the
runtime resolver may use a complete, unique GTFS fit for an exact same-event ETA copied across KMB
service types; overlapping fits remain unresolved.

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
workflow does not reassign it. The two-hour Cloudflare Worker monitor separately reports exact
duplicate events that the production resolver still leaves ambiguous or unknown.

An overlap is a candidate ambiguity signal, not proof that the reports describe one physical bus:
coincident scheduled departures and matching live predictions can occur. GTFS support is schedule
evidence, not vehicle identity. In the current KMB profile snapshot, many intermediate calls rely
on the lower-precision whole-route envelope; every reported event includes its evidence basis.

## Routine

- Workflow: `.github/workflows/kmb-gtfs-overlap-monitor.yml`.
- Cadence: hourly. **Every scheduled run scans the complete target set** of KMB route/service-type
  endpoints and produces one full report artifact. Requests are rate-limited and fetched with
  bounded concurrency; a partial or failed scan is marked as failed rather than presented as a
  complete clean result. The CLI still supports one-shard runs for targeted local diagnostics, but
  the scheduled workflow uses `--all-targets`.
- The monitor uses the committed `data/routes.index.json` GTFS schedules and their recorded
  revision. It does not download or rebuild GTFS on each run.
- Results appear in the GitHub Actions step summary and one complete JSON artifact retained for
  14 days. A detected overlap is an observation, not a workflow failure. Exhausted API errors fail
  the run so a partial scan is not presented as a clean result.
- Scheduled workflows run from the repository's default branch. `workflow_dispatch` runs the same
  complete target set manually.

Run locally, for example:

```bash
npm run audit:kmb-gtfs-overlap -- --shard 0 --shards 6 --output /tmp/kmb-overlaps.json
```

The fetch layer is live-network code. CI tests cover the pure candidate grouping, GTFS overlap
classification, and deterministic sharding using controlled schedules; they do not depend on the
upstream KMB API. The CLI can be run locally when a fresh diagnostic is needed.

## Limits

- ETA endpoints are fetched by route and service type, not as one atomic citywide snapshot; a scan
  is a short crawl and reports the upstream generation-time range.
- Exact time equality across types does not establish that rows refer to the same vehicle.
- A profile that cannot map the stop and sequence is not treated as schedule support.
- API outages, partial responses, or throttling are recorded as failures; a partial shard is not a
  zero-overlap result.
- The hourly schedule is enabled only after this workflow is merged to the default branch.
