# KMB GTFS overlap monitor

**Role:** scheduled, read-only diagnostics for duplicated KMB ETA events where the timetable supports at least two service-type candidates. An overlap is evidence of ambiguity, not proof that two ETA rows refer to one physical bus; the scan does not alter the production resolver or route catalogue.

## Where it runs

The scheduled scan runs in GitHub Actions via [`kmb-gtfs-overlap-monitor.yml`](../.github/workflows/kmb-gtfs-overlap-monitor.yml). The Cloudflare Worker owns the clock and dispatches the workflow on **even UTC hours at minute zero**. The grouped `0 * * * *` cron also starts the Citybus feed-watch on odd hours; the Worker's routing table gates each job by hour parity. The workflow can also be started manually from the Actions page on `main`.

Each run uploads `kmb-gtfs-overlaps-<run-id>` as a JSON artifact retained for 14 days, and adds a readable summary to the Actions run. This replaces the former Worker-log-only scheduled scan so the report is directly inspectable in GitHub Actions. The local `audit:kmb-gtfs-overlap` CLI remains available for targeted diagnostics.

## What it checks

The scan scopes to KMB route bounds with multiple catalogue `service_type`s. It fetches the KMB `route-eta/{route}/{service_type}` responses, maps each call through the reviewed GTFS call crosswalk (or a current `route-stop` response where the catalogue profile has no call map), then groups the same route, bound, stop, exact ETA, and arrival state across service types. Each group is passed to the core GTFS evaluator. A report event requires **at least two distinct catalogue patterns to be schedule-supported**. A single supported candidate is not reported by this monitor; incomplete or outside-window cases are likewise not this monitor's selected category.

The monitor is diagnostic only. A KMB ETA advertised under one `service_type` remains native-first; this scan does not reassign it. The runtime resolver may use complete, unique GTFS evidence in its own resolution path, but this report does not change that decision. GTFS support is schedule evidence, not vehicle identity. In the current KMB profile snapshot, many intermediate calls rely on the lower-precision whole-route envelope; each event includes its evidence basis.

## Schedule and output

- Shared Cloudflare cron: `0 * * * *` (top of every UTC hour).
- KMB job gate: even UTC hours, e.g. 00:00, 02:00, 04:00. Each KMB scan is dispatched to GitHub Actions and runs the complete target set.
- Citybus feed-watch gate: odd UTC hours, e.g. 01:00, 03:00, 05:00; it remains a separate Worker job.
- Workflow: `kmb-gtfs-overlap-monitor.yml`, `workflow_dispatch` only; it has no independent GitHub `schedule:`.
- The workflow requires the `main` ref, runs `npm run audit:kmb-gtfs-overlap -- --all-targets`, and uploads the JSON report even if the scan fails.

An exhausted upstream request marks the report as failed/partial rather than presenting it as a clean zero-overlap result. The action artifact includes the coverage counts and failure details. The scan is not an atomic snapshot: endpoint responses arrive over a short crawl and can reflect different upstream generation times.

## Manual local diagnostics

For example, run one shard of the same scan locally:

```bash
npm run audit:kmb-gtfs-overlap -- --shard 0 --shards 6 --output /tmp/kmb-overlaps.json
```

The full scheduled scan uses `--all-targets`; the shard mode is for focused investigation, not a replacement for complete scheduled coverage.
