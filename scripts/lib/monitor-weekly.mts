import type { KmbRuntimeMonitorReport } from "../../workers/api/src/kmbRuntimeMonitor.ts";
import type { CtbRuntimeMonitorReport } from "../../workers/api/src/ctbRuntimeMonitor.ts";
import type { KmbRuntimeUnresolvedDuplicate } from "../../packages/core/src/kmbRuntimeDuplicates.ts";
import type { CtbRuntimeUnresolvedDuplicate } from "../../packages/core/src/ctbRuntimeDuplicates.ts";

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface MonitorRunIdentity {
  runId: string;
  runUrl: string;
  generatedAt: string;
}

/**
 * Compact per-pattern totals for one scan. Tuple positions are documented by
 * KmbPatternAggregate; the tuple form keeps 84 scans of weekly evidence small enough to carry
 * forward without embedding every raw event again.
 */
export type KmbWeeklyPatternTuple = [
  route: string,
  direction: "O" | "I",
  serviceType: number,
  observations: number,
  ambiguous: number,
  unknown: number,
  gtfsOverlap: number,
  noGtfsOverlap: number,
  gtfsSupported: number,
  gtfsOutsideWindow: number,
  gtfsUnmapped: number,
  kmbGapSupported: number,
  observedServiceTypes: number[],
  scheduleStatuses: string[],
];

export interface KmbWeeklyRun extends MonitorRunIdentity {
  /** GitHub step outcome; a missing report means the scan could not produce one. */
  workflowOutcome: string;
  status: "complete" | "partial" | "missing";
  unresolvedObservations: number;
  ambiguousObservations: number;
  unknownObservations: number;
  candidatePatternCount: number;
  targetRouteTypes: number;
  routeEtaSucceeded: number;
  routeEtaFailed: number;
  routeStopSucceeded: number;
  routeStopFailed: number;
  failureCount: number;
  patterns: KmbWeeklyPatternTuple[];
}

export interface KmbWeeklyReport {
  schemaVersion: 1;
  kind: "kmb-final-unresolved-weekly";
  generatedAt: string;
  periodStart: string;
  periodEnd: string;
  periodDays: 7;
  /** Collective pattern totals for the window, ready for JSON consumers. */
  patterns: KmbWeeklyPatternTuple[];
  runs: KmbWeeklyRun[];
}

export interface CitybusCheckResult {
  label: string;
  outcome: string;
  exitCode: number;
}

/** Compact Citybus pattern totals; complete event evidence stays in the per-run artifact. */
export type CtbWeeklyPatternTuple = [
  patternKey: string,
  route: string,
  direction: "O" | "I",
  variant: number | null,
  observations: number,
  ambiguous: number,
  unknown: number,
  gtfsOverlap: number,
  noGtfsOverlap: number,
  gtfsSupported: number,
  gtfsOutsideWindow: number,
  gtfsNotApplicable: number,
  observedPatternKeys: string[],
];

export interface CitybusRuntimeRunResult {
  workflowOutcome: string;
  status: "complete" | "partial" | "missing";
  shard: number | null;
  shards: number | null;
  availableBounds: number;
  targetBounds: number;
  targetStopRouteQueries: number;
  etaSucceeded: number;
  etaFailed: number;
  etaSkipped: number;
  emptyEtaQueries: number;
  returnedEtaRows: number;
  timedEtaRows: number;
  etaRowsWithoutSeq: number;
  unresolvedObservations: number;
  ambiguousObservations: number;
  unknownObservations: number;
  candidatePatternCount: number;
  failureCount: number;
  patterns: CtbWeeklyPatternTuple[];
}

export interface CitybusRunResult extends MonitorRunIdentity {
  schemaVersion: 1;
  kind: "citybus-pattern-monitor";
  revision: string;
  evaluated: boolean;
  failed: boolean;
  outcome: string;
  simulatedFailure: boolean;
  checks: CitybusCheckResult[];
  /** Absent only in historical GTFS-only results produced before routine runtime scanning. */
  runtime?: CitybusRuntimeRunResult;
}

export interface CitybusWeeklyReport {
  schemaVersion: 1;
  kind: "citybus-pattern-monitor-weekly";
  generatedAt: string;
  periodStart: string;
  periodEnd: string;
  periodDays: 7;
  runs: CitybusRunResult[];
  /** Collective routine-runtime totals; optional when reading an older weekly artifact. */
  runtimePatterns?: CtbWeeklyPatternTuple[];
}

interface WeeklyWindow {
  periodStart: string;
  periodEnd: string;
  runs: MonitorRunIdentity[];
}

/**
 * Merge the current run into a rolling seven-day window. Runs are keyed by Actions run id so a
 * repeated rollup cannot double-count one observation.
 */
export function mergeWeeklyRuns<T extends MonitorRunIdentity>(
  previous: readonly T[] | undefined,
  current: T,
  now: Date = new Date(current.generatedAt),
): WeeklyWindow & { runs: T[] } {
  const endMs = now.getTime();
  const startMs = endMs - WEEK_MS;
  const merged = new Map<string, T>();
  for (const run of previous ?? []) {
    const at = Date.parse(run.generatedAt);
    if (!Number.isFinite(at) || at < startMs || at > endMs + 60_000) continue;
    merged.set(run.runId, run);
  }
  merged.set(current.runId, current);
  return {
    periodStart: new Date(startMs).toISOString(),
    periodEnd: new Date(endMs).toISOString(),
    runs: [...merged.values()].sort(
      (a, b) => Date.parse(a.generatedAt) - Date.parse(b.generatedAt),
    ),
  };
}

/**
 * KMB unresolved scope is deliberately decided by the production resolver, not by GTFS overlap.
 * Keep this defensive filter aligned with findKmbRuntimeUnresolvedDuplicates: an exact duplicate
 * ETA must be observed under at least two distinct KMB service types and remain ambiguous/unknown
 * after native, GTFS and KMB schedule/gap resolution (the full elevation path).
 */
export function unresolvedKmbEvents(
  report: KmbRuntimeMonitorReport,
): KmbRuntimeUnresolvedDuplicate[] {
  return report.events.filter(
    (event) =>
      (event.resolutionStatus === "ambiguous" || event.resolutionStatus === "unknown") &&
      new Set(event.observedServiceTypes).size >= 2,
  );
}

interface MutablePattern {
  route: string;
  direction: "O" | "I";
  serviceType: number;
  observations: number;
  ambiguous: number;
  unknown: number;
  gtfsOverlap: number;
  noGtfsOverlap: number;
  gtfsSupported: number;
  gtfsOutsideWindow: number;
  gtfsUnmapped: number;
  kmbGapSupported: number;
  observedServiceTypes: Set<number>;
  scheduleStatuses: Set<string>;
}

function emptyPattern(route: string, direction: "O" | "I", serviceType: number): MutablePattern {
  return {
    route,
    direction,
    serviceType,
    observations: 0,
    ambiguous: 0,
    unknown: 0,
    gtfsOverlap: 0,
    noGtfsOverlap: 0,
    gtfsSupported: 0,
    gtfsOutsideWindow: 0,
    gtfsUnmapped: 0,
    kmbGapSupported: 0,
    observedServiceTypes: new Set(),
    scheduleStatuses: new Set(),
  };
}

/** Aggregate one scan without embedding its (potentially very large) raw event list. */
export function aggregateKmbPatterns(
  events: readonly KmbRuntimeUnresolvedDuplicate[],
): KmbWeeklyPatternTuple[] {
  const patterns = new Map<string, MutablePattern>();
  for (const event of events) {
    // A resolver candidate list can repeat a service type; it is still one event for that pattern.
    const candidates = new Map<
      number,
      KmbRuntimeUnresolvedDuplicate["candidatePatterns"][number]
    >();
    for (const candidate of event.candidatePatterns) {
      candidates.set(candidate.serviceType, candidate);
    }
    for (const candidate of candidates.values()) {
      const key = `${event.route}:${event.direction}:${candidate.serviceType}`;
      let row = patterns.get(key);
      if (!row) {
        row = emptyPattern(event.route, event.direction, candidate.serviceType);
        patterns.set(key, row);
      }
      row.observations++;
      if (event.resolutionStatus === "ambiguous") row.ambiguous++;
      else row.unknown++;
      if (event.gtfsOverlap) row.gtfsOverlap++;
      else row.noGtfsOverlap++;
      if (event.gtfsSupportedServiceTypes.includes(candidate.serviceType)) row.gtfsSupported++;
      if (event.gtfsOutsideWindowServiceTypes.includes(candidate.serviceType))
        row.gtfsOutsideWindow++;
      if (event.gtfsUnmappedServiceTypes.includes(candidate.serviceType)) row.gtfsUnmapped++;
      if (event.kmbGapSupportedServiceTypes.includes(candidate.serviceType)) row.kmbGapSupported++;
      for (const serviceType of event.observedServiceTypes) {
        row.observedServiceTypes.add(serviceType);
      }
      row.scheduleStatuses.add(candidate.scheduleStatus ?? "unknown");
    }
  }
  return [...patterns.values()]
    .sort(
      (a, b) =>
        b.observations - a.observations ||
        a.route.localeCompare(b.route) ||
        a.direction.localeCompare(b.direction) ||
        a.serviceType - b.serviceType,
    )
    .map((row) => [
      row.route,
      row.direction,
      row.serviceType,
      row.observations,
      row.ambiguous,
      row.unknown,
      row.gtfsOverlap,
      row.noGtfsOverlap,
      row.gtfsSupported,
      row.gtfsOutsideWindow,
      row.gtfsUnmapped,
      row.kmbGapSupported,
      [...row.observedServiceTypes].sort((a, b) => a - b),
      [...row.scheduleStatuses].sort(),
    ]);
}

/** Build the compact weekly state for one scan. A missing report is retained as a failed scan. */
export function buildKmbWeeklyRun(
  report: KmbRuntimeMonitorReport | null,
  identity: MonitorRunIdentity,
  workflowOutcome: string,
): KmbWeeklyRun {
  if (!report) {
    return {
      ...identity,
      workflowOutcome,
      status: "missing",
      unresolvedObservations: 0,
      ambiguousObservations: 0,
      unknownObservations: 0,
      candidatePatternCount: 0,
      targetRouteTypes: 0,
      routeEtaSucceeded: 0,
      routeEtaFailed: 0,
      routeStopSucceeded: 0,
      routeStopFailed: 0,
      failureCount: 0,
      patterns: [],
    };
  }
  const events = unresolvedKmbEvents(report);
  const patterns = aggregateKmbPatterns(events);
  return {
    ...identity,
    workflowOutcome,
    status: report.status,
    unresolvedObservations: events.length,
    ambiguousObservations: events.filter((event) => event.resolutionStatus === "ambiguous").length,
    unknownObservations: events.filter((event) => event.resolutionStatus === "unknown").length,
    candidatePatternCount: patterns.length,
    targetRouteTypes: report.targetRouteTypes,
    routeEtaSucceeded: report.routeEtaQueries.succeeded,
    routeEtaFailed: report.routeEtaQueries.failed,
    routeStopSucceeded: report.routeStopFallbackQueries.succeeded,
    routeStopFailed: report.routeStopFallbackQueries.failed,
    failureCount: report.failures.length,
    patterns,
  };
}

export function buildKmbWeeklyReport(
  previous: KmbWeeklyReport | null,
  current: KmbWeeklyRun,
  now: Date = new Date(current.generatedAt),
): KmbWeeklyReport {
  const merged = mergeWeeklyRuns(previous?.runs, current, now);
  return {
    schemaVersion: 1,
    kind: "kmb-final-unresolved-weekly",
    generatedAt: now.toISOString(),
    periodStart: merged.periodStart,
    periodEnd: merged.periodEnd,
    periodDays: 7,
    patterns: aggregateWeeklyPatterns(merged.runs).map(patternToTuple),
    runs: merged.runs,
  };
}

/** Keep the weekly Citybus scope aligned with the production duplicate finder. */
export function unresolvedCtbEvents(
  report: CtbRuntimeMonitorReport,
): CtbRuntimeUnresolvedDuplicate[] {
  return report.events.filter(
    (event) =>
      (event.resolutionStatus === "ambiguous" || event.resolutionStatus === "unknown") &&
      event.observations.length >= 2 &&
      new Set(event.observations.map((observation) => observation.candidatePatternKeys.join("|")))
        .size >= 2,
  );
}

interface MutableCtbPattern {
  patternKey: string;
  route: string;
  direction: "O" | "I";
  variant: number | null;
  observations: number;
  ambiguous: number;
  unknown: number;
  gtfsOverlap: number;
  noGtfsOverlap: number;
  gtfsSupported: number;
  gtfsOutsideWindow: number;
  gtfsNotApplicable: number;
  observedPatternKeys: Set<string>;
}

function emptyCtbPattern(
  event: CtbRuntimeUnresolvedDuplicate,
  candidate: CtbRuntimeUnresolvedDuplicate["candidatePatterns"][number],
): MutableCtbPattern {
  return {
    patternKey: candidate.patternKey,
    route: event.route,
    direction: event.direction,
    variant: candidate.variant,
    observations: 0,
    ambiguous: 0,
    unknown: 0,
    gtfsOverlap: 0,
    noGtfsOverlap: 0,
    gtfsSupported: 0,
    gtfsOutsideWindow: 0,
    gtfsNotApplicable: 0,
    observedPatternKeys: new Set(),
  };
}

function sortCtbPatterns(patterns: MutableCtbPattern[]): MutableCtbPattern[] {
  return patterns.sort(
    (a, b) =>
      b.observations - a.observations ||
      a.route.localeCompare(b.route) ||
      a.direction.localeCompare(b.direction) ||
      a.patternKey.localeCompare(b.patternKey),
  );
}

function ctbPatternToTuple(row: MutableCtbPattern): CtbWeeklyPatternTuple {
  return [
    row.patternKey,
    row.route,
    row.direction,
    row.variant,
    row.observations,
    row.ambiguous,
    row.unknown,
    row.gtfsOverlap,
    row.noGtfsOverlap,
    row.gtfsSupported,
    row.gtfsOutsideWindow,
    row.gtfsNotApplicable,
    [...row.observedPatternKeys].sort(),
  ];
}

export function aggregateCtbPatterns(
  events: readonly CtbRuntimeUnresolvedDuplicate[],
): CtbWeeklyPatternTuple[] {
  const patterns = new Map<string, MutableCtbPattern>();
  for (const event of events) {
    const candidates = new Map(
      event.candidatePatterns.map((candidate) => [candidate.patternKey, candidate]),
    );
    for (const candidate of candidates.values()) {
      let row = patterns.get(candidate.patternKey);
      if (!row) {
        row = emptyCtbPattern(event, candidate);
        patterns.set(candidate.patternKey, row);
      }
      row.observations++;
      if (event.resolutionStatus === "ambiguous") row.ambiguous++;
      else row.unknown++;
      if (event.gtfsOverlap) row.gtfsOverlap++;
      else row.noGtfsOverlap++;
      if (event.gtfsSupportedPatternKeys.includes(candidate.patternKey)) row.gtfsSupported++;
      if (event.gtfsOutsideWindowPatternKeys.includes(candidate.patternKey)) {
        row.gtfsOutsideWindow++;
      }
      if (event.gtfsNotApplicablePatternKeys.includes(candidate.patternKey)) {
        row.gtfsNotApplicable++;
      }
      for (const key of event.observedPatternKeys) row.observedPatternKeys.add(key);
    }
  }
  return sortCtbPatterns([...patterns.values()]).map(ctbPatternToTuple);
}

/** Build one compact runtime result. A missing report remains visible as a failed scan. */
export function buildCitybusRuntimeRun(
  report: CtbRuntimeMonitorReport | null,
  workflowOutcome: string,
): CitybusRuntimeRunResult {
  if (!report) {
    return {
      workflowOutcome,
      status: "missing",
      shard: null,
      shards: null,
      availableBounds: 0,
      targetBounds: 0,
      targetStopRouteQueries: 0,
      etaSucceeded: 0,
      etaFailed: 0,
      etaSkipped: 0,
      emptyEtaQueries: 0,
      returnedEtaRows: 0,
      timedEtaRows: 0,
      etaRowsWithoutSeq: 0,
      unresolvedObservations: 0,
      ambiguousObservations: 0,
      unknownObservations: 0,
      candidatePatternCount: 0,
      failureCount: 0,
      patterns: [],
    };
  }
  const events = unresolvedCtbEvents(report);
  const patterns = aggregateCtbPatterns(events);
  return {
    workflowOutcome,
    status: report.status,
    shard: report.shard,
    shards: report.shards,
    availableBounds: report.availableBounds,
    targetBounds: report.targetBounds,
    targetStopRouteQueries: report.targetStopRouteQueries,
    etaSucceeded: report.etaQueries.succeeded,
    etaFailed: report.etaQueries.failed,
    etaSkipped: report.etaQueries.skipped ?? 0,
    emptyEtaQueries: report.etaQueries.empty,
    returnedEtaRows: report.returnedEtaRows,
    timedEtaRows: report.timedEtaRows,
    etaRowsWithoutSeq: report.etaRowsWithoutSeq,
    unresolvedObservations: events.length,
    ambiguousObservations: events.filter((event) => event.resolutionStatus === "ambiguous").length,
    unknownObservations: events.filter((event) => event.resolutionStatus === "unknown").length,
    candidatePatternCount: patterns.length,
    failureCount: report.failures.length,
    patterns,
  };
}

function addCtbTuple(patterns: Map<string, MutableCtbPattern>, tuple: CtbWeeklyPatternTuple): void {
  const [
    patternKey,
    route,
    direction,
    variant,
    observations,
    ambiguous,
    unknown,
    gtfsOverlap,
    noGtfsOverlap,
    gtfsSupported,
    gtfsOutsideWindow,
    gtfsNotApplicable,
    observedPatternKeys,
  ] = tuple;
  let row = patterns.get(patternKey);
  if (!row) {
    row = {
      patternKey,
      route,
      direction,
      variant,
      observations: 0,
      ambiguous: 0,
      unknown: 0,
      gtfsOverlap: 0,
      noGtfsOverlap: 0,
      gtfsSupported: 0,
      gtfsOutsideWindow: 0,
      gtfsNotApplicable: 0,
      observedPatternKeys: new Set(),
    };
    patterns.set(patternKey, row);
  }
  row.observations += observations;
  row.ambiguous += ambiguous;
  row.unknown += unknown;
  row.gtfsOverlap += gtfsOverlap;
  row.noGtfsOverlap += noGtfsOverlap;
  row.gtfsSupported += gtfsSupported;
  row.gtfsOutsideWindow += gtfsOutsideWindow;
  row.gtfsNotApplicable += gtfsNotApplicable;
  for (const key of observedPatternKeys) row.observedPatternKeys.add(key);
}

function aggregateCtbPatternTuples(
  groups: readonly (readonly CtbWeeklyPatternTuple[])[],
): MutableCtbPattern[] {
  const patterns = new Map<string, MutableCtbPattern>();
  for (const tuples of groups) for (const tuple of tuples) addCtbTuple(patterns, tuple);
  return sortCtbPatterns([...patterns.values()]);
}

function aggregateCtbWeeklyPatterns(runs: readonly CitybusRunResult[]): MutableCtbPattern[] {
  return aggregateCtbPatternTuples(
    runs.flatMap((run) => (run.runtime ? [run.runtime.patterns] : [])),
  );
}

export function buildCitybusWeeklyReport(
  previous: CitybusWeeklyReport | null,
  current: CitybusRunResult,
  now: Date = new Date(current.generatedAt),
): CitybusWeeklyReport {
  const merged = mergeWeeklyRuns(previous?.runs, current, now);
  return {
    schemaVersion: 1,
    kind: "citybus-pattern-monitor-weekly",
    generatedAt: now.toISOString(),
    periodStart: merged.periodStart,
    periodEnd: merged.periodEnd,
    periodDays: 7,
    runs: merged.runs,
    runtimePatterns: aggregateCtbWeeklyPatterns(merged.runs).map(ctbPatternToTuple),
  };
}

interface PatternAggregate {
  route: string;
  direction: "O" | "I";
  serviceType: number;
  observations: number;
  ambiguous: number;
  unknown: number;
  gtfsOverlap: number;
  noGtfsOverlap: number;
  gtfsSupported: number;
  gtfsOutsideWindow: number;
  gtfsUnmapped: number;
  kmbGapSupported: number;
  observedServiceTypes: Set<number>;
  scheduleStatuses: Set<string>;
}

function addTuple(patterns: Map<string, PatternAggregate>, tuple: KmbWeeklyPatternTuple): void {
  const [
    route,
    direction,
    serviceType,
    observations,
    ambiguous,
    unknown,
    gtfsOverlap,
    noGtfsOverlap,
    gtfsSupported,
    gtfsOutsideWindow,
    gtfsUnmapped,
    kmbGapSupported,
    observedServiceTypes,
    scheduleStatuses,
  ] = tuple;
  const key = `${route}:${direction}:${serviceType}`;
  let row = patterns.get(key);
  if (!row) {
    row = {
      ...emptyPattern(route, direction, serviceType),
      observedServiceTypes: new Set(),
      scheduleStatuses: new Set(),
    };
    patterns.set(key, row);
  }
  row.observations += observations;
  row.ambiguous += ambiguous;
  row.unknown += unknown;
  row.gtfsOverlap += gtfsOverlap;
  row.noGtfsOverlap += noGtfsOverlap;
  row.gtfsSupported += gtfsSupported;
  row.gtfsOutsideWindow += gtfsOutsideWindow;
  row.gtfsUnmapped += gtfsUnmapped;
  row.kmbGapSupported += kmbGapSupported;
  for (const serviceType of observedServiceTypes) row.observedServiceTypes.add(serviceType);
  for (const status of scheduleStatuses) row.scheduleStatuses.add(status);
}

function aggregatePatternTuples(
  groups: readonly (readonly KmbWeeklyPatternTuple[])[],
): PatternAggregate[] {
  const patterns = new Map<string, PatternAggregate>();
  for (const tuples of groups) {
    for (const tuple of tuples) addTuple(patterns, tuple);
  }
  return [...patterns.values()].sort(
    (a, b) =>
      b.observations - a.observations ||
      a.route.localeCompare(b.route) ||
      a.direction.localeCompare(b.direction) ||
      a.serviceType - b.serviceType,
  );
}

function aggregateWeeklyPatterns(runs: readonly KmbWeeklyRun[]): PatternAggregate[] {
  return aggregatePatternTuples(runs.map((run) => run.patterns));
}

function patternToTuple(row: PatternAggregate): KmbWeeklyPatternTuple {
  return [
    row.route,
    row.direction,
    row.serviceType,
    row.observations,
    row.ambiguous,
    row.unknown,
    row.gtfsOverlap,
    row.noGtfsOverlap,
    row.gtfsSupported,
    row.gtfsOutsideWindow,
    row.gtfsUnmapped,
    row.kmbGapSupported,
    [...row.observedServiceTypes].sort((a, b) => a - b),
    [...row.scheduleStatuses].sort(),
  ];
}

function runTime(value: string): string {
  return value.replace("T", " ").replace(/\.\d{3}Z$/, "Z");
}

export function renderKmbWeeklySummary(report: KmbWeeklyReport): string {
  const runs = report.runs;
  const complete = runs.filter((run) => run.status === "complete").length;
  const partial = runs.filter((run) => run.status === "partial").length;
  const missing = runs.filter((run) => run.status === "missing").length;
  const observations = runs.reduce((sum, run) => sum + run.unresolvedObservations, 0);
  const ambiguous = runs.reduce((sum, run) => sum + run.ambiguousObservations, 0);
  const unknown = runs.reduce((sum, run) => sum + run.unknownObservations, 0);
  const patterns = report.patterns?.length
    ? aggregatePatternTuples([report.patterns])
    : aggregateWeeklyPatterns(runs);
  const latest = runs.at(-1);
  const lines = [
    "## KMB final unresolved patterns — rolling 7 days",
    "",
    `- Window: \`${report.periodStart}\` through \`${report.periodEnd}\`.`,
    `- Scans in window: **${runs.length}** (${complete} complete, ${partial} partial, ${missing} failed/missing).`,
    `- Unresolved observations across scans: **${observations}** (${ambiguous} ambiguous, ${unknown} unknown).`,
    `- Candidate route/direction/service-type patterns implicated: **${patterns.length}**.`,
    latest
      ? `- Latest scan: \`${latest.generatedAt}\`, status **${latest.status}**, ` +
        `${latest.routeEtaSucceeded}/${latest.targetRouteTypes} route-ETA queries, ` +
        `${latest.routeEtaFailed + latest.routeStopFailed} failed queries.`
      : "- Latest scan: no report was produced.",
    "",
    "**Inclusion rule:** an exact duplicated KMB ETA must be announced under at least two distinct " +
      "KMB service types and remain `ambiguous` or `unknown` after the production resolver's full " +
      "elevation path (native matching, GTFS evidence, then KMB schedule/gap evidence). Resolved " +
      "events and single-service-type ETAs are excluded. GTFS overlap is explanatory, not an " +
      "inclusion filter.",
    "",
    "Counts are per-scan observations: the same unresolved event seen in several scans contributes " +
      "once to each scan. The complete event-level evidence remains in each run's own JSON artifact. " +
      "Partial scans are incomplete and must not be read as complete zero-finding evidence.",
    "",
    "### Collective candidate patterns",
    "",
    "| Route | Bound | Service type | Observations | Ambiguous | Unknown | GTFS overlap | No GTFS overlap | GTFS supported | Outside window | Unmapped | KMB-gap supported | Observed types | Schedule status |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|",
  ];
  for (const row of patterns.slice(0, 50)) {
    lines.push(
      `| ${row.route} | ${row.direction} | ${row.serviceType} | ${row.observations} | ` +
        `${row.ambiguous} | ${row.unknown} | ${row.gtfsOverlap} | ${row.noGtfsOverlap} | ` +
        `${row.gtfsSupported} | ${row.gtfsOutsideWindow} | ${row.gtfsUnmapped} | ` +
        `${row.kmbGapSupported} | ` +
        `${[...row.observedServiceTypes].sort((a, b) => a - b).join(", ")} | ` +
        `${[...row.scheduleStatuses].sort().join(", ")} |`,
    );
  }
  if (patterns.length > 50) {
    lines.push(
      "",
      `Showing 50 of ${patterns.length} candidate patterns; the weekly JSON report is complete.`,
    );
  }
  if (!patterns.length) {
    lines.push("| — | — | — | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | — | — |");
  }

  lines.push(
    "",
    "### Scans in the window",
    "",
    "| Scan (UTC) | Workflow | Scan status | Unresolved observations | Candidate patterns |",
    "|---|---|---|---:|---:|",
  );
  const recent = [...runs].reverse().slice(0, 25);
  for (const run of recent) {
    lines.push(
      `| ${runTime(run.generatedAt)} | ${run.workflowOutcome} | ${run.status} | ` +
        `${run.unresolvedObservations} | ${run.candidatePatternCount} |`,
    );
  }
  if (runs.length > recent.length) {
    lines.push("", `Showing the latest ${recent.length} of ${runs.length} scans.`);
  }
  lines.push(
    "",
    "Each event is an exact duplicated ETA observation; it is not proof of a single physical bus " +
      "or a change to the app's resolver.",
  );
  return `${lines.join("\n")}\n`;
}

export function renderCitybusWeeklySummary(report: CitybusWeeklyReport): string {
  const runs = report.runs;
  const evaluations = runs.filter((run) => run.evaluated);
  const passed = evaluations.filter((run) => !run.failed);
  const failed = evaluations.filter((run) => run.failed);
  const skipped = runs.filter((run) => !run.evaluated && !run.failed);
  const otherFailures = runs.filter((run) => !run.evaluated && run.failed);
  const latestEvaluation = [...evaluations].reverse()[0];
  const failedChecks = runs.flatMap((run) =>
    run.checks.filter((check) => check.outcome !== "success").map((check) => ({ run, check })),
  );
  const lines = [
    "## Citybus pattern monitor — rolling 7 days",
    "",
    `- Window: \`${report.periodStart}\` through \`${report.periodEnd}\`.`,
    `- Workflow runs: **${runs.length}**; evaluations: **${evaluations.length}** ` +
      `(${passed.length} passed, ${failed.length} failed); unchanged skips: **${skipped.length}**; ` +
      `other failures: **${otherFailures.length}**.`,
    latestEvaluation
      ? `- Latest evaluated revision: \`${latestEvaluation.revision || "unknown"}\` at ` +
        `\`${latestEvaluation.generatedAt}\` (${latestEvaluation.failed ? "failed" : "passed"}).`
      : "- No feed evaluation occurred in this window.",
    `- Failed check executions recorded: **${failedChecks.length}**.`,
    "",
    "The evaluation counts above belong to the GTFS revision gate. A run that skips because the TD " +
      "feed revision has not moved is a successful GTFS skip, not a failed evaluation; its routine " +
      "runtime scan is reported separately below.",
    "",
    "### Recent runs",
    "",
    "| Run (UTC) | Revision | Outcome | Checks | Simulated failure |",
    "|---|---|---|---|---|",
  ];
  const recent = [...runs].reverse().slice(0, 25);
  for (const run of recent) {
    const checkSummary = run.checks.length
      ? `${run.checks.filter((check) => check.outcome === "success").length}/${run.checks.length} passed`
      : "—";
    lines.push(
      `| ${runTime(run.generatedAt)} | \`${run.revision || "unknown"}\` | ` +
        `${!run.evaluated && !run.failed ? "unchanged skip" : run.failed ? "failed" : "passed"} | ` +
        `${checkSummary} | ${run.simulatedFailure ? "yes" : "no"} |`,
    );
  }
  if (runs.length > recent.length) {
    lines.push("", `Showing the latest ${recent.length} of ${runs.length} runs.`);
  }
  if (failedChecks.length) {
    lines.push("", "### Failed checks", "", "| Run (UTC) | Check | Exit code |", "|---|---|---:|");
    for (const { run, check } of failedChecks.slice(0, 50)) {
      lines.push(`| ${runTime(run.generatedAt)} | ${check.label} | ${check.exitCode} |`);
    }
  }

  const runtimeRuns = runs.flatMap((run) => (run.runtime ? [{ run, runtime: run.runtime }] : []));
  const complete = runtimeRuns.filter(({ runtime }) => runtime.status === "complete").length;
  const partial = runtimeRuns.filter(({ runtime }) => runtime.status === "partial").length;
  const missing = runtimeRuns.filter(({ runtime }) => runtime.status === "missing").length;
  const etaSucceeded = runtimeRuns.reduce((sum, { runtime }) => sum + runtime.etaSucceeded, 0);
  const etaFailed = runtimeRuns.reduce((sum, { runtime }) => sum + runtime.etaFailed, 0);
  const etaSkipped = runtimeRuns.reduce((sum, { runtime }) => sum + (runtime.etaSkipped ?? 0), 0);
  const unresolved = runtimeRuns.reduce(
    (sum, { runtime }) => sum + runtime.unresolvedObservations,
    0,
  );
  const ambiguous = runtimeRuns.reduce(
    (sum, { runtime }) => sum + runtime.ambiguousObservations,
    0,
  );
  const unknown = runtimeRuns.reduce((sum, { runtime }) => sum + runtime.unknownObservations, 0);
  const runtimePatterns = report.runtimePatterns?.length
    ? aggregateCtbPatternTuples([report.runtimePatterns])
    : aggregateCtbWeeklyPatterns(runs);
  const latestRuntime = runtimeRuns.at(-1);
  lines.push(
    "",
    "### Routine live ETA duplicate resolution",
    "",
    `- Runtime results in window: **${runtimeRuns.length}** (${complete} complete, ${partial} partial, ${missing} failed/missing).`,
    `- ETA queries across scans: **${etaSucceeded}** succeeded, **${etaFailed}** unsuccessful (${etaSkipped} deadline-skipped).`,
    `- Unresolved duplicate observations across scans: **${unresolved}** (${ambiguous} ambiguous, ${unknown} unknown).`,
    `- Candidate Citybus patterns implicated: **${runtimePatterns.length}**.`,
    latestRuntime
      ? `- Latest runtime result: \`${latestRuntime.run.generatedAt}\`, ` +
          (latestRuntime.runtime.shard === null
            ? "report missing"
            : `shard ${latestRuntime.runtime.shard}/${latestRuntime.runtime.shards} (zero-based)`) +
          `, status **${latestRuntime.runtime.status}**, ` +
          `${latestRuntime.runtime.etaSucceeded}/${latestRuntime.runtime.targetStopRouteQueries} ETA queries succeeded.`
      : "- No routine runtime result occurs in this window; older GTFS-only runs did not contain one.",
    "",
    "Counts are per-scan observations. Complete means complete for the named rotating shard, not a full Citybus census. Inclusion requires multiple actual ETA rows with different individual native candidate sets and a final ambiguous/unknown production-resolver result; single rows and resolved groups are excluded. Seq and destination stay attached to each actual row and are evaluated together. No rider-specific local-follow session is available, so this is not a browser-session replay.",
    "",
    "| Route | Bound | Pattern | Observations | Ambiguous | Unknown | GTFS overlap | No GTFS overlap | Supported | Outside window | Not applicable/unmapped |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const row of runtimePatterns.slice(0, 50)) {
    lines.push(
      `| ${row.route} | ${row.direction} | ${row.variant === null ? "ordinary" : `variant ${row.variant}`} | ` +
        `${row.observations} | ${row.ambiguous} | ${row.unknown} | ${row.gtfsOverlap} | ` +
        `${row.noGtfsOverlap} | ${row.gtfsSupported} | ${row.gtfsOutsideWindow} | ` +
        `${row.gtfsNotApplicable} |`,
    );
  }
  if (runtimePatterns.length > 50) {
    lines.push(
      "",
      `Showing 50 of ${runtimePatterns.length} candidate patterns; the weekly JSON is complete.`,
    );
  }
  if (runtimeRuns.length) {
    lines.push(
      "",
      "| Scan (UTC) | Shard | Workflow / status | ETA queries | Unresolved | Candidate patterns |",
      "|---|---|---|---:|---:|---:|",
    );
    const recentRuntime = [...runtimeRuns].reverse().slice(0, 25);
    for (const { run, runtime } of recentRuntime) {
      lines.push(
        `| ${runTime(run.generatedAt)} | ${runtime.shard === null ? "—" : `${runtime.shard}/${runtime.shards}`} | ` +
          `${runtime.workflowOutcome} / ${runtime.status} | ${runtime.etaSucceeded}/${runtime.targetStopRouteQueries} | ` +
          `${runtime.unresolvedObservations} | ${runtime.candidatePatternCount} |`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
