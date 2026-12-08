import { resolveDeparture } from "./departureResolution.js";
import type { RawRouteRow } from "./catalogue.js";
import type { Arrival, RouteEntry } from "./types.js";

export interface KmbGtfsOverlapTargets {
  multiPatternBounds: string[];
  routeTypes: Array<{ route: string; serviceType: number }>;
}

/** Select KMB route/service-type pairs only for bounds with multiple native patterns. */
export function kmbGtfsOverlapTargets(rawRoutes: readonly RawRouteRow[]): KmbGtfsOverlapTargets {
  const bounds = new Map<string, Set<number>>();
  for (const row of rawRoutes) {
    if (row.o !== "KMB") continue;
    const bound = `${row.code}:${row.dir}`;
    const serviceTypes = bounds.get(bound) ?? new Set<number>();
    serviceTypes.add(row.st ?? 1);
    bounds.set(bound, serviceTypes);
  }
  const multiPatternBounds = [...bounds]
    .filter(([, serviceTypes]) => serviceTypes.size > 1)
    .map(([bound]) => bound)
    .sort();
  const boundSet = new Set(multiPatternBounds);
  const routeTypes = [
    ...new Set(
      rawRoutes
        .filter((row) => row.o === "KMB" && boundSet.has(`${row.code}:${row.dir}`))
        .map((row) => `${row.code}:${row.st ?? 1}`),
    ),
  ]
    .map((key) => {
      const split = key.lastIndexOf(":");
      return { route: key.slice(0, split), serviceType: Number(key.slice(split + 1)) };
    })
    .sort((a, b) => a.route.localeCompare(b.route) || a.serviceType - b.serviceType);
  return { multiPatternBounds, routeTypes };
}

export interface KmbRuntimeUnresolvedDuplicate {
  route: string;
  direction: "O" | "I";
  stopId: string;
  etaIso: string;
  state: Arrival["state"];
  resolutionStatus: "ambiguous" | "unknown";
  observedServiceTypes: number[];
  candidateServiceTypes: number[];
  candidatePatterns: Array<{
    serviceType: number;
    scheduleStatus: RouteEntry["kmbScheduleStatus"];
  }>;
  gtfsOverlap: boolean;
  gtfsSupportedServiceTypes: number[];
  gtfsOutsideWindowServiceTypes: number[];
  gtfsUnmappedServiceTypes: number[];
  kmbGapSupportedServiceTypes: number[];
}

/**
 * Detect exact KMB duplicate-ETA events that the production resolver still leaves ambiguous
 * or unknown. It deliberately calls `resolveDeparture` instead of reimplementing runtime rules,
 * so the monitor alerts on the app's actual result, not on a parallel approximation.
 */
export function findKmbRuntimeUnresolvedDuplicates(
  arrivals: readonly Arrival[],
  catalogue: readonly RouteEntry[],
): KmbRuntimeUnresolvedDuplicate[] {
  const grouped = new Map<string, Arrival[]>();
  for (const arrival of arrivals) {
    if (arrival.service.kind !== "kmb" || !arrival.etaIso || !arrival.stop.stopId) continue;
    const key = JSON.stringify([
      arrival.service.route,
      arrival.service.direction,
      arrival.stop.stopId,
      arrival.etaIso,
      arrival.state,
    ]);
    grouped.set(key, [...(grouped.get(key) ?? []), arrival]);
  }

  const findings: KmbRuntimeUnresolvedDuplicate[] = [];
  for (const observations of grouped.values()) {
    const observedServiceTypes = [
      ...new Set(
        observations.map((row) => (row.service.kind === "kmb" ? row.service.serviceType : -1)),
      ),
    ]
      .filter((type) => type >= 0)
      .sort((a, b) => a - b);
    if (observedServiceTypes.length < 2) continue;

    const first = observations[0]!;
    if (first.service.kind !== "kmb") continue;
    const resolution = resolveDeparture(
      { ...first, alternatives: observations, journeyAmbiguous: true },
      catalogue,
    );
    if (resolution.status === "resolved") continue;
    const candidateServiceTypes = [
      ...new Set(
        resolution.candidates
          .filter((entry) => entry.operator === "KMB")
          .map((entry) => entry.serviceType ?? 1),
      ),
    ].sort((a, b) => a - b);
    const candidatePatterns = [
      ...new Map(
        resolution.candidates
          .filter((entry) => entry.operator === "KMB")
          .map((entry) => [
            entry.serviceType ?? 1,
            { serviceType: entry.serviceType ?? 1, scheduleStatus: entry.kmbScheduleStatus },
          ]),
      ).values(),
    ].sort((a, b) => a.serviceType - b.serviceType);
    const gtfsSupportedServiceTypes = [
      ...new Set(
        (resolution.gtfsEvidence?.supported ?? [])
          .filter((entry) => entry.operator === "KMB")
          .map((entry) => entry.serviceType ?? 1),
      ),
    ].sort((a, b) => a - b);
    const gtfsOutsideWindowServiceTypes = [
      ...new Set(
        (resolution.gtfsEvidence?.outsideWindow ?? [])
          .filter((entry) => entry.operator === "KMB")
          .map((entry) => entry.serviceType ?? 1),
      ),
    ].sort((a, b) => a - b);
    const gtfsUnmappedServiceTypes = [
      ...new Set(
        (resolution.gtfsEvidence?.unmapped ?? [])
          .filter((entry) => entry.operator === "KMB")
          .map((entry) => entry.serviceType ?? 1),
      ),
    ].sort((a, b) => a - b);
    const kmbGapSupportedServiceTypes = [
      ...new Set(
        (resolution.kmbScheduleEvidence?.supported ?? [])
          .filter((entry) => entry.operator === "KMB")
          .map((entry) => entry.serviceType ?? 1),
      ),
    ].sort((a, b) => a - b);

    findings.push({
      route: first.service.route,
      direction: first.service.direction,
      stopId: first.stop.stopId,
      etaIso: first.etaIso!,
      state: first.state,
      resolutionStatus: resolution.status,
      observedServiceTypes,
      candidateServiceTypes,
      candidatePatterns,
      gtfsOverlap: gtfsSupportedServiceTypes.length >= 2,
      gtfsSupportedServiceTypes,
      gtfsOutsideWindowServiceTypes,
      gtfsUnmappedServiceTypes,
      kmbGapSupportedServiceTypes,
    });
  }
  return findings.sort(
    (a, b) =>
      a.etaIso.localeCompare(b.etaIso) ||
      a.route.localeCompare(b.route) ||
      a.stopId.localeCompare(b.stopId),
  );
}
