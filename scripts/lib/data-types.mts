/** Shared data shapes for the repository's offline builders and audits. */
export type Direction = "I" | "O";
export type LocalizedNames = [
  english: string,
  traditionalChinese: string,
  simplifiedChinese: string,
];
export type FareStopTuple = [id: string, adult: number, child: number, elderly: number];

export interface RouteRow {
  o: string;
  code: string;
  dir: string;
  st?: number;
  v?: number;
  rid?: number;
  rseq?: number;
  orig?: LocalizedNames;
  dest?: LocalizedNames;
  stops?: string[];
  desc?: string[];
  gtfs?: unknown;
  [field: string]: unknown;
}

export interface RouteIndexFile {
  generatedAt?: string;
  routes: RouteRow[];
  [field: string]: unknown;
}

export interface StopRow {
  o: string;
  id: string | number;
  n?: LocalizedNames;
  name?: string;
  lat?: number;
  lng?: number;
  [field: string]: unknown;
}

export interface StopIndexFile {
  generatedAt?: string;
  stops: StopRow[];
  gmbRoutes?: GmbRoute[];
  [field: string]: unknown;
}

export interface GmbRoute {
  routeId: number;
  routeSeq: number;
  code: string;
  [field: string]: unknown;
}

export interface FareTable {
  ids: string[];
  f: number[];
  from?: string;
  key?: string;
  name?: string | null;
  nameEn?: string | null;
  ordinary?: boolean;
}

export interface FareStopsFile {
  kmb?: Record<string, FareTable>;
  ctb?: Record<string, FareTable>;
  ctbSections?: Record<string, FareTable[]>;
  sourceWarnings?: Array<{
    sourceUrl: string;
    action: string;
    staleAgeHours: number | null;
    reason: string;
  }>;
  [field: string]: unknown;
}

export interface CtbVariantStop {
  id?: unknown;
  adult?: unknown;
  child?: unknown;
  elderly?: unknown;
  0?: unknown;
  1?: unknown;
  2?: unknown;
  3?: unknown;
}

export interface CtbVariantJourney {
  key: string;
  name: string;
  nameEn?: string | null;
  dir: string;
  stops: FareStopTuple[];
}

export interface CtbVariantsFile {
  fetchedAt?: string;
  generatedAt?: string;
  numbers: Record<string, CtbVariantJourney[] | { error: string }>;
  [field: string]: unknown;
}

export interface CtbFarePattern {
  routetype?: string;
  company?: string;
  from?: string;
  to?: string;
  fare?: number | null;
  note?: string;
  [field: string]: unknown;
}

export interface FareNumberEntry {
  fare?: number | null;
  patterns?: CtbFarePattern[];
  [field: string]: unknown;
}

export interface FareBookFile {
  kmb?: Record<string, number>;
  ctb?: Record<string, FareNumberEntry>;
  [field: string]: unknown;
}

export interface CtbJourneyStop {
  0: string;
  1: number;
  2?: number;
  3?: number;
}

export interface CtbJourneyRecord {
  dir: string;
  key: string;
  name: string;
  nameEn?: string | null;
  stops: CtbJourneyStop[];
  [field: string]: unknown;
}

export interface CtbCensusFile {
  numbers: Record<string, CtbJourneyRecord[] | { error: string }>;
  [field: string]: unknown;
}

export interface GtfsCsvRow {
  [column: string]: string;
}

export interface GtfsRouteRow extends GtfsCsvRow {
  route_id: string;
  agency_id: string;
  route_short_name: string;
}

export interface GtfsTripRow extends GtfsCsvRow {
  trip_id: string;
  route_id: string;
  service_id: string;
}

export interface GtfsStopRow extends GtfsCsvRow {
  stop_id: string;
  stop_name?: string;
}

export interface GtfsStopTimeRow extends GtfsCsvRow {
  trip_id: string;
  stop_id: string;
  stop_sequence: string;
}

export interface GtfsFrequencyRow extends GtfsCsvRow {
  trip_id: string;
}
