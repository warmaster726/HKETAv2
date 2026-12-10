import assert from "node:assert/strict";
import test from "node:test";
import type { KmbRuntimeMonitorReport } from "../../workers/api/src/kmbRuntimeMonitor.ts";
import type { KmbRuntimeUnresolvedDuplicate } from "../../packages/core/src/kmbRuntimeDuplicates.ts";
import {
  buildCitybusWeeklyReport,
  buildKmbWeeklyReport,
  buildKmbWeeklyRun,
  mergeWeeklyRuns,
  renderCitybusWeeklySummary,
  renderKmbWeeklySummary,
  type CitybusRunResult,
  unresolvedKmbEvents,
} from "../lib/monitor-weekly.mts";

const event = (
  over: Partial<KmbRuntimeUnresolvedDuplicate> = {},
): KmbRuntimeUnresolvedDuplicate => ({
  route: "A1",
  direction: "O",
  stopId: "S1",
  etaIso: "2026-12-09T06:30:00+08:00",
  state: "live",
  resolutionStatus: "ambiguous",
  observedServiceTypes: [1, 2],
  candidateServiceTypes: [1, 2],
  candidatePatterns: [
    { serviceType: 1, scheduleStatus: "empty" },
    { serviceType: 2, scheduleStatus: "timed-data-present" },
  ],
  gtfsOverlap: false,
  gtfsSupportedServiceTypes: [],
  gtfsOutsideWindowServiceTypes: [],
  gtfsUnmappedServiceTypes: [1, 2],
  kmbGapSupportedServiceTypes: [],
  ...over,
});

const report = (
  generatedAt: string,
  events: KmbRuntimeUnresolvedDuplicate[],
): KmbRuntimeMonitorReport =>
  ({
    monitor: "KMB duplicate ETA events unresolved by runtime pattern resolution",
    status: "complete",
    generatedAt,
    routeIndexGeneratedAt: "2026-12-10T08:26:18.463Z",
    upstreamGeneratedAt: { earliest: null, latest: null },
    targetRouteTypes: 4,
    targetBounds: 2,
    routeEtaQueries: { succeeded: 4, failed: 0 },
    routeStopFallbackQueries: { succeeded: 0, failed: 0 },
    returnedEtaRows: 4,
    unmappedEtaRows: 0,
    groupedArrivals: 4,
    unresolvedDuplicateCount: events.length,
    gtfsOverlapCount: events.filter((item) => item.gtfsOverlap).length,
    truncatedEvents: false,
    events,
    failures: [],
  }) as KmbRuntimeMonitorReport;

const citybusRun = (over: Partial<CitybusRunResult>): CitybusRunResult => ({
  schemaVersion: 1,
  kind: "citybus-pattern-monitor",
  runId: "1",
  runUrl: "https://example.test/runs/1",
  generatedAt: "2026-12-10T10:00:00.000Z",
  revision: "2026-12-08",
  evaluated: true,
  failed: false,
  outcome: "success",
  simulatedFailure: false,
  checks: [
    { label: "Refresh official TD Citybus GTFS crosswalk", outcome: "success", exitCode: 0 },
  ],
  ...over,
});

test("weekly merge keeps seven days and replaces a repeated run id", () => {
  const previous = [
    { runId: "old", runUrl: "", generatedAt: "2026-12-03T11:59:59.000Z" },
    { runId: "kept", runUrl: "", generatedAt: "2026-12-04T12:00:00.000Z" },
    { runId: "current", runUrl: "", generatedAt: "2026-12-09T12:00:00.000Z" },
  ];
  const merged = mergeWeeklyRuns(previous, {
    runId: "current",
    runUrl: "",
    generatedAt: "2026-12-10T12:00:00.000Z",
  });
  assert.deepEqual(
    merged.runs.map((run) => run.runId),
    ["kept", "current"],
  );
  assert.equal(merged.periodStart, "2026-12-03T12:00:00.000Z");
  assert.equal(merged.periodEnd, "2026-12-10T12:00:00.000Z");
});

test("KMB weekly scope requires duplicated ETA and final unresolved resolution", () => {
  const duplicated = event();
  const singleType = event({
    stopId: "S2",
    observedServiceTypes: [1],
    candidateServiceTypes: [1],
    candidatePatterns: [{ serviceType: 1, scheduleStatus: "empty" }],
  });
  const resolved = event({
    stopId: "S3",
    resolutionStatus: "resolved" as unknown as KmbRuntimeUnresolvedDuplicate["resolutionStatus"],
  });
  const previousReport = report("2026-12-09T12:00:00.000Z", [duplicated, singleType, resolved]);
  assert.equal(unresolvedKmbEvents(previousReport).length, 1);

  const previous = buildKmbWeeklyReport(
    null,
    buildKmbWeeklyRun(
      previousReport,
      {
        runId: "previous",
        runUrl: "https://example.test/previous",
        generatedAt: previousReport.generatedAt,
      },
      "success",
    ),
  );
  const currentReport = report("2026-12-10T12:00:00.000Z", [duplicated]);
  const weekly = buildKmbWeeklyReport(
    previous,
    buildKmbWeeklyRun(
      currentReport,
      {
        runId: "current",
        runUrl: "https://example.test/current",
        generatedAt: currentReport.generatedAt,
      },
      "success",
    ),
  );
  const summary = renderKmbWeeklySummary(weekly);
  assert.match(
    summary,
    /Unresolved observations across scans: \*\*2\*\* \(2 ambiguous, 0 unknown\)/,
  );
  assert.match(summary, /Candidate route\/direction\/service-type patterns implicated: \*\*2\*\*/);
  assert.equal(weekly.patterns.length, 2);
  assert.match(summary, /single-service-type ETAs are excluded/);
  assert.match(summary, /Counts are per-scan observations/);
  // Weekly state carries compact aggregates; raw event details belong to the per-run artifact.
  assert.equal(JSON.stringify(weekly).includes('"stopId":"S1"'), false);
});

test("Citybus weekly summary separates passed, failed and unchanged runs", () => {
  const first = citybusRun({
    runId: "1",
    generatedAt: "2026-12-08T10:00:00.000Z",
  });
  const previous = buildCitybusWeeklyReport(null, first);
  const failed = citybusRun({
    runId: "2",
    generatedAt: "2026-12-09T10:00:00.000Z",
    failed: true,
    outcome: "failure",
    checks: [
      { label: "Refresh official TD Citybus GTFS crosswalk", outcome: "success", exitCode: 0 },
      {
        label: "Validate catalogue/profile resolution invariants",
        outcome: "failure",
        exitCode: 1,
      },
    ],
  });
  const skipped = citybusRun({
    runId: "3",
    generatedAt: "2026-12-10T10:00:00.000Z",
    evaluated: false,
    outcome: "skipped",
    checks: [],
  });
  const weekly = buildCitybusWeeklyReport(buildCitybusWeeklyReport(previous, failed), skipped);
  const summary = renderCitybusWeeklySummary(weekly);
  assert.match(
    summary,
    /Workflow runs: \*\*3\*\*; evaluations: \*\*2\*\* \(1 passed, 1 failed\); unchanged skips: \*\*1\*\*/,
  );
  assert.match(summary, /Validate catalogue\/profile resolution invariants/);
});
