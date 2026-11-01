import type { StopInfo } from "./types.js";

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface NearbyStop extends StopInfo {
  distanceM: number;
}

/**
 * Nearest-k stops within a radius.
 *
 * A linear scan over ~12k stops costs ~1-2 ms, which is fine for on-demand
 * geolocation updates. If we later want "search as you drag the map", swap this
 * for a flatbush index built once at load time — the signature stays the same.
 */
export function nearestStops(
  stops: readonly StopInfo[],
  point: { lat: number; lng: number },
  opts: { limit?: number; maxMeters?: number } = {},
): NearbyStop[] {
  const { limit = 5, maxMeters = 400 } = opts;
  const scored: NearbyStop[] = [];
  for (const stop of stops) {
    const distanceM = haversineMeters(point, stop);
    if (distanceM <= maxMeters) scored.push({ ...stop, distanceM });
  }
  scored.sort((a, b) => a.distanceM - b.distanceM);
  return scored.slice(0, limit);
}

/**
 * Deduplicate stops that are physically the same kerb but published by two
 * operators (KMB + CTB often share a pole). Keeps the closest of each cluster so
 * the board doesn't show "Central Ferry" three times.
 */
export function dedupeStopsByProximity(stops: readonly NearbyStop[], withinM = 25): NearbyStop[] {
  const kept: NearbyStop[] = [];
  for (const stop of stops) {
    if (!kept.some((k) => haversineMeters(k, stop) <= withinM)) kept.push(stop);
  }
  return kept;
}

export interface SelectedStop extends StopInfo {
  distanceM: number;
}

/**
 * Choose the stops worth querying around a point.
 *
 * Two operators commonly share one kerb, and querying both is CORRECT (their ETAs
 * come from different APIs) — but we don't want three near-identical stops from the
 * SAME operator, so only the closest one per operator within `sameOperatorM` is
 * kept. Do not use `dedupeStopsByProximity` for this: it hides one operator's stop
 * behind the other's.
 */
export function selectNearbyStops(
  stops: readonly StopInfo[],
  point: { lat: number; lng: number },
  opts: { maxMeters?: number; maxStops?: number; sameOperatorM?: number } = {},
): SelectedStop[] {
  const { maxMeters = 500, maxStops = 6, sameOperatorM = 30 } = opts;

  const candidates: SelectedStop[] = [];
  for (const stop of stops) {
    const distanceM = haversineMeters(point, stop);
    if (distanceM <= maxMeters) candidates.push({ ...stop, distanceM });
  }
  candidates.sort((a, b) => a.distanceM - b.distanceM);

  const accepted: SelectedStop[] = [];
  for (const candidate of candidates) {
    if (accepted.length >= maxStops) break;
    const duplicate = accepted.some(
      (a) => a.operator === candidate.operator && haversineMeters(a, candidate) <= sameOperatorM,
    );
    if (!duplicate) accepted.push(candidate);
  }
  return accepted;
}

/**
 * The name of a stop with its pole code removed.
 *
 * Operators name every pole separately ("NELSON STREET MONG KOK (MK515)",
 * "STAR FERRY, HARBOUR CITY (YT914)"), so two poles of the same stop look like two
 * different places to a plain string comparison. Stripping a trailing parenthetical or
 * dash-code leaves the name a passenger would actually say.
 */
export function stopNameBase(name: { en: string; tc: string; sc?: string | null }): string {
  const raw = name.en || name.tc || "";
  return raw
    .replace(/\s*[\(（]\s*[A-Za-z]{1,4}\d{2,4}\s*[\)）]\s*$/i, "")
    .replace(/\s*[-–—]\s*[A-Za-z]{1,4}\d{2,4}\s*$/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toUpperCase();
}

/** A physical stop, which two or three operators may publish separately. */
export interface StopCluster {
  id: string;
  /** Nearest member decides the primary name and distance. */
  name: StopInfo["name"];
  lat: number;
  lng: number;
  distanceM: number;
  /** One entry per operator serving this kerb — used for display and pinning. */
  members: SelectedStop[];
  /**
   * EVERY stop within the kerb radius, not just one per operator.
   *
   * Operators publish one id per physical pole, and busy places have many poles a few
   * metres apart: Tsim Sha Tsui (Star Ferry) has eight KMB poles within 40 m carrying
   * 11 different routes between them (YT905 = HK1, YT907 = 5C/5P, YT910 = 7, …).
   * Querying only the nearest pole per operator silently deleted 9 of those 11 routes.
   * This is the list to fetch from; `members` is the list to display.
   */
  poles: SelectedStop[];
  operators: StopInfo["operator"][];
}

/**
 * Group nearby stops that are the same physical kerb.
 *
 * This is the "select a bus stop" unit in the UI: a passenger standing at Central
 * Ferry sees one stop with three operator badges, not three separate rows with the
 * same name — but each operator still has to be queried with its own stop id,
 * because KMB, Citybus and GMB publish different ids for the same pole.
 */
export function clusterNearbyStops(
  stops: readonly StopInfo[],
  point: { lat: number; lng: number },
  opts: {
    maxMeters?: number;
    withinM?: number;
    maxClusters?: number;
    maxPoles?: number;
    /** Same-name poles further apart than `withinM` still combine out to this radius. */
    sameNameM?: number;
    /**
     * Ceiling on how wide one cluster may grow. Without it, linking pole-to-pole would
     * walk a whole avenue of stops 40 m at a time into a single row.
     */
    maxClusterM?: number;
  } = {},
): StopCluster[] {
  const {
    maxMeters = 500,
    withinM = 40,
    maxClusters = 8,
    maxPoles = 12,
    sameNameM = 150,
    maxClusterM = 120,
  } = opts;

  const candidates: SelectedStop[] = [];
  for (const stop of stops) {
    const distanceM = haversineMeters(point, stop);
    if (distanceM <= maxMeters) candidates.push({ ...stop, distanceM });
  }
  candidates.sort((a, b) => a.distanceM - b.distanceM);

  const clusters: StopCluster[] = [];
  for (const stop of candidates) {
    // Two ways to belong to a cluster: you are physically at the same kerb, or you carry
    // the same stop name within a short walk — operators publish separate ids (and
    // separate poles) for one place, and a rider should see one row, not three.
    //
    // Distance is measured to the nearest *existing pole*, not to the anchor, otherwise a
    // row of poles 40–70 m apart (Soy Street, Mong Kok) splits into several look-alike
    // rows. `maxClusterM` keeps that from chaining along a whole street.
    const key = stopNameBase(stop.name);
    const home =
      clusters.find((c) => haversineMeters(c, stop) <= withinM) ??
      (key
        ? clusters.find((c) => {
            if (stopNameBase(c.name) !== key) return false;
            // Measured to the nearest pole of that name, so a cluster anchored on one pole
            // still accepts the pole 50 m along rather than splitting the stop in two.
            return (
              c.poles.some((pole) => stopNameBase(pole.name) === key && haversineMeters(pole, stop) <= sameNameM) &&
              haversineMeters(c, stop) <= maxClusterM
            );
          })
        : undefined);
    if (home) {
      // Every pole is kept (candidates are distance-sorted, so this stays ordered),
      // because each pole serves a different set of routes.
      if (!home.poles.some((p) => p.operator === stop.operator && p.stopId === stop.stopId)) {
        if (home.poles.length < maxPoles) home.poles.push(stop);
      }
      // One member per operator — the closest.
      if (!home.members.some((m) => m.operator === stop.operator)) {
        home.members.push(stop);
        home.operators.push(stop.operator);
      }
      continue;
    }
    if (clusters.length >= maxClusters) continue;
    clusters.push({
      id: `${stop.operator}:${stop.stopId}`,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
      distanceM: stop.distanceM,
      members: [stop],
      poles: [stop],
      operators: [stop.operator],
    });
  }

  return clusters;
}
