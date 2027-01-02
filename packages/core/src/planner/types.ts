/**
 * Shared shapes for the trip planner.
 *
 * A planner run is a set of **nodes** (bus stops and MTR stations, each with coordinates) and
 * **patterns** (one bus journey or one MTR line direction, as an ordered list of nodes). The
 * search in `search.ts` only ever sees these; the browser decides which patterns to load.
 */

import type { FareCaveat } from "./fare.js";

export interface Bilingual {
  en: string;
  tc: string;
}

export interface PlanPoint {
  lat: number;
  lng: number;
}

export interface PlanNode extends PlanPoint {
  /** Unique across operators: `KMB:<stopId>` for bus stops, `MTR:<code>` for stations. */
  id: string;
  kind: "bus" | "mtr";
  name: Bilingual;
}

export type PlanMode = "bus" | "minibus" | "mtr";

export interface PlanPattern {
  /** Unique per journey/direction/variant. */
  id: string;
  mode: PlanMode;
  operator: string;
  /** The printed route number, or the MTR line code. */
  label: string;
  destination: Bilingual;
  /** Ordered node ids, in the order the vehicle calls there. */
  stops: readonly string[];
  /** Minutes from the first call to each call (same length as `stops`). */
  cumMin: readonly number[];
  /** Whole-journey adult fare when the operator publishes one; null when unknown. */
  fareHkd: number | null;
  /**
   * Adult fare for boarding at each call, keyed by node id, from the operator's own fare table
   * (the same rule the stop screen prints). A listed `null` means the table gives no fare at that
   * kerb, so the ride is unknown. A call not listed falls back to `fareHkd`.
   */
  fareAtStopHkd?: Readonly<Record<string, number | null>>;
  /**
   * Origin departures on the day searched, in minutes after midnight (Hong Kong). When set, a
   * boarding waits for the next one and a pattern with none left that day cannot be boarded.
   * Absent means no published timing: the fixed `waitMin` estimate is used and the ride is
   * reported as unchecked against service hours.
   */
  departuresMin?: readonly number[];
  /** Expected wait when no live prediction is known, in minutes. */
  waitMin: number;
  /** Live minutes-to-next-vehicle per node id, when an operator prediction is known. */
  liveWaitMin?: Readonly<Record<string, number>>;
}

export type JourneyLeg =
  | {
      kind: "walk";
      purpose: "access" | "transfer" | "egress";
      /** Node id walked from, or null for the origin point. */
      from: string | null;
      /** Node id walked to, or null for the destination point. */
      to: string | null;
      metres: number;
      minutes: number;
      /** Extra time for changing vehicles at this point (not walking). */
      bufferMin: number;
    }
  | {
      kind: "ride";
      pattern: PlanPattern;
      boardNode: string;
      alightNode: string;
      boardIndex: number;
      alightIndex: number;
      waitMin: number;
      rideMin: number;
      /** Number of stop-to-stop segments ridden. */
      segments: number;
    };

export interface FareShare {
  label: string;
  /** Payable for this part after its own discount, or null when unknown. */
  fareHkd: number | null;
  /** Modelled discount taken off this part; 0 when none applies. */
  discountHkd: number;
}

export interface PlannedJourney {
  id: string;
  legs: JourneyLeg[];
  /** Number of vehicle rides (1 = direct). */
  rides: number;
  transfers: number;
  /** Minutes from now when the journey starts (its first walk or ride). */
  departMin: number;
  /** Minutes from now when the journey ends: `departMin + totalMin`. */
  arriveMin: number;
  totalMin: number;
  walkMin: number;
  waitMin: number;
  rideMin: number;
  bufferMin: number;
  /** One entry per paid ride; MTR rides inside one paid system trip share an entry. */
  fareParts: FareShare[];
  /** Payable total after modelled discounts, or null when any part is unknown. Never a guessed zero. */
  fareHkd: number | null;
  /** Total modelled discount across the journey. */
  discountHkd: number;
  /** Fare rules this journey is not fully priced by; shown to the rider, never silently dropped. */
  fareCaveats: FareCaveat[];
  /**
   * Modes on this journey whose service hours were not checked: MTR (no hours in the data), and
   * bus or minibus routes with no published timing. Their waits are estimates.
   */
  serviceUnchecked: PlanMode[];
}
