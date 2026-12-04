import { useEffect } from "react";
import { notifyManager, useQueryClient } from "@tanstack/react-query";
import {
  installReferenceRelationships,
  type ReferenceRelationshipsDataset,
} from "@hkbus/core";
import { loadLatestReferenceSnapshot, type HolidayCalendarDataset } from "./referenceSnapshots.js";
import { isRailStationIndex, type RailStationIndex } from "./rail.js";
import {
  expandRouteIndex,
  expandStopIndex,
  installExpandedRouteIndex,
  type RawRoutes,
  type RawStopIndex,
} from "./stopIndex.js";

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
declare const __REFERENCE_TAG__: string;
let installedRevision: string | null = null;
let refreshFlight: Promise<void> | null = null;

/**
 * Move the browser query state and imported lookup functions to one complete compatible release.
 * All fallible parsing/projection happens before the commit; query notifications are batched so
 * observers cannot render a new stop directory beside an old route/fare table.
 */
async function installLatest(queryClient: ReturnType<typeof useQueryClient>): Promise<void> {
  if (refreshFlight) return refreshFlight;
  refreshFlight = (async () => {
    const activeRevision = installedRevision ?? __REFERENCE_TAG__;
    const snapshot = await loadLatestReferenceSnapshot(undefined, activeRevision);
    if (!snapshot || snapshot.revision === installedRevision) return;

    const stopRaw = snapshot.datasets.stops as RawStopIndex;
    const routeRaw = snapshot.datasets.routes as RawRoutes;
    const railRaw = snapshot.datasets.rail;
    const relationships = snapshot.datasets.relationships as ReferenceRelationshipsDataset;
    const holidays = snapshot.datasets.holidays as HolidayCalendarDataset;
    if (!isRailStationIndex(railRaw)) throw new Error("Runtime rail dataset failed app validation");

    const nextStopIndex = expandStopIndex(stopRaw);
    const nextRouteIndex = expandRouteIndex(routeRaw);

    // A pending build-tagged request must not complete after runtime state has committed.
    await Promise.all([
      queryClient.cancelQueries({ queryKey: ["stop-index"], exact: true }),
      queryClient.cancelQueries({ queryKey: ["route-index"], exact: true }),
      queryClient.cancelQueries({ queryKey: ["rail-station-index"], exact: true }),
    ]);

    notifyManager.batch(() => {
      // These setters replace facts only. Parser, fare and resolution behavior stays in code.
      installReferenceRelationships(relationships, holidays.holidays);
      const nextRoutes = installExpandedRouteIndex(nextRouteIndex);
      queryClient.setQueryData(["stop-index"], nextStopIndex);
      queryClient.setQueryData(["route-index"], nextRoutes);
      queryClient.setQueryData(["rail-station-index"], railRaw as RailStationIndex);
      queryClient.setQueryData(["reference-data-revision"], snapshot.revision);
    });
    installedRevision = snapshot.revision;
  })().catch((error) => {
    // Keep the prior complete snapshot (or the build-tagged fallback) on any failure.
    console.warn("Could not install the latest reference-data snapshot", error);
  }).finally(() => {
    refreshFlight = null;
  });
  return refreshFlight;
}

/**
 * Check the latest KV manifest after the static bundle has rendered, then on foreground return
 * and at a low background cadence. A data-only release can update a long-lived open tab without
 * reloading or changing the JavaScript build id.
 */
export function useReferenceSnapshotSync(enabled: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    const refresh = () => {
      if (disposed || document.visibilityState === "hidden") return;
      void installLatest(queryClient);
    };
    refresh();
    const interval = window.setInterval(refresh, CHECK_INTERVAL_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, queryClient]);
}
