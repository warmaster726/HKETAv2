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

export type Operator = "KMB" | "LWB" | "CTB" | "GMB";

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
      /** KMB service_type, e.g. 1 = normal, 2 = special/short-working. */
      serviceType: number;
    }
  | {
      kind: "ctb";
      operator: "CTB";
      route: string;
      direction: "O" | "I";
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
export interface RouteEntry {
  operator: Operator;
  code: string;
  direction: "O" | "I";
  origin: LocalizedNames;
  destination: LocalizedNames;
  /** KMB service_type (1 = normal, 2 = short-working/special). */
  serviceType?: number;
  /** GMB numeric ids — the only handle its ETA and route-stop APIs accept. */
  routeId?: number;
  routeSeq?: number;
  /** GMB only: the operator's description of this variant, when it is not the normal run. */
  description?: LocalizedNames;
  /**
   * The published full fare, in HKD — GMB only.
   *
   * Minibuses publish it in TD's routes-and-fares file; the franchised-bus feeds publish no
   * fare at all, and TD's fare files for them are not served, so nothing is invented there.
   */
  fare?: number;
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
}
