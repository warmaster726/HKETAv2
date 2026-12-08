import type { DepartureResolution } from "./departureResolution.js";
/**
 * The normalized model. Every operator feed is squashed into these types so the
 * UI never branches on "which API did this come from".
 *
 * Design rules:
 *  - A "pin" is (service x stop x direction) — never a bare stop.
 *  - `null` ETA is NOT zero minutes. Missing predictions are modelled explicitly.
 *  - ETA timestamps stay absolute ISO-8601 with +08:00; countdowns are derived at
 *    read time so a stale cached payload never renders a frozen "3 min".
 */

export type Operator = "KMB" | "LWB" | "CTB" | "NLB" | "GMB";

export type GmbRegion = "HKI" | "KLN" | "NT";

export type Heading = "inbound" | "outbound";

export interface LocalizedNames {
  en: string;
  tc: string;
  sc: string | null;
}

export interface StopRef {
  operator: Operator;
  stopId: string;
}

export interface StopInfo extends StopRef {
  name: LocalizedNames;
  lat: number;
  lng: number;
  /** Conservative boarding evidence from published route stop sequences. */
  pole?: {
    heading?: number;
    terminal?: boolean;
    /** Only an explicit physical-pole association, never inferred from coordinates. */
    sharedPoleId?: string;
    /** Joint route + KMB-side bound, e.g. 101:O. */
    joint?: string[];
    /** Verified reciprocal native call partners, by canonical joint route/bound. Empty means unproven. */
    jointPartners?: Record<string, string[]>;
    /** Operator-qualified routes (joint routes use a canonical joint:number key). */
    routes?: Record<
      string,
      {
        bounds: ("O" | "I")[];
        /** Normalized published destination names, not guessed compass directions. */
        destinations: string[];
        /** A circular/repeated-stop pattern cannot establish a unique roadside direction. */
        ambiguous?: boolean;
      }
    >;
  };
}

/**
 * Operator-native service identity. Route numbers are NOT globally unique
 * ("1", "1A", "N1" exist at several companies and GMB route codes repeat across
 * regions), so the operator + its native variant fields are part of the key.
 */
export type ServiceRef =
  | {
      kind: "kmb";
      operator: "KMB" | "LWB";
      route: string;
      /** "O" = outbound, "I" = inbound, as published by KMB. */
      direction: "O" | "I";
      /** KMB native pattern identifier; non-baseline values are violet pattern distinctions, not vehicle IDs. */
      serviceType: number;
    }
  | {
      kind: "ctb";
      operator: "CTB";
      route: string;
      direction: "O" | "I";
    }
  | {
      kind: "nlb";
      operator: "NLB";
      /** The printed number ("11", "3M", "N35"). */
      route: string;
      /**
       * Which way the bus is going, derived at build time.
       *
       * NLB publishes no bound field at all: a direction is a separate `routeId`, and a number
       * with short-workings has more than two of them ("11" has four). The build pairs each
       * routeId's own termini and stores the answer, so the screen never has to guess.
       */
      direction: "O" | "I";
      /** NLB's own id for this journey — the only key its stop list and fares are published under. */
      routeId: number;
    }
  | {
      kind: "gmb";
      operator: "GMB";
      region: GmbRegion | null;
      /** Numeric GMB route id — the only stable key across directions. */
      routeId: number;
      /** 1 or 2; encodes the direction/sequence variant for that route_id. */
      routeSeq: number;
      /** Route code as printed ("1", "11M"). Null when unknown (ETA-only feeds). */
      routeCode: string | null;
    };

/**
 * One (operator, route code, direction) in the local route catalogue.
 *
 * Route codes are NOT unique: "1", "5C", "69" exist at KMB, Citybus and the minibuses at
 * the same time, and KMB splits a code further by `serviceType` while the minibuses use
 * numeric (routeId, routeSeq). This is the identity the UI searches on and the adapter
 * needs to fetch the stop sequence.
 */
/** One service pattern of a Citybus number, in the operator's own words. */
export interface RoutePattern {
  /** "Mon–Fri only, morning peak only", "Express, school days only". */
  note: string;
  /**
   * The same remark in Chinese — 「只限星期一至五早上繁忙時間」.
   *
   * Absent when the operator's remark falls outside the vocabulary the build can render (it
   * publishes these in English only, on a page that no longer exists). The app then shows the
   * English rather than a translation nobody published.
   */
  noteTc?: string;
  /** The adult fare of this pattern, when it differs from the number's own. */
  fare?: number;
}

/** One headway interval in the Transport Department's GTFS frequencies file. */
export interface GtfsHeadwayWindow {
  /** Seconds after the GTFS service day's midnight; may exceed 86,400. */
  startSeconds: number;
  /** End of this interval, in GTFS local time. */
  endSeconds: number;
  /** Published time between departures; a schedule, not observed vehicle spacing. */
  headwaySeconds: number;
  /** Origin-to-terminal offset of this window's GTFS template trip; absent in older profiles. */
  journeyDurationSeconds?: number;
}

/** The time interval at which one fixed GTFS trip is scheduled to call at a stop. */
export interface GtfsScheduledStopTime {
  arrivalSeconds: number;
  departureSeconds: number;
}

/** Raw GTFS stop_times-derived windows for one reviewed native call. */
export interface GtfsStopTimeWindow {
  /** Native operator sequence, after the verified GTFS-to-native call crosswalk. */
  sequence: number;
  /**
   * Present only when every trip in this GTFS service has a usable time at this call.
   * Partial stop_times cannot safely rule out another departure.
   */
  complete: boolean;
  /** Frequency-template times translated by each trip's exact stop_time offset. */
  windows?: Array<{ startSeconds: number; endSeconds: number }>;
  /** Exact fixed-trip arrival/departure ranges at this call. */
  scheduledTimes?: GtfsScheduledStopTime[];
}

/** One exact non-frequency GTFS trip from its first to final timed call. */
export interface GtfsScheduledTrip {
  /** Exact GTFS origin departure, in seconds after the service day's midnight. */
  departureSeconds: number;
  /** Exact GTFS terminal arrival, in seconds after the service day's midnight. */
  terminalSeconds: number;
}

/** One GTFS service calendar plus its date-specific additions/removals. */
export interface GtfsServiceCalendar {
  serviceId: string;
  /** JavaScript weekday numbers: Sunday 0 through Saturday 6. */
  days: number[];
  startDate: string;
  endDate: string;
  exceptions?: Array<{ date: string; exceptionType: 1 | 2 }>;
  /** Headway-based operation from GTFS frequencies.txt. */
  windows: GtfsHeadwayWindow[];
  /** Fixed trips from trips.txt/stop_times.txt when no frequencies row exists. */
  scheduledTrips?: GtfsScheduledTrip[];
  /**
   * Intermediate-stop windows derived only from timed stop_times rows that align to a reviewed
   * native call. A service/call entry is complete only when every selected trip is timed there.
   */
  stopTimeWindows?: GtfsStopTimeWindow[];
  /** Longest origin-to-terminal time in this service's frequency or fixed trips. */
  maxJourneyDurationSeconds?: number;
}

/** One reviewed native call in a GTFS-mapped pattern. */
export interface GtfsPatternCall {
  sequence: number;
  stopId: string;
}

/**
 * A verified GTFS-to-native-pattern mapping, attached only where the ordered stop sequence was checked.
 * Multiple GTFS route records may map to the same native Citybus pattern and remain separate profiles.
 *
 * `windows` are GTFS headway windows; `scheduledTrips` preserve exact origin/terminal times.
 * Intermediate `stopTimeWindows` are populated only from nonblank raw GTFS stop_times that map
 * to a reviewed native call; incomplete service/call timing uses a lower-precision route envelope.
 * A unique supported fit may resolve a Citybus pattern ambiguity, but never proves which vehicle
 * generated the ETA or establishes a cross-company bus pairing.
 */
export interface GtfsPatternSchedule {
  source: "td-pt-headway-gtfs";
  revisionDate: string;
  routeId: string;
  /** The TD feed's direction token for this route's `trip_id`s. */
  directionId: string;
  origin: { operator: "CTB" | "KMB" | "LWB"; stopId: string; sequence: number };
  /** Reviewed native-operator calls; GTFS stop ids are intentionally kept separate. */
  calls?: GtfsPatternCall[];
  /** Present only when the final GTFS timing call maps to the final native operator call. */
  terminalSequence?: number;
  /** Fixed allowance for ETA drift around a published window edge. */
  toleranceSeconds?: number;
  /** Per-profile fraction of the journey duration applied on each edge of the time window. */
  journeyToleranceFraction?: number;
  services: GtfsServiceCalendar[];
}

/** One eligible KMB `getschedule` entry, kept separate from official GTFS evidence. */
export interface KmbScheduleEvidenceEntry {
  dayType: "MF" | "MS" | "S" | "D" | "H";
  kind: "window" | "fixed";
  /** Seconds after the local service day's midnight; may exceed 86,400. */
  startSeconds: number;
  endSeconds: number;
  headway: string | null;
  /** Original KMB text, retained for audit/debugging. */
  time: string;
  signature: string;
}

/** A pattern's mapped KMB-native schedule gap evidence (never represented as GTFS). */
export type KmbScheduleStatus = "empty" | "timed-data-present";

export interface KmbScheduleEvidenceProfile {
  source: "kmb-getschedule";
  capturedAt: string;
  gtfsRevision: string;
  originStopId: string;
  /** True iff every eligible parseable getschedule entry for this pattern was uniquely mapped. */
  coverageComplete: boolean;
  entries: KmbScheduleEvidenceEntry[];
}

export interface RouteEntry {
  operator: Operator;
  code: string;
  direction: "O" | "I";
  origin: LocalizedNames;
  destination: LocalizedNames;
  /** Operator-native KMB pattern identifier; its number does not classify the journey. */
  serviceType?: number;
  /** Final native stop ID, repeated-ID flag, and optional published final sequence. */
  endCall?: [string, boolean, number?];
  /** GMB numeric ids — the only handle its ETA and route-stop APIs accept. */
  routeId?: number;
  routeSeq?: number;
  /** GMB only: the operator's description of this variant, when it is not the normal run. */
  description?: LocalizedNames;
  /**
   * The published full fare for this journey, in HKD, when the operator publishes one.
   *
   * No feed carries a fare — not KMB's, not Citybus's — so these come from the operators'
   * own pages (see `scripts/build-fares.mts`). Absent means "not published where we can read
   * it", which for Citybus is most of its post-2023 route numbers; it never means free.
   */
  fare?: number;
  /**
   * Citybus/NLB: which of the number's published stop lists this row is, when it runs more
   * than one. Absent on the ordinary journey.
   *
   * KMB splits the same idea into `service_type`, which the feed publishes; Citybus does not,
   * so the variant is rebuilt from the operator's route page and numbered here instead.
   */
  variant?: number;
  /** NLB explicitly publishes this journey as a special route. */
  special?: boolean;

  /**
   * Citybus/NLB: the kerbs that only this pattern of the number calls at.
   *
   * Compared against every pattern the operator publishes for the number and direction, not
   * just the ordinary one: 6 runs two outbound patterns that add the same seven stops and
   * differ in what they leave out, so "not on the ordinary service" says nothing about which
   * of the two is which. The app never shows this list — `stops` is the list — it is the
   * evidence used to decide which pattern a departure belongs to.
   */
  onlyStops?: string[];
  /** Stops the operator explicitly says only some departures serve. */
  optionalStops?: string[];

  /**
   * Citybus/NLB: the stop sequence for a variant, in call order.
   *
   * Baked at build time from the operator's own stop table. The feed has one sequence per
   * (number, direction) and no way to ask for another, so this is the only source for the
   * stops a second journey calls at.
   */
  stops?: string[];
  /**
   * Citybus/NLB: the operator's description of each service pattern run in this direction.
   *
   * Its feed splits a number by nothing at all — 1P exists, but not the fact that one
   * pattern is Mon–Fri mornings and the reverse is Mon–Fri evenings — while the route page
   * spells both out. KMB does not need this: it splits the same information into
   * `service_type`, which the catalogue already carries as separate rows.
   */
  patterns?: RoutePattern[];

  /** Official schedule profiles for this pattern; multiple GTFS route records may map to one native pattern. */
  gtfsSchedules?: GtfsPatternSchedule[];
  /** Legacy single-profile input retained while route indexes migrate to `gtfsSchedules`. */
  gtfsSchedule?: GtfsPatternSchedule;
  /** KMB getschedule timing completeness; `empty` means no parseable fixed/window timing. */
  kmbScheduleStatus?: KmbScheduleStatus;
  /** KMB getschedule gap evidence; deliberately distinct from official GTFS profiles. */
  kmbScheduleEvidence?: KmbScheduleEvidenceProfile;
}

export type ArrivalState =
  /** A real-time prediction from the operator. */
  | "live"
  /** Timetable-derived (e.g. KMB "Scheduled Bus", GMB "未開出"). Still useful. */
  | "scheduled"
  /** Operator currently publishes no prediction for this service at this stop. */
  | "no-signal"
  /** Service temporarily withdrawn (GMB `enabled: false`). */
  | "suspended";

export interface Arrival {
  /** Other native observations reconciled into this presentation item, not vehicle identity. */
  alternatives?: readonly Arrival[];
  /** More than one published journey fits; never treat the representative as proof. */
  journeyAmbiguous?: boolean;
  /** Shared call resolution, attached by the board projection; never persisted to pins. */
  resolution?: DepartureResolution;
  /** Proven final arrival at this call, not a whole-pole boarding assertion. */
  arrivalOnly?: boolean;
  service: ServiceRef;
  stop: StopRef;
  /** 1st, 2nd, 3rd upcoming bus. */
  etaSeq: number;
  /** Absolute ISO-8601 with +08:00, or null when there is no prediction. */
  etaIso: string | null;
  /**
   * The operator's own name for this service variant ("Busy Hour", "Special Service"), when
   * one was published. Two minibus rows can share a number, a direction and a terminus and
   * differ only here, so a screen that drops it shows two identical lines.
   */
  routeDescription?: LocalizedNames | null;
  destination: LocalizedNames;
  remark: LocalizedNames | null;
  state: ArrivalState;
  /** Stop sequence on the route, when the feed exposes it. */
  seq: number | null;
  /** When the operator generated the data (for "data is stale" banners). */
  dataTimestamp: string | null;
}

/** A user-saved item on the board. This is the primary UX unit; GPS is optional. */
export interface Pin {
  id: string;
  service: ServiceRef;
  stop: StopRef;
  /** Operator-native stop name snapshot, so the board renders offline. */
  stopName: LocalizedNames;
  /** Which advertisement of the service the user meant (KMB sometimes has 2). */
  destination: LocalizedNames | null;
  createdAt: string;
  /**
   * Position on the saved-lines board, counted from zero.
   *
   * Optional because every pin saved before the board could be rearranged has none; those sort
   * by `createdAt` until the rider moves something, at which point the whole board is
   * renumbered. See `orderPins` / `movePin`.
   */
  order?: number;
}
