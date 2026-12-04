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
