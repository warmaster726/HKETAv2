# KMB final unresolved-pattern monitor

**Role:** report exact duplicate KMB ETA events that the production resolver still cannot resolve after applying its full ordered resolution logic. The scheduled Actions workflow aggregates the final `ambiguous` and `unknown` outcomes; it does **not** restrict the report to cases with multiple GTFS-supported patterns.

## What is in scope

The scan covers KMB route/direction bounds with multiple catalogue `service_type`s. It groups live ETA observations only when route, direction, stop, exact ETA timestamp and state match across at least two observed KMB service types. Each group is passed to the same `resolveDeparture` implementation used by the app.

Resolved events are excluded. The report includes only final `ambiguous` or `unknown` events, then aggregates their candidate route/direction/service-type patterns. GTFS and KMB schedule-gap evidence are included as explanatory columns; they do not decide whether a final unresolved event is included. Thus an unresolved event with **no GTFS overlap** still appears. A single-service-type ETA is outside this monitor's duplicate-event scope and remains native-first; the monitor does not reclassify it.

The report is diagnostic, not a claim that two ETA rows belong to one physical bus. It does not change the production resolver or route catalogue.

## Where it runs and how to see the result

The workflow file is [`kmb-gtfs-overlap-monitor.yml`](../.github/workflows/kmb-gtfs-overlap-monitor.yml), displayed in GitHub Actions as **KMB final unresolved patterns**. The Cloudflare Worker dispatches it on even UTC hours at minute zero (every two hours); it can also be run manually from the Actions page on `main`.

Each Actions run shows an aggregated summary: final unresolved event counts by outcome, candidate pattern counts, coverage, and evidence splits (including unresolved events without GTFS overlap). It also uploads a complete per-run JSON artifact named `kmb-final-unresolved-patterns-<run-id>`, retained for 7 days. The artifact contains the scan coverage, upstream timestamps, failures, and event-level candidate/evidence details. The summary table is capped for readability; the JSON artifact is not capped.

Every run also restores the previous run's rolling `kmb-weekly-report` artifact, adds its own compact aggregate, removes entries older than seven days, and uploads a new weekly artifact with the same name. The run summary and weekly artifact therefore show collective results for the workflow over a one-week window. Totals are per-scan observations: the same unresolved ETA seen in several scans contributes once to each scan. The compact weekly state avoids copying every event into every later snapshot; complete event-level evidence remains in the per-run artifacts. Per-run and weekly artifacts are both retained for 7 days.

## Interpretation

- **Final unresolved event:** the production resolver returned `ambiguous` or `unknown` for an exact duplicate ETA event.
- **Candidate pattern:** a route/direction/service-type candidate that remains in that final unresolved result.
- **GTFS overlap:** at least two candidates have supporting GTFS evidence. This is a useful evidence category, not the monitor's inclusion gate.
- **No GTFS overlap:** the event is still included when final resolution remains ambiguous/unknown; the artifact also shows unmapped, outside-window and KMB gap evidence where present.
- **Partial scan:** one or more upstream requests failed. Partial coverage must not be interpreted as a complete zero-finding result.

The scan uses the committed route/schedule snapshot on `main`, not a just-refreshed catalogue. ETA endpoints are queried over a short crawl rather than atomically, so a report can span slightly different upstream generation times.

## Local diagnostics

The scheduled workflow runs the same monitor implementation through:

```bash
npm run monitor:kmb-runtime -- --output /tmp/kmb-final-unresolved-patterns.json
```

The older GTFS-only audit CLI remains available for investigations focused specifically on overlap evidence:

```bash
npm run audit:kmb-gtfs-overlap -- --shard 0 --shards 6 --output /tmp/kmb-gtfs-overlaps.json
```
