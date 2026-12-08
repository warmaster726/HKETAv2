import type { KmbRuntimeMonitorReport } from "../../workers/api/src/kmbRuntimeMonitor.ts";

type PatternAggregate = {
  route: string;
  direction: "O" | "I";
  serviceType: number;
  unresolvedEvents: number;
  ambiguousEvents: number;
  unknownEvents: number;
  gtfsOverlapEvents: number;
  noGtfsOverlapEvents: number;
  gtfsSupportedEvents: number;
  gtfsOutsideWindowEvents: number;
  gtfsUnmappedEvents: number;
  kmbGapSupportedEvents: number;
  observedServiceTypes: Set<number>;
  scheduleStatuses: Set<string>;
};

/** Aggregate only the resolver's final unresolved results; evidence stages annotate the counts. */
export function summarizeKmbUnresolvedPatterns(report: KmbRuntimeMonitorReport): string {
  const patterns = new Map<string, PatternAggregate>();
  let ambiguousEvents = 0;
  let unknownEvents = 0;
  let noGtfsOverlapEvents = 0;
  let gtfsOverlapEvents = 0;

  for (const event of report.events) {
    if (event.resolutionStatus === "ambiguous") ambiguousEvents++;
    else unknownEvents++;
    if (event.gtfsOverlap) gtfsOverlapEvents++;
    else noGtfsOverlapEvents++;

    for (const candidate of event.candidatePatterns) {
      const key = `${event.route}:${event.direction}:${candidate.serviceType}`;
      let aggregate = patterns.get(key);
      if (!aggregate) {
        aggregate = {
          route: event.route,
          direction: event.direction,
          serviceType: candidate.serviceType,
          unresolvedEvents: 0,
          ambiguousEvents: 0,
          unknownEvents: 0,
          gtfsOverlapEvents: 0,
          noGtfsOverlapEvents: 0,
          gtfsSupportedEvents: 0,
          gtfsOutsideWindowEvents: 0,
          gtfsUnmappedEvents: 0,
          kmbGapSupportedEvents: 0,
          observedServiceTypes: new Set(),
          scheduleStatuses: new Set(),
        };
        patterns.set(key, aggregate);
      }
      aggregate.unresolvedEvents++;
      if (event.resolutionStatus === "ambiguous") aggregate.ambiguousEvents++;
      else aggregate.unknownEvents++;
      if (event.gtfsOverlap) aggregate.gtfsOverlapEvents++;
      else aggregate.noGtfsOverlapEvents++;
      if (event.gtfsSupportedServiceTypes.includes(candidate.serviceType))
        aggregate.gtfsSupportedEvents++;
      if (event.gtfsOutsideWindowServiceTypes.includes(candidate.serviceType))
        aggregate.gtfsOutsideWindowEvents++;
      if (event.gtfsUnmappedServiceTypes.includes(candidate.serviceType))
        aggregate.gtfsUnmappedEvents++;
      if (event.kmbGapSupportedServiceTypes.includes(candidate.serviceType))
        aggregate.kmbGapSupportedEvents++;
      for (const serviceType of event.observedServiceTypes)
        aggregate.observedServiceTypes.add(serviceType);
      aggregate.scheduleStatuses.add(candidate.scheduleStatus ?? "unknown");
    }
  }

  const rows = [...patterns.values()].sort(
    (a, b) =>
      b.unresolvedEvents - a.unresolvedEvents ||
      a.route.localeCompare(b.route) ||
      a.direction.localeCompare(b.direction) ||
      a.serviceType - b.serviceType,
  );
  const shown = rows.slice(0, 50);
  const lines = [
    "## Final unresolved KMB patterns",
    "",
    `- Final unresolved duplicate ETA events: **${report.unresolvedDuplicateCount}** (${ambiguousEvents} ambiguous, ${unknownEvents} unknown).`,
    `- Candidate route/direction/service-type patterns implicated: **${patterns.size}**.`,
    `- Events with GTFS overlap evidence: ${gtfsOverlapEvents}; without GTFS overlap: ${noGtfsOverlapEvents}.`,
    `- Scan coverage: ${report.routeEtaQueries.succeeded}/${report.targetRouteTypes} route-ETA queries; ` +
      `${report.routeStopFallbackQueries.succeeded} fallback route-stop queries succeeded; ` +
      `${report.routeEtaQueries.failed + report.routeStopFallbackQueries.failed} failed queries; status: **${report.status}**.`,
    "",
    "The final status comes from the production resolver (`ambiguous` or `unknown`). GTFS and KMB schedule evidence are reported as columns, not used as a filter for which unresolved patterns appear.",
    "",
    "| Route | Bound | Service type | Unresolved events | Ambiguous | Unknown | GTFS-overlap events | No GTFS overlap | GTFS supported | GTFS outside window | GTFS unmapped | KMB-gap supported | Observed types | Schedule status |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|",
  ];

  for (const row of shown) {
    lines.push(
      `| ${row.route} | ${row.direction} | ${row.serviceType} | ${row.unresolvedEvents} | ${row.ambiguousEvents} | ${row.unknownEvents} | ${row.gtfsOverlapEvents} | ${row.noGtfsOverlapEvents} | ${row.gtfsSupportedEvents} | ${row.gtfsOutsideWindowEvents} | ${row.gtfsUnmappedEvents} | ${row.kmbGapSupportedEvents} | ${[...row.observedServiceTypes].sort((a, b) => a - b).join(", ")} | ${[...row.scheduleStatuses].sort().join(", ")} |`,
    );
  }
  if (rows.length > shown.length) {
    lines.push(
      "",
      `Showing ${shown.length} of ${rows.length} candidate patterns here; the JSON artifact contains the full aggregate and event details.`,
    );
  }
  if (report.failures.length) {
    lines.push(
      "",
      "### Incomplete scan details",
      ...report.failures.map((failure) => `- ${failure}`),
    );
  }
  lines.push(
    "",
    "Each event is an exact duplicated ETA observation across at least two KMB service types. This is a diagnostic, not proof of a single physical bus or a change to the app's resolver.",
  );
  return `${lines.join("\n")}\n`;
}
