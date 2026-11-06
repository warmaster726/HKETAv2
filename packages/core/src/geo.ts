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

/** A position fix, as far as anything here cares about it. */
export interface Fix {
  lat: number;
  lng: number;
  accuracyM: number;
}

/**
 * Is this new fix worth re-centring the board for?
 *
 * A watched position reports constantly: a phone on a table sends a fix every second or two,
 * each a metre or two either side of the last one, and every one of them would re-cluster
 * fourteen thousand stops. So a fix only counts when it says something new — the device has
 * actually moved, or the accuracy has improved enough to change the "± 18 m" the card prints.
 *
 * `moveM` defaults below the gap between two stops on the same street (a Hong Kong kerb pair is
 * 20-40 m apart), so walking to the next stop still redraws the board; standing at one does not.
 */
export function shouldRecentre(last: Fix | null, next: Fix, moveM = 12): boolean {
  if (!last) return true;
  if (haversineMeters(last, next) >= moveM) return true;
  return next.accuracyM > 0 && next.accuracyM < last.accuracyM * 0.75;
}

/**
 * The fix to remember as the place the board was last moved to, or null when this one is
 * jitter and should be ignored.
 *
 * `last` here is the *baseline*, not the previous report: the one the list was last re-centred
 * on. The difference is the whole point of a threshold. Measured against the previous report,
 * a rider walking 3 m between fixes never crosses a 12 m threshold and the board silently stops
 * following them after the first step — which is what this app used to do. Measured over a
 * distance already covered, the fifth step crosses it.
 */
export function acceptedFix(last: Fix | null, next: Fix, moveM = 12): Fix | null {
  return shouldRecentre(last, next, moveM) ? next : null;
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
  return poleCodeOf(name).name
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toUpperCase();
}

/**
 * Split a stop name from the operator's pole code.
 *
 * KMB ends its names with a code — "(MK515)", "(KT512a)", "- YT914" — and the same stop
 * appears under several codes, so the code has to come off before two names can be
 * compared. Codes are a short letter prefix and two to four digits, optionally followed by
 * a lowercase variant letter; anything else in brackets is part of the name ("CENTRAL
 * (CENTRAL FERRY PIERS)", "TAI LAM TUNNEL BBI") and is left alone.
 */
export function poleCodeOf(name: { en: string; tc: string; sc?: string | null }): {
  name: string;
  code: string | null;
} {
  const raw = (name.en || name.tc || "").trim();
  const bracketed = raw.match(/^(.*?)\s*[\(（]\s*([A-Z]{1,3}\d{2,4}[a-z]?)\s*[\)）]\s*$/);
  if (bracketed) return { name: bracketed[1]!.trim(), code: bracketed[2]! };

  const dashed = raw.match(/^(.*?)\s*[-–—]\s*([A-Z]{1,3}\d{2,4}[a-z]?)\s*$/);
  if (dashed) return { name: dashed[1]!.trim(), code: dashed[2]! };

  return { name: raw, code: null };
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
 * Bus or minibus.
 *
 * Franchised buses (KMB, LWB, Citybus) and green minibuses are different worlds: they stop
 * at different kerbs, are published under different names, and a rider choosing between
 * them is making a different decision. They are never combined into one row.
 */
export type StopKind = "bus" | "minibus";

export function stopKind(
  value: { operator?: StopInfo["operator"]; operators?: StopInfo["operator"][] },
): StopKind {
  const operators = value.operators ?? (value.operator ? [value.operator] : []);
  return operators.length > 0 && operators.every((op) => op === "GMB") ? "minibus" : "bus";
}

/** Defaults, exported so callers and tests agree on one set of numbers. */
export const CLUSTER_DEFAULTS = {
  /** Poles this close are one physical kerb, whatever they are called. */
  withinM: 20,
  /** Poles with the identical name up to this far apart are one stop. */
  sameNameM: 50,
};


/* ------------------------------------------------------------------ spatial grid -- */

/**
 * A lat/lng bucket index over the stop directory.
 *
 * "Which stops are within 200 m of here" is asked once per search candidate, and answering
 * it by measuring every one of the 14k stops costs more than the search itself. A grid of
 * ~400 m cells turns it into a handful of array lookups: at most nine cells hold every stop
 * that could possibly be in range.
 *
 * Built once per stop array (the directory is immutable while loaded) and cached by identity.
 */
interface StopGrid {
  cellDeg: number;
  buckets: Map<string, StopInfo[]>;
}

const GRID_CELL_DEG = 0.004; // ≈ 445 m north–south at Hong Kong's latitude
const grids = new WeakMap<readonly StopInfo[], StopGrid>();

function cellKey(lat: number, lng: number, cellDeg: number): string {
  return `${Math.floor(lat / cellDeg)}:${Math.floor(lng / cellDeg)}`;
}

export function buildStopGrid(stops: readonly StopInfo[], cellDeg = GRID_CELL_DEG): StopGrid {
  const buckets = new Map<string, StopInfo[]>();
  for (const stop of stops) {
    const key = cellKey(stop.lat, stop.lng, cellDeg);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(stop);
    else buckets.set(key, [stop]);
  }
  return { cellDeg, buckets };
}

/** The grid for this directory, built on first use and reused after that. */
export function gridOf(stops: readonly StopInfo[]): StopGrid {
  const cached = grids.get(stops);
  if (cached) return cached;
  const grid = buildStopGrid(stops);
  grids.set(stops, grid);
  return grid;
}

/**
 * Every stop in the cells that could hold something within `meters` of `point`.
 *
 * Deliberately a superset — callers still measure exact distances. The point is to never
 * measure 14,000 of them to find the twelve that are close.
 */
export function stopsWithin(
  grid: StopGrid,
  point: { lat: number; lng: number },
  meters: number,
): StopInfo[] {
  const dLat = meters / 111_320;
  const cosLat = Math.max(0.2, Math.cos((point.lat * Math.PI) / 180));
  const dLng = meters / (111_320 * cosLat);

  const minLat = Math.floor((point.lat - dLat) / grid.cellDeg);
  const maxLat = Math.floor((point.lat + dLat) / grid.cellDeg);
  const minLng = Math.floor((point.lng - dLng) / grid.cellDeg);
  const maxLng = Math.floor((point.lng + dLng) / grid.cellDeg);

  const out: StopInfo[] = [];
  for (let latCell = minLat; latCell <= maxLat; latCell += 1) {
    for (let lngCell = minLng; lngCell <= maxLng; lngCell += 1) {
      const bucket = grid.buckets.get(`${latCell}:${lngCell}`);
      if (bucket) out.push(...bucket);
    }
  }
  return out;
}

/**
 * Group nearby stops that are the same physical kerb.
 *
 * This is the "select a bus stop" unit in the UI: a passenger standing at a kerb sees one
 * stop with the operator badges that serve it — but each operator is still queried with its
 * own stop id, because KMB, Citybus and GMB publish different ids for the same pole.
 *
 * Two rules, deliberately tight:
 *
 *  1. Same name — operators name one kerb differently ("STAR FERRY, HARBOUR CITY (YT905)"
 *     is Tsim Sha Tsui's Citybus stop), so identical names within `sameNameM` combine.
 *  2. Same spot — anything within `withinM` combines even under a different name, because
 *     at that distance it is one place and not two.
 *
 * Anything further apart stays its own row even when the name matches: KMB reuses one name
 * for poles on opposite sides of a road (YT905–YT915 at 8 m, YT900–YT904 at 79 m), and
 * folding those together put one direction's routes on the other direction's stop.
 * Buses and minibuses are never combined at all.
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
     * A pre-narrowed set of stops to consider (see `stopsWithin`). Optional: without it the
     * whole directory is measured, which is right for the nearby list but far too expensive
     * to repeat once per search candidate.
     */
    pool?: readonly StopInfo[];
  } = {},
): StopCluster[] {
  const {
    maxMeters = 500,
    withinM = CLUSTER_DEFAULTS.withinM,
    maxClusters = 8,
    maxPoles = 12,
    sameNameM = CLUSTER_DEFAULTS.sameNameM,
    pool = stops,
  } = opts;

  const candidates: SelectedStop[] = [];
  for (const stop of pool) {
    const distanceM = haversineMeters(point, stop);
    if (distanceM <= maxMeters) candidates.push({ ...stop, distanceM });
  }
  candidates.sort((a, b) => a.distanceM - b.distanceM);

  const clusters: StopCluster[] = [];
  for (const stop of candidates) {
    const kind = stopKind(stop);
    const key = stopNameBase(stop.name);
    const home = clusters.find((c) => {
      // Bus and minibus stops are never one row, even at the same coordinates.
      if (stopKind(c) !== kind) return false;
      if (haversineMeters(c, stop) <= withinM) return true;
      if (!key || stopNameBase(c.name) !== key) return false;
      // Same name: measured to the nearest pole carrying it, so a cluster anchored on one
      // pole still accepts the next one along instead of splitting the stop in two.
      return c.poles.some(
        (pole) => stopNameBase(pole.name) === key && haversineMeters(pole, stop) <= sameNameM,
      );
    });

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
