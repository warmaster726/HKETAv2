# KMB runtime duplicate monitor — legacy Worker implementation

The Worker-side runtime duplicate monitor was the previous scheduled implementation. Its scheduled execution has been replaced by the GitHub Actions KMB GTFS overlap workflow so operators can inspect the report artifact in the Actions UI. The current schedule and artifact details are in [KMB GTFS overlap monitor](kmb-gtfs-overlap-monitor.md).

The old Worker implementation queried live KMB route ETA endpoints and passed exact duplicate observations through the production resolver. It reported duplicate events left `ambiguous` or `unknown`, along with GTFS evidence and coverage failures. It was diagnostic only: it did not alter the resolver, rewrite the route catalogue, or identify a physical bus. Its code and regression tests remain in the repository as a legacy diagnostic implementation; **it is no longer invoked by the scheduled handler**.

The current scheduled workflow runs the complete KMB GTFS-overlap scan and uploads a JSON artifact retained for 14 days. The scan preserves the prior workflow's visible report, not the legacy Worker's separate runtime-unresolved count; compare the workflow artifact and deployed resolver separately when investigating that category.
