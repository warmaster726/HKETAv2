# Citybus pattern-resolution monitor

The `Citybus pattern monitor` workflow (`.github/workflows/ctb-pattern-monitor.yml`) is a blocking QA gate for Citybus GTFS-to-catalogue crosswalk regressions.

## When it runs

- Hourly at minute 17 (`17 * * * *`) against the default branch.
- On demand through `workflow_dispatch`. Set `simulate_failure=true` only for an explicit alert-path test; it intentionally creates or updates the monitoring issue without changing the GTFS data.
- On relevant pull requests and pushes to `main` that change the resolver, Citybus schedule builder, route/stop data, or focused tests.

A pull request receives a failing check when the gate fails, but does not create a repository issue. Scheduled, manually dispatched, and main-branch runs create or update one deduplicated issue titled **[Citybus pattern monitor] Resolution gate failed**, assigned to the repository owner so they receive an issue-assignment notification (subject to GitHub notification settings). The issue body is refreshed with the latest diagnostic output; a later clean run comments on and closes it.

## Gate checks

Each run installs the locked dependencies, rebuilds the Citybus crosswalk from the latest published TD English GTFS feed, then checks:

1. Catalogue pattern mapping coverage agrees with the schedule artifact and route index.
2. No catalogue-pattern crosswalk is left ambiguous after applying the approved unique, strict-dominant, and exact-equivalent rules.
3. Attached schedule profiles have the expected Citybus namespace, native ordered calls, a 25% journey-duration tolerance, and usable journey-duration evidence.
4. Focused crosswalk, core schedule/resolution, and web following tests pass.

Expected `no exact GTFS route` and `no ordered stop-sequence match` cases are summarized but are **not** gate failures. A many-to-one GTFS-record-to-catalogue-pattern mapping is allowed. This keeps the gate focused on catalogue-pattern ambiguity and broken evidence, rather than raw GTFS record counts.

## Scope and limitation

This monitor checks the latest published schedule feed and the repository's current Citybus catalogue. It does not poll every live Citybus ETA, and it cannot detect unreported browser-only runtime incidents. A separate privacy-safe telemetry path would be needed to open issues from actual rider sessions; no such event sink is currently part of this app. The hourly refresh is the chosen low-noise fallback, with PR/push checks for immediate regression feedback.
