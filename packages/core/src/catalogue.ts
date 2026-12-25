import { names } from "./normalize.js";
import type {
  GtfsPatternSchedule,
  KmbScheduleEvidenceProfile,
  KmbScheduleStatus,
  LocalizedNames,
  Operator,
  RouteEntry,
  RoutePattern,
} from "./types.js";

/**
 * One row of `data/routes.index.json`, as the build writes it.
 *
 * The catalogue is stored with short keys because it is 3,600 rows of it and every byte is
 * shipped to a phone; the app reads it back into `RouteEntry`. That translation used to be a
 * hand-written object literal, and a hand-written object literal drops what nobody remembers
 * to add — `onlyStops` was written by the build, read by nothing, and the feature it existed
 * for silently did nothing. It is one table now, and a test checks the table against the data
 * that actually shipped.
 */
export interface RawRouteRow {
  o: Operator;
  code: string;
  dir: "O" | "I";
  orig: [string, string, string];
  dest: [string, string, string];
  /** KMB service_type. */
  st?: number;
  /** Final native stop ID, repeated-ID flag and optional published final sequence. */
  end?: [string, boolean, number?];
  /** GMB numeric ids. */
  rid?: number;
  rseq?: number;
  /** GMB only: the operator's description of a non-normal variant. Citybus: the pattern note. */
  desc?: [string, string, string];
  fare?: number;
  /** Citybus only: which published stop list this row is, when a number runs more than one. */
  v?: number;
  special?: boolean;
  /** Citybus only: the baked stop sequence for a variant, in call order. */
  stops?: string[];
  /** Citybus only: the kerbs that only this pattern calls at. */
  onlyStops?: string[];
  optionalStops?: string[];
  /** Citybus only: the operator's description of each pattern run in this direction. */
  patterns?: RoutePattern[];
  /** Verified official GTFS schedule profile(s) for this native pattern, when available. */
  gtfs?: GtfsPatternSchedule | GtfsPatternSchedule[];
  /** KMB timetable timing completeness, including patterns with no parseable timing. */
  kmbStatus?: KmbScheduleStatus;
  /** Eligible KMB getschedule gaps; never folded into the GTFS profile field. */
  kmbSchedule?: KmbScheduleEvidenceProfile;
  /** Anything the build learns to write after this table was last touched. */
  [extra: string]: unknown;
}

/**
 * Every stored key and the entry field it becomes.
 *
 * Adding a field to the build means adding a line here; forgetting is what the test in
 * `test/catalogue.test.ts` is for — it reads the catalogue that shipped and fails on any key
 * this table does not name.
 */
const FIELDS = {
  o: "operator",
  code: "code",
  dir: "direction",
  orig: "origin",
  dest: "destination",
  st: "serviceType",
  end: "endCall",
  rid: "routeId",
  rseq: "routeSeq",
  desc: "description",
  fare: "fare",
  patterns: "patterns",
  gtfs: "gtfsSchedule",
  kmbStatus: "kmbScheduleStatus",
  kmbSchedule: "kmbScheduleEvidence",
  v: "variant",
  special: "special",
  stops: "stops",
  onlyStops: "onlyStops",
  optionalStops: "optionalStops",
} as const satisfies Record<string, keyof RouteEntry>;

export type RawRouteKey = keyof typeof FIELDS;

/** The keys whose value is stored as `[en, tc, sc]` and read back as `LocalizedNames`. */
const LOCALIZED: ReadonlySet<string> = new Set<RawRouteKey>(["orig", "dest", "desc"]);

function toNames(value: unknown): LocalizedNames {
  const list = Array.isArray(value) ? value : [];
  const en = typeof list[0] === "string" ? list[0] : "";
  const tc = typeof list[1] === "string" ? list[1] : null;
  const sc = typeof list[2] === "string" ? list[2] : null;
  return names(en, tc, sc);
}

/** One stored row as the app works with it: the same data, under its own names. */
export function expandRouteRow(raw: RawRouteRow): RouteEntry {
  const entry: Record<string, unknown> = {};
  for (const [rawKey, entryKey] of Object.entries(FIELDS)) {
    const value = raw[rawKey];
    // Absent and empty mean the same thing here: "the operator publishes none of this".
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (rawKey === "kmbStatus" || rawKey === "kmbSchedule") {
      // Excluded at runtime: derived from undocumented search.kmb.hk getschedule endpoint.
      continue;
    }
    if (rawKey === "gtfs" && Array.isArray(value)) {
      entry.gtfsSchedules = value;
      continue;
    }
    entry[entryKey] = LOCALIZED.has(rawKey) ? toNames(value) : value;
  }
  return entry as unknown as RouteEntry;
}

/** Every stored key the table above does not translate, across a whole catalogue. */
export function unmappedRouteKeys(rows: readonly RawRouteRow[]): string[] {
  const known = new Set(Object.keys(FIELDS));
  const found = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) if (!known.has(key)) found.add(key);
  }
  return [...found].sort();
}
