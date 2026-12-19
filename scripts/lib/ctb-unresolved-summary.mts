import type { CtbRuntimeMonitorReport } from "../../workers/api/src/ctbRuntimeMonitor.ts";

type PatternAggregate = {
  patternKey: string;
  route: string;
  direction: "O" | "I";
  variant: number | null;
  unresolvedEvents: number;
  ambiguousEvents: number;
  unknownEvents: number;
  gtfsOverlapEvents: number;
  noGtfsOverlapEvents: number;
  gtfsSupportedEvents: number;
  gtfsOutsideWindowEvents: number;
  gtfsNotApplicableEvents: number;
};

/** Aggregate only final resolver-unresolved events; GTFS evidence remains explanatory. */
export function summarizeCtbUnresolvedPatterns(report: CtbRuntimeMonitorReport): string {
  const patterns = new Map<string, PatternAggregate>();
  let ambiguousEvents = 0;
  let unknownEvents = 0;
  let gtfsOverlapEvents = 0;

  for (const event of report.events) {
    if (event.resolutionStatus === "ambiguous") ambiguousEvents++;
    else unknownEvents++;
    if (event.gtfsOverlap) gtfsOverlapEvents++;
    for (const candidate of event.candidatePatterns) {
      let aggregate = patterns.get(candidate.patternKey);
      if (!aggregate) {
        aggregate = {
          patternKey: candidate.patternKey,
          route: event.route,
          direction: event.direction,
          variant: candidate.variant,
          unresolvedEvents: 0,
          ambiguousEvents: 0,
          unknownEvents: 0,
          gtfsOverlapEvents: 0,
          noGtfsOverlapEvents: 0,
          gtfsSupportedEvents: 0,
          gtfsOutsideWindowEvents: 0,
          gtfsNotApplicableEvents: 0,
        };
        patterns.set(candidate.patternKey, aggregate);
      }
      aggregate.unresolvedEvents++;
      if (event.resolutionStatus === "ambiguous") aggregate.ambiguousEvents++;
      else aggregate.unknownEvents++;
      if (event.gtfsOverlap) aggregate.gtfsOverlapEvents++;
      else aggregate.noGtfsOverlapEvents++;
      if (event.gtfsSupportedPatternKeys.includes(candidate.patternKey)) {
        aggregate.gtfsSupportedEvents++;
      }
      if (event.gtfsOutsideWindowPatternKeys.includes(candidate.patternKey)) {
        aggregate.gtfsOutsideWindowEvents++;
      }
      if (event.gtfsNotApplicablePatternKeys.includes(candidate.patternKey)) {
        aggregate.gtfsNotApplicableEvents++;
      }
    }
  }

  const rows = [...patterns.values()].sort(
    (a, b) =>
      b.unresolvedEvents - a.unresolvedEvents ||
      a.route.localeCompare(b.route) ||
      a.direction.localeCompare(b.direction) ||
      a.patternKey.localeCompare(b.patternKey),
  );
  const shown = rows.slice(0, 50);
  const noGtfsOverlapEvents = report.unresolvedDuplicateCount - gtfsOverlapEvents;
  const lines = [
    "## Final unresolved Citybus patterns — routine runtime scan",
    "",
    `- Scope: **shard ${report.shard}/${report.shards} (zero-based)**, ${report.targetBounds}/${report.availableBounds} multi-pattern bounds targeted; status: **${report.status}** for this shard.`,
    `- ETA queries: ${report.etaQueries.succeeded}/${report.targetStopRouteQueries} succeeded, ${report.etaQueries.failed} unsuccessful (${report.etaQueries.skipped ?? 0} deadline-skipped), ${report.etaQueries.empty} returned no rows for the targeted direction(s).`,
    `- Catalogue coverage notes: **${report.coverageLimits.length}** (${report.coverageLimits.filter((limit) => limit.status === "partial").length} incomplete, ${report.coverageLimits.filter((limit) => limit.status === "out-of-scope").length} outside shared-stop scope).`,
    `- Returned ETA rows: **${report.returnedEtaRows}** (${report.timedEtaRows} timed; ${report.etaRowsWithoutSeq} without ` +
      "`seq`).",
    `- Final unresolved duplicate ETA events: **${report.unresolvedDuplicateCount}** (${ambiguousEvents} ambiguous, ${unknownEvents} unknown).`,
    `- Candidate Citybus patterns implicated: **${patterns.size}**. Events with GTFS overlap: ${gtfsOverlapEvents}; without: ${noGtfsOverlapEvents}.`,
    "",
    "Inclusion requires at least two actual Citybus ETA observations in one exact route/direction/stop/ETA/state/data-timestamp/remark group, with different individual native candidate sets, and a final `ambiguous` or `unknown` result after the production resolver combines them. Single rows are excluded. Each row's `seq` and destination are retained and evaluated together; no catalogue variant is copied into the feed to manufacture an observation.",
    "",
    "A complete status covers only this shard. Rotating shards provide routine coverage; this is not a continuous stream or proof that duplicate rows represent one physical bus. GTFS support is explanatory, not an inclusion filter. No rider-specific local-follow session is available, so this is a resolver-level diagnostic rather than a browser-session replay.",
    "",
    "| Route | Bound | Pattern | Unresolved events | Ambiguous | Unknown | GTFS overlap | No GTFS overlap | GTFS supported | Outside window | Not applicable/unmapped |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];

  for (const row of shown) {
    lines.push(
      `| ${row.route} | ${row.direction} | ${row.variant === null ? "ordinary" : `variant ${row.variant}`} | ` +
        `${row.unresolvedEvents} | ${row.ambiguousEvents} | ${row.unknownEvents} | ` +
        `${row.gtfsOverlapEvents} | ${row.noGtfsOverlapEvents} | ${row.gtfsSupportedEvents} | ` +
        `${row.gtfsOutsideWindowEvents} | ${row.gtfsNotApplicableEvents} |`,
    );
  }
  if (rows.length > shown.length) {
    lines.push(
      "",
      `Showing ${shown.length} of ${rows.length} candidate patterns here; the JSON artifact contains every event and candidate key.`,
    );
  }
  if (report.failures.length) {
    lines.push("", "### Incomplete scan details");
    for (const failure of report.failures.slice(0, 50)) lines.push(`- ${failure}`);
    if (report.failures.length > 50) {
      lines.push(`- …and ${report.failures.length - 50} more in the JSON artifact.`);
    }
  }
  return `${lines.join("\n")}\n`;
}
