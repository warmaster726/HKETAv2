import assert from "node:assert/strict";
import test from "node:test";
import type { KmbRuntimeMonitorReport } from "../../workers/api/src/kmbRuntimeMonitor.ts";
import { summarizeKmbUnresolvedPatterns } from "../lib/kmb-unresolved-summary.mts";

const report = {
  monitor: "KMB duplicate ETA events unresolved by runtime pattern resolution",
  status: "complete",
  generatedAt: "2026-11-30T06:00:00Z",
  routeIndexGeneratedAt: "2026-11-29T15:00:00Z",
  upstreamGeneratedAt: { earliest: null, latest: null },
  targetRouteTypes: 4,
  targetBounds: 2,
  routeEtaQueries: { succeeded: 4, failed: 0 },
  routeStopFallbackQueries: { succeeded: 1, failed: 0 },
  returnedEtaRows: 4,
  unmappedEtaRows: 0,
  groupedArrivals: 4,
  unresolvedDuplicateCount: 2,
  gtfsOverlapCount: 0,
  truncatedEvents: false,
  failures: [],
  events: [
    {
      route: "A1",
      direction: "O",
      stopId: "S1",
      etaIso: "2026-11-30T06:30:00+08:00",
      state: "live",
      resolutionStatus: "ambiguous",
      gtfsOverlap: false,
      candidateServiceTypes: [1],
      candidatePatterns: [
        {
          serviceType: 1,
          scheduleStatus:
            "profileless" as unknown as KmbRuntimeMonitorReport["events"][number]["candidatePatterns"][number]["scheduleStatus"],
        },
      ],
      observedServiceTypes: [1, 2],
      gtfsSupportedServiceTypes: [],
      gtfsOutsideWindowServiceTypes: [],
      gtfsUnmappedServiceTypes: [1],
      kmbGapSupportedServiceTypes: [],
    },
    {
      route: "A1",
      direction: "O",
      stopId: "S2",
      etaIso: "2026-11-30T06:45:00+08:00",
      state: "live",
      resolutionStatus: "unknown",
      gtfsOverlap: false,
      candidateServiceTypes: [2],
      candidatePatterns: [
        {
          serviceType: 2,
          scheduleStatus:
            "unmapped" as unknown as KmbRuntimeMonitorReport["events"][number]["candidatePatterns"][number]["scheduleStatus"],
        },
      ],
      observedServiceTypes: [1, 2],
      gtfsSupportedServiceTypes: [],
      gtfsOutsideWindowServiceTypes: [],
      gtfsUnmappedServiceTypes: [2],
      kmbGapSupportedServiceTypes: [2],
    },
  ],
} satisfies KmbRuntimeMonitorReport;

test("summary includes final ambiguous/unknown patterns even without GTFS overlap", () => {
  const summary = summarizeKmbUnresolvedPatterns(report);
  assert.match(
    summary,
    /Final unresolved duplicate ETA events: \*\*2\*\* \(1 ambiguous, 1 unknown\)/,
  );
  assert.match(summary, /Events with GTFS overlap evidence: 0; without GTFS overlap: 2/);
  assert.match(
    summary,
    /GTFS and KMB schedule evidence are reported as columns, not used as a filter/,
  );
  assert.match(summary, /\| A1 \| O \| 1 \| 1 \| 1 \| 0 \| 0 \| 1 \|/);
  assert.match(summary, /\| A1 \| O \| 2 \| 1 \| 0 \| 1 \| 0 \| 1 \|/);
});
