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
