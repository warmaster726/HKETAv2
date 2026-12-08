import assert from "node:assert/strict";
import test from "node:test";
import {summarizeKmbUnresolvedPatterns} from "../lib/kmb-unresolved-summary.mts";

const report = {
  status: "complete",
  targetRouteTypes: 4,
  routeEtaQueries: {succeeded: 4, failed: 0},
  routeStopFallbackQueries: {succeeded: 1, failed: 0},
  unresolvedDuplicateCount: 2,
  failures: [],
  events: [
    {
      route: "A1", direction: "O", resolutionStatus: "ambiguous", gtfsOverlap: false,
      candidatePatterns: [{serviceType: 1, scheduleStatus: "profileless"}],
      observedServiceTypes: [1, 2], gtfsSupportedServiceTypes: [],
      gtfsOutsideWindowServiceTypes: [], gtfsUnmappedServiceTypes: [1],
      kmbGapSupportedServiceTypes: [],
    },
    {
      route: "A1", direction: "O", resolutionStatus: "unknown", gtfsOverlap: false,
      candidatePatterns: [{serviceType: 2, scheduleStatus: "unmapped"}],
      observedServiceTypes: [1, 2], gtfsSupportedServiceTypes: [],
      gtfsOutsideWindowServiceTypes: [], gtfsUnmappedServiceTypes: [2],
      kmbGapSupportedServiceTypes: [2],
    },
  ],
};

test("summary includes final ambiguous/unknown patterns even without GTFS overlap", () => {
  const summary = summarizeKmbUnresolvedPatterns(report);
  assert.match(summary, /Final unresolved duplicate ETA events: \*\*2\*\* \(1 ambiguous, 1 unknown\)/);
  assert.match(summary, /Events with GTFS overlap evidence: 0; without GTFS overlap: 2/);
  assert.match(summary, /GTFS and KMB schedule evidence are reported as columns, not used as a filter/);
  assert.match(summary, /\| A1 \| O \| 1 \| 1 \| 1 \| 0 \| 0 \| 1 \|/);
  assert.match(summary, /\| A1 \| O \| 2 \| 1 \| 0 \| 1 \| 0 \| 1 \|/);
});
