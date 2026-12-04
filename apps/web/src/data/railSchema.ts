import type { RailStationIndex } from "./railTypes.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isName(value: unknown): boolean {
  return isRecord(value) && typeof value.en === "string" && value.en.trim().length > 0 &&
    typeof value.tc === "string" && value.tc.trim().length > 0;
}

function isMtrStation(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.stationCode === "string" && value.stationCode.trim().length > 0 &&
    isName(value.name) &&
    typeof value.lat === "number" && Number.isFinite(value.lat) && value.lat > 21 && value.lat < 24 &&
    typeof value.lng === "number" && Number.isFinite(value.lng) && value.lng > 112 && value.lng < 116 &&
    Array.isArray(value.lines) && value.lines.length > 0 &&
    value.lines.every((line) => typeof line === "string" && line.trim().length > 0) &&
    new Set(value.lines).size === value.lines.length;
}

function isLightRailStop(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.stationId === "string" && value.stationId.trim().length > 0 &&
    isName(value.name) &&
    typeof value.lat === "number" && Number.isFinite(value.lat) && value.lat > 21 && value.lat < 24 &&
    typeof value.lng === "number" && Number.isFinite(value.lng) && value.lng > 112 && value.lng < 116 &&
    Array.isArray(value.routes) && value.routes.length > 0 &&
    value.routes.every((route) => typeof route === "string" && route.trim().length > 0) &&
    new Set(value.routes).size === value.routes.length;
}

export function isRailStationIndex(value: unknown): value is RailStationIndex {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.sources) ||
      !Array.isArray(value.mtrStations) || value.mtrStations.length < 80 || value.mtrStations.length > 200 ||
      !value.mtrStations.every(isMtrStation) || !Array.isArray(value.lightRailStops) ||
      value.lightRailStops.length < 40 || value.lightRailStops.length > 120 ||
      !value.lightRailStops.every(isLightRailStop)) return false;
  return new Set(value.mtrStations.map((station) => (station as { stationCode: string }).stationCode)).size === value.mtrStations.length &&
    new Set(value.lightRailStops.map((stop) => (stop as { stationId: string }).stationId)).size === value.lightRailStops.length;
}
