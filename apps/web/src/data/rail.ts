import { haversineMeters } from "@hkbus/core";
import type { Lang } from "../i18n.js";
import { getJson } from "../api.js";

export const RAIL_RADIUS_M = 1_000;
export const MAX_MTR_STATIONS = 2;
export const MAX_LIGHT_RAIL_STOPS = 3;

const RAIL_INDEX_PATH = `/data/rail-stations.index.json?v=${__RAIL_TAG__}`;
const MTR_NEXT_TRAIN_BASE = "https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php";
const LIGHT_RAIL_NEXT_TRAIN_BASE = "https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule";

export interface RailName {
  en: string;
  tc: string;
}

export interface MtrRailStation {
  stationCode: string;
  name: RailName;
  lat: number;
  lng: number;
  /** Every MTR line served at this station, not only the line used for selection. */
  lines: string[];
}

export interface LightRailStop {
  stationId: string;
  name: RailName;
  lat: number;
  lng: number;
  /** Every Light Rail route published for this stop. */
  routes: string[];
}

export interface RailStationIndex {
  schemaVersion: 1;
  sources: Record<string, unknown>;
  mtrStations: MtrRailStation[];
  lightRailStops: LightRailStop[];
}

export type NearbyMtrStation = MtrRailStation & { distanceM: number };
export type NearbyLightRailStop = LightRailStop & { distanceM: number };

export interface NearbyRailLocations {
  mtr: NearbyMtrStation[];
  lightRail: NearbyLightRailStop[];
}

export interface MtrTrainArrival {
  direction: "UP" | "DOWN";
  sequence: number;
  destinationCode: string;
  platform: string;
  etaMinutes: number | null;
  time: string;
}

/** Current-feed bound metadata with no usable ETA; never carries a train time. */
export interface MtrUnavailableBound {
  direction: "UP" | "DOWN";
  destinationCode: string;
  platform: string;
}

export interface MtrScheduleResponse {
  status?: number | string;
  data?: Record<string, unknown>;
}

export interface LightRailTrainArrival {
  platformId: string;
  routeNo: string;
  destinationEn: string;
  destinationTc: string;
  timeEn: string;
  timeTc: string;
  special: boolean;
  arrivalDeparture: string;
  remarkEn: string;
  remarkTc: string;
}

export interface LightRailScheduleResponse {
  status?: number | string;
  platform_list?: unknown[];
}

export interface MtrScheduleResult {
  stationCode: string;
  lineCode: string;
  response: MtrScheduleResponse | null;
  failed: boolean;
}

export interface LightRailScheduleResult {
  stationId: string;
  response: LightRailScheduleResponse | null;
  failed: boolean;
}

export interface RailScheduleSnapshot {
  mtr: MtrScheduleResult[];
  lightRail: LightRailScheduleResult[];
  requested: number;
  failedRequests: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

function isName(value: unknown): value is RailName {
  return isRecord(value) && typeof value.en === "string" && typeof value.tc === "string";
}

function isMtrStation(value: unknown): value is MtrRailStation {
  return (
    isRecord(value) &&
    typeof value.stationCode === "string" &&
    isName(value.name) &&
    typeof value.lat === "number" &&
    typeof value.lng === "number" &&
    Array.isArray(value.lines) &&
    value.lines.length > 0 &&
    value.lines.every((line) => typeof line === "string")
  );
}

function isLightRailStop(value: unknown): value is LightRailStop {
  return (
    isRecord(value) &&
    typeof value.stationId === "string" &&
    isName(value.name) &&
    typeof value.lat === "number" &&
    typeof value.lng === "number" &&
    Array.isArray(value.routes) &&
    value.routes.length > 0 &&
    value.routes.every((route) => typeof route === "string")
  );
}

function isRailStationIndex(value: unknown): value is RailStationIndex {
  return (
    isRecord(value) &&
    value.schemaVersion === 1 &&
    isRecord(value.sources) &&
    Array.isArray(value.mtrStations) &&
    value.mtrStations.length === 97 &&
    value.mtrStations.every(isMtrStation) &&
    Array.isArray(value.lightRailStops) &&
    value.lightRailStops.length === 68 &&
    value.lightRailStops.every(isLightRailStop)
  );
}

/** Load the small, build-tagged official coordinate index shipped with the app. */
export async function loadRailStationIndex(signal?: AbortSignal): Promise<RailStationIndex> {
  const response = await fetch(RAIL_INDEX_PATH, {
    signal,
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Rail location index returned HTTP ${response.status}`);
  const value: unknown = await response.json();
  if (!isRailStationIndex(value)) throw new Error("Rail location index has an unexpected shape");
  return value;
}

function chooseNearestWithNewServices<T extends { lat: number; lng: number }>(
  rows: readonly T[],
  point: { lat: number; lng: number },
  maxDistanceM: number,
  maxRows: number,
  servicesOf: (row: T) => readonly string[],
  idOf: (row: T) => string,
): Array<T & { distanceM: number }> {
  const candidates = rows
    .map((row) => ({ row, distanceM: haversineMeters(point, row) }))
    .filter(({ distanceM }) => distanceM <= maxDistanceM)
    .sort((a, b) => a.distanceM - b.distanceM || idOf(a.row).localeCompare(idOf(b.row)));

  const selected: Array<T & { distanceM: number }> = [];
  const represented = new Set<string>();
  for (const { row, distanceM } of candidates) {
    if (selected.length >= maxRows) break;
    const services = [...new Set(servicesOf(row).filter(Boolean))];
    if (!services.some((service) => !represented.has(service))) continue;
    selected.push({ ...row, distanceM });
    for (const service of services) represented.add(service);
  }
  return selected;
}

/**
 * Nearest-first rail selection with line/route diversity, within a straight-line radius.
 *
 * A selected interchange represents every line at that station. Later candidates that add no
 * new line/route are skipped, so the capped panel shows a broader local service sample.
 */
export function selectNearbyRailLocations(
  index: RailStationIndex,
  point: { lat: number; lng: number },
  maxDistanceM = RAIL_RADIUS_M,
): NearbyRailLocations {
  return {
    mtr: chooseNearestWithNewServices(
      index.mtrStations,
      point,
      maxDistanceM,
      MAX_MTR_STATIONS,
      (station) => station.lines,
      (station) => station.stationCode,
    ),
    lightRail: chooseNearestWithNewServices(
      index.lightRailStops,
      point,
      maxDistanceM,
      MAX_LIGHT_RAIL_STOPS,
      (stop) => stop.routes,
      (stop) => stop.stationId,
    ),
  };
}

export function mtrNextTrainUrl(lineCode: string, stationCode: string, lang: Lang): string {
  const query = new URLSearchParams({
    line: lineCode,
    sta: stationCode,
    lang: lang === "tc" ? "tc" : "en",
  });
  return `${MTR_NEXT_TRAIN_BASE}?${query.toString()}`;
}

/** `with_special=1` is required to include Light Rail special-route departures. */
export function lightRailNextTrainUrl(stationId: string): string {
  const query = new URLSearchParams({ station_id: stationId, with_special: "1" });
  return `${LIGHT_RAIL_NEXT_TRAIN_BASE}?${query.toString()}`;
}

function integerOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== "string" || !/^-?\d+$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Keep direction groups distinct even if trains in the same direction have different destinations. */
export function groupMtrArrivalsByDirection(arrivals: readonly MtrTrainArrival[]) {
  const grouped: Record<MtrTrainArrival["direction"], MtrTrainArrival[]> = { UP: [], DOWN: [] };
  for (const arrival of arrivals) grouped[arrival.direction].push(arrival);

  return (["UP", "DOWN"] as const).flatMap((direction) =>
    grouped[direction].length > 0 ? [{ direction, arrivals: grouped[direction] }] : [],
  );
}

/** Group trains going to the same destination without combining distinct branch termini. */
export function groupMtrArrivalsByDestination(arrivals: readonly MtrTrainArrival[]) {
  const grouped = new Map<string, MtrTrainArrival[]>();
  for (const arrival of arrivals) {
    const trains = grouped.get(arrival.destinationCode) ?? [];
    trains.push(arrival);
    grouped.set(arrival.destinationCode, trains);
  }
  return [...grouped].map(([destinationCode, trains]) => ({
    destinationCode,
    arrivals: trains,
  }));
}

function mtrStationRecord(
  response: MtrScheduleResponse | null | undefined,
  lineCode: string,
  stationCode: string,
): Record<string, unknown> | null {
  if (!response || (response.status !== undefined && String(response.status) !== "1")) return null;
  const data = isRecord(response.data) ? response.data : null;
  return data && isRecord(data[`${lineCode}-${stationCode}`])
    ? (data[`${lineCode}-${stationCode}`] as Record<string, unknown>)
    : null;
}

/** Normalize one MTR line/station response while retaining both directions and all trains. */
function parseMtrArrivals(station: Record<string, unknown>): MtrTrainArrival[] {
  const arrivals: MtrTrainArrival[] = [];
  for (const direction of ["UP", "DOWN"] as const) {
    const rows = station[direction];
    if (!Array.isArray(rows)) continue;
    rows.forEach((value, index) => {
      if (!isRecord(value) || nonEmptyString(value.valid).toUpperCase() !== "Y") return;
      arrivals.push({
        direction,
        sequence: integerOrNull(value.seq) ?? index + 1,
        destinationCode: nonEmptyString(value.dest),
        platform: nonEmptyString(value.plat),
        etaMinutes: integerOrNull(value.ttnt),
        time: nonEmptyString(value.time),
      });
    });
  }
  return arrivals;
}

export function mtrArrivalsFor(
  response: MtrScheduleResponse | null | undefined,
  lineCode: string,
  stationCode: string,
): MtrTrainArrival[] {
  const station = mtrStationRecord(response, lineCode, stationCode);
  if (!station) return [];
  return parseMtrArrivals(station);
}

/**
 * Keep current-feed platform/destination metadata for a direction with no valid train ETA.
 *
 * The feed's data-absence and last-train examples may have empty/missing direction arrays. In
 * that case the bound is still represented, but unknown platform/destination values stay blank
 * so the UI can mark them unavailable rather than borrowing a previous train's details.
 */
function parseMtrUnavailableBounds(
  station: Record<string, unknown>,
  arrivals: readonly MtrTrainArrival[],
): MtrUnavailableBound[] {
  const noStationTime = [station.curr_time, station.sys_time]
    .some((value) => nonEmptyString(value) === "-");
  const unavailable: MtrUnavailableBound[] = [];
  for (const direction of ["UP", "DOWN"] as const) {
    if (arrivals.some((arrival) => arrival.direction === direction)) continue;

    const rows = station[direction];
    if (!Array.isArray(rows)) {
      // Missing direction arrays are not evidence of a bound at a normal live station (e.g. a
      // line terminus). The documented data-absence payload is different: both station clocks
      // are "-", so retain the unavailable directions even though the arrays are omitted.
      if (noStationTime) unavailable.push({ direction, destinationCode: "", platform: "" });
      continue;
    }

    const metadata = rows.flatMap((value): MtrUnavailableBound[] => {
      if (!isRecord(value) || nonEmptyString(value.valid).toUpperCase() === "Y") return [];
      const bound = {
        direction,
        destinationCode: nonEmptyString(value.dest),
        platform: nonEmptyString(value.plat),
      };
      return bound.destinationCode || bound.platform ? [bound] : [];
    });

    if (metadata.length === 0) {
      unavailable.push({ direction, destinationCode: "", platform: "" });
      continue;
    }

    const seen = new Set<string>();
    for (const bound of metadata) {
      const key = `${bound.destinationCode}\u0000${bound.platform}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unavailable.push(bound);
    }
  }
  return unavailable;
}

export function mtrUnavailableBoundsFor(
  response: MtrScheduleResponse | null | undefined,
  lineCode: string,
  stationCode: string,
): MtrUnavailableBound[] | null {
  const station = mtrStationRecord(response, lineCode, stationCode);
  if (!station) return null;
  return parseMtrUnavailableBounds(station, parseMtrArrivals(station));
}

export interface MtrArrivalsAndBounds {
  arrivals: MtrTrainArrival[];
  unavailableBounds: MtrUnavailableBound[] | null;
}

/**
 * Both halves of one MTR line/station response, parsed in a single pass.
 *
 * The panel needs the trains and the no-ETA bounds for the same response; calling
 * `mtrArrivalsFor` and `mtrUnavailableBoundsFor` separately walked the feed twice.
 */
export function mtrArrivalsAndBoundsFor(
  response: MtrScheduleResponse | null | undefined,
  lineCode: string,
  stationCode: string,
): MtrArrivalsAndBounds {
  const station = mtrStationRecord(response, lineCode, stationCode);
  if (!station) return { arrivals: [], unavailableBounds: null };
  const arrivals = parseMtrArrivals(station);
  return { arrivals, unavailableBounds: parseMtrUnavailableBounds(station, arrivals) };
}

/** Flatten a Light Rail response into per-platform trains, keeping special-route flags. */
export function lightRailArrivals(
  response: LightRailScheduleResponse | null | undefined,
): LightRailTrainArrival[] {
  if (!response || (response.status !== undefined && String(response.status) !== "1")) return [];
  if (!Array.isArray(response.platform_list)) return [];

  const arrivals: LightRailTrainArrival[] = [];
  for (const platform of response.platform_list) {
    if (!isRecord(platform) || !Array.isArray(platform.route_list)) continue;
    const platformId = nonEmptyString(platform.platform_id);
    for (const value of platform.route_list) {
      if (!isRecord(value)) continue;
      const routeNo = nonEmptyString(value.route_no);
      if (!routeNo) continue;
      arrivals.push({
        platformId,
        routeNo,
        destinationEn: nonEmptyString(value.dest_en),
        destinationTc: nonEmptyString(value.dest_ch),
        timeEn: nonEmptyString(value.time_en),
        timeTc: nonEmptyString(value.time_ch),
        special: integerOrNull(value.special) === 1,
        arrivalDeparture: nonEmptyString(value.arrival_departure),
        remarkEn: nonEmptyString(value.routeRemarkEng2),
        remarkTc: nonEmptyString(value.routeRemarkChi2),
      });
    }
  }
  return arrivals;
}

export async function fetchRailScheduleSnapshot(
  locations: NearbyRailLocations,
  lang: Lang,
  signal?: AbortSignal,
): Promise<RailScheduleSnapshot> {
  const mtrRequests = locations.mtr.flatMap((station) =>
    station.lines.map((lineCode) => ({ stationCode: station.stationCode, lineCode })),
  );
  const lightRailRequests = locations.lightRail.map((stop) => ({ stationId: stop.stationId }));

  // MTR and Light Rail are independent feeds: run them together so the panel waits for the
  // slower of the two, not the sum of both.
  const [mtr, lightRail] = await Promise.all([
    Promise.all(
      mtrRequests.map(async ({ stationCode, lineCode }): Promise<MtrScheduleResult> => {
        try {
          const response = await getJson<MtrScheduleResponse>(
            mtrNextTrainUrl(lineCode, stationCode, lang),
            signal,
          );
          return { stationCode, lineCode, response, failed: false };
        } catch (error) {
          if (signal?.aborted) throw error;
          return { stationCode, lineCode, response: null, failed: true };
        }
      }),
    ),
    Promise.all(
      lightRailRequests.map(async ({ stationId }): Promise<LightRailScheduleResult> => {
        try {
          const response = await getJson<LightRailScheduleResponse>(
            lightRailNextTrainUrl(stationId),
            signal,
          );
          return { stationId, response, failed: false };
        } catch (error) {
          if (signal?.aborted) throw error;
          return { stationId, response: null, failed: true };
        }
      }),
    ),
  ]);

  if (signal?.aborted) throw new DOMException("Rail arrival request was cancelled", "AbortError");

  const failedRequests = mtr.filter((result) => result.failed).length +
    lightRail.filter((result) => result.failed).length;
  return {
    mtr,
    lightRail,
    requested: mtr.length + lightRail.length,
    failedRequests,
  };
}
