# KMB runtime duplicate monitor implementation

The KMB final-unresolved workflow now runs the monitor logic in [`workers/api/src/kmbRuntimeMonitor.ts`](../workers/api/src/kmbRuntimeMonitor.ts) through the GitHub Actions runner. The Worker does not execute this scan on its own schedule; it dispatches the workflow so its aggregated summary and JSON artifact are visible in Actions. See the [KMB final unresolved-pattern monitor guide](kmb-gtfs-overlap-monitor.md).

The implementation loads the route index, fetches KMB ETA data for multi-service-type bounds, maps calls using catalogue/route-stop evidence, and invokes the production `resolveDeparture` logic for exact duplicate observations. It excludes resolved events and reports the final `ambiguous` or `unknown` outcomes. GTFS support and KMB schedule-gap evidence are included as columns, not as a filter. This is broader than a GTFS-overlap-only report.

The result is diagnostic only: it does not change app resolution or publish data. It reports exact same route, direction, stop, ETA time and state observed under multiple KMB service types; it does not establish that the rows represent one physical bus. Single-service-type observations are not reclassified by this monitor.
