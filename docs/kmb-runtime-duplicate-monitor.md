# KMB runtime duplicate-pattern monitor

The combined Cloudflare Worker runs a scheduled diagnostic every two hours (UTC), using the Worker Scheduled Event configured in `wrangler.jsonc`. It is not a GitHub Actions scheduled job, and no GitHub workflow duplicates its cadence: the former hourly GitHub GTFS-overlap job was removed in favour of this Worker trigger (see [kmb-gtfs-overlap-monitor.md](kmb-gtfs-overlap-monitor.md)).

## What it detects

The monitor loads the deployed route catalogue from the Worker `ASSETS` binding, queries KMB's route ETA endpoint for every route/service-type target on multi-pattern bounds, and uses route-stop calls when the catalogue has no usable GTFS call map. It groups exact duplicate ETA observations by route, direction, native stop, ETA timestamp and service state.

Each group is passed to the same `findKmbRuntimeUnresolvedDuplicates` / `resolveDeparture` code used by the app. It reports only groups published under at least two KMB `service_type` values which the production resolver leaves `ambiguous` or `unknown`. The report indicates whether the existing GTFS overlap catch also saw multiple GTFS-supported candidates, and includes runtime candidate types, GTFS evidence, KMB gap support and coverage failures. A monitor finding is a pattern-resolution diagnostic, **not** proof that two ETAs are one physical bus.

This duplicate-event gate is the KMB scope boundary: if KMB advertises an ETA under only one `service_type`, the native KMB pattern is retained and no schedule, getschedule, origin, or line-follow heuristic reassigns it. This Worker scheduled run is the existing guardrail for duplicated events — it reports both the runtime-resolver view and the GTFS-overlap view in one scan, and the `audit:kmb-gtfs-overlap` CLI remains available for on-demand diagnostics. It diagnoses overlaps but does not create a persistent cross-scan bus identity. The app's local follow ID carries a previously confirmed departure only to an exact matching downstream observation; it is not a general KMB classifier.

KMB getschedule gaps may add positive support inside the exact duplicate-event resolution path. A getschedule miss never rules a pattern out; only complete GTFS evidence can exclude a candidate. The scan does not rewrite catalogue data or change runtime resolutions.

## Output and alerting

Every run writes one structured `kmb-runtime-duplicate-monitor` log to Cloudflare Workers Observability and one `kmb-runtime-unresolved-duplicate` warning per reported event (up to the report cap). Partial scans and failures are logged distinctly. No monitor history is stored by the Worker itself.

To forward non-empty findings or incomplete runs to an HTTPS webhook, configure the optional Worker secret:

```sh
npx wrangler secret put KMB_RUNTIME_MONITOR_WEBHOOK_URL
```

The webhook receives the JSON report. With no secret configured, Workers logs remain the output. A clean, complete run does not call the webhook.

## Schedule and validation

- Schedule: `0 */2 * * *` in `wrangler.jsonc` (every two hours, at minute zero, UTC). This is the only scheduled KMB scan in the repository.
- Deployment: the normal root `npx wrangler deploy` publishes the trigger alongside the combined app Worker.
- Local checks: `npm run typecheck` and `node --import tsx --test scripts/test/kmb-gtfs-overlap.test.mjs scripts/test/kmb-runtime-monitor.test.mjs`.
- The Worker scan is bounded to a 220 ms minimum spacing between KMB API request starts, retries transient 429/5xx/network failures, and reports failures rather than silently treating missing data as a clean scan.

There is no GitHub workflow for KMB duplicate scanning. The hourly GitHub job that used to run the GTFS-overlap CLI was removed because this Worker trigger already covers the same complete target set; the GTFS-overlap report is part of this run's output.
