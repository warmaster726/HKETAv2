/**
 * The planner's calibration constants, in one place so the ranking can be tuned without
 * touching the search. Every time here is an *estimate* shown to the rider as such: the
 * published data has stop order and fares, but no stop-to-stop running times.
 */
import { haversineMeters } from "../geo.js";
import type { PlanPoint } from "./types.js";

/** Straight-line distance → likely walking distance in the streets of HK. */
export const STREET_FACTOR = 1.3;
/** Brisk walking pace, about 4.5 km/h. */
export const WALK_M_PER_MIN = 75;
/** Walk-to-stop radius for bus and minibus stops, metres of straight-line distance. */
export const BUS_ACCESS_M = 500;
/** Walk-to-station radius for MTR stations. */
export const MTR_ACCESS_M = 900;
/**
 * Longest walk between two different stops/stations to change vehicles, in estimated street
 * metres. At busy interchanges the alighting and boarding poles are often several hundred
 * metres apart, so a transfer may include a walk rather than requiring a shared kerb. Ranking
 * still accounts for the walking time.
 */
export const TRANSFER_WALK_M = 500;
/** Walking-only journeys are offered up to this straight-line distance. */
export const WALK_ONLY_MAX_M = 2000;

/** Bus running speed between stops, including traffic: about 16 km/h. */
export const BUS_M_PER_MIN = 267;
/** Extra time per stop for boarding and alighting on a bus. */
export const BUS_DWELL_MIN = 0.4;
/** MTR running time between adjacent stations (hk.eta uses 2.0–2.6). */
export const MTR_MIN_PER_SEGMENT = 2.5;

/** Fallback expected wait when no live prediction is known. */
export const BUS_WAIT_MIN = 8;
export const MTR_WAIT_MIN = 4;

/** Buffer for changing between two bus routes at a walkable transfer. */
export const BUS_TRANSFER_BUFFER_MIN = 2;
/** Buffer for changing lines in one MTR station (concourse and platform). */
export const MTR_INTERCHANGE_BUFFER_MIN = 4;
/** Walk between linked MTR stations (CEN↔HOK, TST↔ETS). */
export const MTR_LINK_WALK_MIN = 6;

/** Search depth: one to three vehicle rides. */
export const MAX_RIDES = 3;

export function streetMetres(a: PlanPoint, b: PlanPoint): number {
  return haversineMeters(a, b) * STREET_FACTOR;
}

export function walkMinutes(metres: number): number {
  return metres / WALK_M_PER_MIN;
}
