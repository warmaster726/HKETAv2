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

export interface MtrLinePath {
  lineCode: string;
  /** Official MTR CSV direction label, e.g. DT, UT, LMC-DT or TKS-UT. */
  directionCode: string;
  /** Station codes in the exact order published by MTR. Branches have separate paths. */
  stationCodes: string[];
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
  schemaVersion: 2;
  sources: Record<string, unknown>;
  mtrStations: MtrRailStation[];
  mtrLinePaths: MtrLinePath[];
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

function isMtrLinePath(value: unknown): value is MtrLinePath {
  return (
    isRecord(value) &&
    typeof value.lineCode === "string" &&
    typeof value.directionCode === "string" &&
    value.directionCode.length > 0 &&
    Array.isArray(value.stationCodes) &&
    value.stationCodes.length >= 2 &&
    value.stationCodes.every((stationCode) => typeof stationCode === "string")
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
  if (
    !isRecord(value) ||
    value.schemaVersion !== 2 ||
    !isRecord(value.sources) ||
    !Array.isArray(value.mtrStations) ||
    value.mtrStations.length !== 97 ||
    !value.mtrStations.every(isMtrStation) ||
    !Array.isArray(value.mtrLinePaths) ||
    value.mtrLinePaths.length === 0 ||
    !value.mtrLinePaths.every(isMtrLinePath) ||
    !Array.isArray(value.lightRailStops) ||
    value.lightRailStops.length !== 68 ||
    !value.lightRailStops.every(isLightRailStop)
  ) return false;

  const stationCodes = new Set(value.mtrStations.map((station) => station.stationCode));
  const lineCodes = new Set(value.mtrStations.flatMap((station) => station.lines));
  return value.mtrLinePaths.every(
    (path) => lineCodes.has(path.lineCode) && path.stationCodes.every((stationCode) => stationCodes.has(stationCode)),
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

export function fetchMtrStationSchedule(
  lineCode: string,
  stationCode: string,
  lang: Lang,
  signal?: AbortSignal,
): Promise<MtrScheduleResponse> {
  return getJson<MtrScheduleResponse>(mtrNextTrainUrl(lineCode, stationCode, lang), signal);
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

/**
 * Resolve the official ordered station segment from a selected station to the train's
 * published destination. MTR direction arrays are not the direction labels in its CSV, so
 * branch selection uses the destination code and the official path instead of guessing a
 * UP/DOWN-to-DT/UT mapping.
 */
export function mtrTracePath(
  index: RailStationIndex,
  lineCode: string,
  originStationCode: string,
  destinationCode: string,
): string[] | null {
  const candidates = index.mtrLinePaths.flatMap((path) => {
    if (path.lineCode !== lineCode) return [];
    const originIndex = path.stationCodes.indexOf(originStationCode);
    if (originIndex < 0) return [];
    const destinationIndex = path.stationCodes.indexOf(destinationCode, originIndex + 1);
    if (destinationIndex <= originIndex) return [];
    return [{
      stations: path.stationCodes.slice(originIndex, destinationIndex + 1),
      endsAtPublishedTerminus: destinationIndex === path.stationCodes.length - 1,
    }];
  });
  if (candidates.length === 0) return null;

  // A branch-specific endpoint is stronger evidence than a longer shared trunk path. If the
  // destination is a short-turn station inside a path, all candidate segments must agree.
  const exactTerminal = candidates.filter((candidate) => candidate.endsAtPublishedTerminus);
  const preferred = exactTerminal.length > 0 ? exactTerminal : candidates;
  const segments = new Map(preferred.map((candidate) => [candidate.stations.join("/"), candidate.stations]));
  return segments.size === 1 ? [...segments.values()][0]! : null;
}

/**
 * Best-effort train matching at the next station. The official feed has no train identifier,
 * so require the same API direction and destination, then advance in schedule order using the
 * earliest ETA that has not already passed the previous station's prediction. `seq` breaks
 * ties and orders responses that have no ETA. A gap is preferable to showing a backwards ETA.
 */
export function matchMtrTraceArrival(
  arrivals: readonly MtrTrainArrival[],
  selected: Pick<MtrTrainArrival, "direction" | "destinationCode">,
  previousEtaMinutes: number | null,
): MtrTrainArrival | null {
  const matching = arrivals.filter(
    (arrival) => arrival.direction === selected.direction && arrival.destinationCode === selected.destinationCode,
  );
  const notEarlier = previousEtaMinutes === null
    ? matching
    : matching.filter(
        (arrival) => arrival.etaMinutes !== null && arrival.etaMinutes >= previousEtaMinutes,
      );
  return [...notEarlier].sort((a, b) => {
    if (a.etaMinutes !== null && b.etaMinutes !== null && a.etaMinutes !== b.etaMinutes) {
      return a.etaMinutes - b.etaMinutes;
    }
    if (a.etaMinutes !== null && b.etaMinutes === null) return -1;
    if (a.etaMinutes === null && b.etaMinutes !== null) return 1;
    return a.sequence - b.sequence;
  })[0] ?? null;
}

/** Normalize one MTR line/station response while retaining both directions and all trains. */
export function mtrArrivalsFor(
  response: MtrScheduleResponse | null | undefined,
  lineCode: string,
  stationCode: string,
): MtrTrainArrival[] {
  if (!response || (response.status !== undefined && String(response.status) !== "1")) return [];
  const data = isRecord(response.data) ? response.data : null;
  const station = data && isRecord(data[`${lineCode}-${stationCode}`])
    ? (data[`${lineCode}-${stationCode}`] as Record<string, unknown>)
    : null;
  if (!station) return [];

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

  const mtr = await Promise.all(
    mtrRequests.map(async ({ stationCode, lineCode }): Promise<MtrScheduleResult> => {
      try {
        const response = await fetchMtrStationSchedule(lineCode, stationCode, lang, signal);
        return { stationCode, lineCode, response, failed: false };
      } catch (error) {
        if (signal?.aborted) throw error;
        return { stationCode, lineCode, response: null, failed: true };
      }
    }),
  );

  const lightRail = await Promise.all(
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
  );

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
