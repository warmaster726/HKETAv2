import type { RawRouteRow } from "./catalogue.js";
import { resolveDeparture } from "./departureResolution.js";
import { serviceKey } from "./normalize.js";
import type { Arrival, LocalizedNames, RouteEntry } from "./types.js";
import { entryKey } from "./variants.js";

export interface CtbRuntimeQueryTarget {
  route: string;
  stopId: string;
  directions: Array<"O" | "I">;
}

export interface CtbRuntimeCoverageLimit {
  bound: string;
  reason: string;
  /** Incomplete evidence is partial; a proven lack of shared calls is only out of scope. */
  status: "partial" | "out-of-scope";
}

export interface CtbRuntimeDuplicateTargets {
  shard: number;
  shards: number;
  availableBounds: number;
  targetBounds: string[];
  queries: CtbRuntimeQueryTarget[];
  coverageLimits: CtbRuntimeCoverageLimit[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Select real stop/route ETA queries for Citybus bounds with multiple catalogue patterns.
 *
 * Citybus has no route-level ETA endpoint and its ETA rows have no native variant ID. A query is
 * therefore made only at a stop published in at least two patterns of the selected bound. The
 * same stop/route URL can serve both directions, so those queries are coalesced within a shard.
 * Rotating bound shards bound the routine crawl; they do not turn catalogue rows into synthetic
 * live observations.
 */
export function ctbRuntimeDuplicateTargets(
  rawRoutes: readonly RawRouteRow[],
  shard = 0,
  shards = 1,
): CtbRuntimeDuplicateTargets {
  if (!Number.isInteger(shards) || shards < 1) throw new Error("shards must be a positive integer");
  if (!Number.isInteger(shard) || shard < 0 || shard >= shards) {
    throw new Error(`shard must be an integer from 0 to ${shards - 1}`);
  }

  const bounds = new Map<string, RawRouteRow[]>();
  for (const row of rawRoutes) {
    if (row.o !== "CTB") continue;
    const bound = `${row.code}:${row.dir}`;
    bounds.set(bound, [...(bounds.get(bound) ?? []), row]);
  }
  const multiPattern = [...bounds]
    .filter(([, rows]) => rows.length > 1)
    .sort(([a], [b]) => compareText(a, b));
  const selected = multiPattern.filter((_, index) => index % shards === shard);
  const queries = new Map<string, CtbRuntimeQueryTarget>();
  const coverageLimits: CtbRuntimeCoverageLimit[] = [];

  for (const [bound, rows] of selected) {
    const route = rows[0]!.code;
    const direction = rows[0]!.dir;
    const visits = new Map<string, Set<number>>();
    const limits: string[] = [];
    let incompleteCalls = false;
    for (const [rowIndex, row] of rows.entries()) {
      if (!row.stops?.length) {
        incompleteCalls = true;
        continue;
      }
      for (const stopId of new Set(row.stops)) {
        const patterns = visits.get(stopId) ?? new Set<number>();
        patterns.add(rowIndex);
        visits.set(stopId, patterns);
      }
    }
    if (incompleteCalls) {
      limits.push(
        "at least one pattern has no published call list; only known shared calls were targeted",
      );
    }

    const sharedStops = [...visits]
      .filter(([, patterns]) => patterns.size > 1)
      .map(([stopId]) => stopId)
      .sort(compareText);
    if (!sharedStops.length) {
      limits.push(
        "no stop is published in at least two patterns, so no duplicate-observation query is possible",
      );
    }
    if (limits.length) {
      coverageLimits.push({
        bound,
        reason: limits.join("; "),
        status: incompleteCalls ? "partial" : "out-of-scope",
      });
    }
    for (const stopId of sharedStops) {
      const key = JSON.stringify([route, stopId]);
      const existing = queries.get(key);
      if (existing) {
        if (!existing.directions.includes(direction)) existing.directions.push(direction);
      } else {
        queries.set(key, { route, stopId, directions: [direction] });
      }
    }
  }

  return {
    shard,
    shards,
    availableBounds: multiPattern.length,
    targetBounds: selected.map(([bound]) => bound),
    queries: [...queries.values()]
      .map((query) => ({
        ...query,
        directions: [...query.directions].sort(compareText) as Array<"O" | "I">,
      }))
      .sort((a, b) => compareText(a.route, b.route) || compareText(a.stopId, b.stopId)),
    coverageLimits,
  };
}

export interface CtbRuntimeObservedCall {
  seq: number | null;
  etaSeq: number;
  destination: LocalizedNames;
  remark: LocalizedNames | null;
  candidatePatternKeys: string[];
}

export interface CtbRuntimeUnresolvedDuplicate {
  route: string;
  direction: "O" | "I";
  stopId: string;
  etaIso: string;
  state: Arrival["state"];
  dataTimestamp: string | null;
  remark: LocalizedNames | null;
  resolutionStatus: "ambiguous" | "unknown";
  observations: CtbRuntimeObservedCall[];
  observedPatternKeys: string[];
  candidatePatterns: Array<{
    patternKey: string;
    variant: number | null;
    gtfsProfileCount: number;
  }>;
  gtfsOverlap: boolean;
  gtfsSupportedPatternKeys: string[];
  gtfsOutsideWindowPatternKeys: string[];
  /** No determinate supported/outside fit; this includes unmapped and not-applicable profiles. */
  gtfsNotApplicablePatternKeys: string[];
}

function observationKey(arrival: Arrival): string {
  return JSON.stringify([
    serviceKey(arrival.service),
    arrival.stop.operator,
    arrival.stop.stopId,
    arrival.seq,
    arrival.etaSeq,
    arrival.etaIso,
    arrival.state,
    arrival.destination.en,
    arrival.destination.tc,
    arrival.arrivalOnly === true,
    arrival.dataTimestamp,
    arrival.remark?.en ?? "",
    arrival.remark?.tc ?? "",
  ]);
}

function uniqueObservations(observations: readonly Arrival[]): Arrival[] {
  const seen = new Set<string>();
  const unique: Arrival[] = [];
  for (const observation of observations) {
    const key = observationKey(observation);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(observation);
  }
  return unique;
}

function candidateKeys(entries: readonly RouteEntry[]): string[] {
  return [...new Set(entries.map(entryKey))].sort(compareText);
}

function patternKeys(entries: readonly RouteEntry[]): string[] {
  return candidateKeys(entries.filter((entry) => entry.operator === "CTB"));
}

/**
 * Find exact duplicated Citybus ETA announcements that remain unresolved after combining all
 * actual observations. Seq and destination are deliberately not grouping keys: they remain on
 * each observation and are evaluated together by the production resolver. A single ETA row with
 * several possible patterns is not promoted into a duplicate event, and no catalogue variant is
 * copied into the live feed to manufacture one.
 */
export function findCtbRuntimeUnresolvedDuplicates(
  arrivals: readonly Arrival[],
  catalogue: readonly RouteEntry[],
): CtbRuntimeUnresolvedDuplicate[] {
  const grouped = new Map<string, Arrival[]>();
  for (const parent of arrivals) {
    const rows = parent.alternatives?.length ? parent.alternatives : [parent];
    for (const arrival of rows) {
      if (arrival.service.kind !== "ctb" || !arrival.etaIso || !arrival.stop.stopId) continue;
      const key = JSON.stringify([
        serviceKey(arrival.service),
        arrival.stop.operator,
        arrival.stop.stopId,
        arrival.etaIso,
        arrival.state,
        arrival.dataTimestamp,
        arrival.remark?.en ?? "",
        arrival.remark?.tc ?? "",
      ]);
      grouped.set(key, [...(grouped.get(key) ?? []), arrival]);
    }
  }

  const findings: CtbRuntimeUnresolvedDuplicate[] = [];
  for (const groupedRows of grouped.values()) {
    const observations = uniqueObservations(groupedRows);
    if (observations.length < 2) continue;
    const first = observations[0]!;
    if (first.service.kind !== "ctb") continue;

    const individualCandidates = observations.map((observation) =>
      candidateKeys(
        resolveDeparture(
          { ...observation, alternatives: undefined, resolution: undefined },
          catalogue,
        ).candidates,
      ),
    );
    const identities = new Set(individualCandidates.map((keys) => keys.join("|")));
    if (identities.size < 2) continue;

    const resolution = resolveDeparture(
      { ...first, alternatives: observations, journeyAmbiguous: true, resolution: undefined },
      catalogue,
    );
    if (resolution.status === "resolved") continue;

    const candidates = resolution.candidates.filter((entry) => entry.operator === "CTB");
    const candidatePatternKeys = patternKeys(candidates);
    const supported = patternKeys(resolution.gtfsEvidence?.supported ?? []);
    const outsideWindow = patternKeys(resolution.gtfsEvidence?.outsideWindow ?? []);
    const determinate = new Set([...supported, ...outsideWindow]);
    const observedPatternKeys = [...new Set(individualCandidates.flatMap((keys) => keys))].sort(
      compareText,
    );

    findings.push({
      route: first.service.route,
      direction: first.service.direction,
      stopId: first.stop.stopId,
      etaIso: first.etaIso!,
      state: first.state,
      dataTimestamp: first.dataTimestamp,
      remark: first.remark,
      resolutionStatus: resolution.status,
      observations: observations.map((observation, index) => ({
        seq: observation.seq,
        etaSeq: observation.etaSeq,
        destination: observation.destination,
        remark: observation.remark,
        candidatePatternKeys: individualCandidates[index]!,
      })),
      observedPatternKeys,
      candidatePatterns: [
        ...new Map(
          candidates.map(
            (entry) =>
              [
                entryKey(entry),
                {
                  patternKey: entryKey(entry),
                  variant: entry.variant ?? null,
                  gtfsProfileCount: entry.gtfsSchedules?.length
                    ? entry.gtfsSchedules.length
                    : entry.gtfsSchedule
                      ? 1
                      : 0,
                },
              ] as const,
          ),
        ).values(),
      ].sort((a, b) => compareText(a.patternKey, b.patternKey)),
      gtfsOverlap: supported.length >= 2,
      gtfsSupportedPatternKeys: supported,
      gtfsOutsideWindowPatternKeys: outsideWindow,
      gtfsNotApplicablePatternKeys: candidatePatternKeys.filter((key) => !determinate.has(key)),
    });
  }

  return findings.sort(
    (a, b) =>
      compareText(a.etaIso, b.etaIso) ||
      compareText(a.route, b.route) ||
      compareText(a.stopId, b.stopId),
  );
}
