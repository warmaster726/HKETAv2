/**
 * What a planned journey costs, as an adult who pays the full published fare.
 *
 * The fare is built from the legs, in travel order:
 *
 * - Consecutive in-system MTR rides form one paid trip, priced from the MTR fare matrix.
 * - Each bus or minibus ride is one paid part, priced at its published full adult fare.
 * - The only discount modelled is the MTR–Green Minibus interchange: HK$0.5 off the second paid
 *   part when the two are joined at an MTR station within 90 minutes, on the same Octopus. It is
 *   not applied at Airport Express stations. The discount never exceeds the fare it reduces.
 * - Anything the rules below do not cover is recorded as a caveat rather than guessed: franchised
 *   bus interchanges with MTR (discounted only on designated routes and stations), bus-to-bus
 *   transfers, minibus section fares, and the adult basis.
 *
 * Missing fares stay `null`. A null part makes the journey total null; it is never treated as
 * zero, and a discount is not applied to an unknown fare.
 *
 * Sources for the interchange rules: MTR "Interchange Discount" (mtr.com.hk, intermodal page) and
 * the Transport Department's fare concession and interchange notes for GMB routes.
 */
import { isMtrLink, mtrCodeOf, mtrFareHkd } from "./mtr.js";
import type { FareShare, JourneyLeg, PlanMode, PlanPattern } from "./types.js";

/** HK$ off the second part of a GMB–MTR interchange. */
export const GMB_MTR_INTERCHANGE_DISCOUNT_HKD = 0.5;

/** The interchange window, from the first paid part's alighting to the second's boarding. */
export const GMB_MTR_INTERCHANGE_WINDOW_MIN = 90;

/** Stations where the GMB–MTR interchange discount does not apply. */
const NO_INTERCHANGE_DISCOUNT_STATIONS: ReadonlySet<string> = new Set(["AIR", "AWE"]);

export type FareCaveat =
  /** Every fare shown is the adult full fare; concessions and child fares are not applied. */
  | "adultFullFare"
  /** A minibus fare is the full fare to its terminus; a shorter section fare may be payable. */
  | "minibusSectionFares"
  /** A franchised bus meets MTR here; its interchange discount is limited to designated routes. */
  | "franchisedInterchange"
  /** Two bus rides meet here; no bus-to-bus interchange discount is modelled. */
  | "busTransfer";

/** The adult fare for boarding `pattern` at `boardNode`: the kerb's own fare when known. */
export function boardingFareHkd(pattern: PlanPattern, boardNode: string): number | null {
  if (pattern.mode === "mtr") return null;
  const table = pattern.fareAtStopHkd;
  if (table && Object.prototype.hasOwnProperty.call(table, boardNode)) {
    return table[boardNode] ?? null;
  }
  return pattern.fareHkd;
}

interface RideSegment {
  kind: "ride";
  mode: Exclude<PlanMode, "mtr">;
  label: string;
  boardT: number;
  alightT: number;
  fareHkd: number | null;
}

interface MtrSegment {
  kind: "mtr";
  label: string;
  boardT: number;
  alightT: number;
  fromCode: string;
  toCode: string;
  fareHkd: number | null;
}

type Segment = RideSegment | MtrSegment;

export interface JourneyFare {
  parts: FareShare[];
  /** Payable total after modelled discounts, or null when any part is unknown. */
  fareHkd: number | null;
  discountHkd: number;
  caveats: FareCaveat[];
}

/** Timed paid parts of a journey, in travel order. Times are minutes from the origin. */
function segmentsOf(legs: readonly JourneyLeg[]): Segment[] {
  const segments: Segment[] = [];
  let clock = 0;
  let group: MtrSegment | null = null;
  let previousAlight: string | null = null;

  const closeGroup = () => {
    if (group) {
      segments.push({ ...group, label: `MTR ${group.fromCode}→${group.toCode}` });
    }
    group = null;
    previousAlight = null;
  };

  for (const leg of legs) {
    if (leg.kind === "walk") {
      clock += leg.minutes + leg.bufferMin;
      // An in-station change or a linked-station walk stays inside the same paid MTR trip.
      const inSystem =
        leg.purpose === "transfer" &&
        leg.from !== null &&
        leg.to !== null &&
        (leg.from === leg.to || isMtrLink(leg.from, leg.to));
      if (!inSystem) closeGroup();
      continue;
    }

    const boardT = clock + leg.waitMin;
    const alightT = boardT + leg.rideMin;
    clock = alightT;

    if (leg.pattern.mode === "mtr") {
      const continues =
        group !== null &&
        previousAlight !== null &&
        (previousAlight === leg.boardNode || isMtrLink(previousAlight, leg.boardNode));
      const open: MtrSegment | null = group;
      if (continues && open) {
        open.toCode = mtrCodeOf(leg.alightNode);
        open.alightT = alightT;
      } else {
        closeGroup();
        group = {
          kind: "mtr",
          label: "",
          boardT,
          alightT,
          fromCode: mtrCodeOf(leg.boardNode),
          toCode: mtrCodeOf(leg.alightNode),
          fareHkd: null,
        };
      }
      previousAlight = leg.alightNode;
      continue;
    }

    closeGroup();
    segments.push({
      kind: "ride",
      mode: leg.pattern.mode,
      label: `${leg.pattern.operator} ${leg.pattern.label}`,
      boardT,
      alightT,
      fareHkd: boardingFareHkd(leg.pattern, leg.boardNode),
    });
  }
  closeGroup();

  return segments.map((segment) =>
    segment.kind === "mtr"
      ? { ...segment, fareHkd: mtrFareHkd(segment.fromCode, segment.toCode) }
      : segment,
  );
}

const roundHkd = (amount: number) => Math.round(amount * 100) / 100;

/** Price a journey's legs. Pure: the same legs always give the same fare and caveats. */
export function journeyFare(legs: readonly JourneyLeg[]): JourneyFare {
  const segments = segmentsOf(legs);
  const parts: FareShare[] = segments.map((segment) => ({
    label: segment.label,
    fareHkd: segment.fareHkd,
    discountHkd: 0,
  }));
  const caveats = new Set<FareCaveat>();
  if (segments.length > 0) caveats.add("adultFullFare");
  if (segments.some((segment) => segment.kind === "ride" && segment.mode === "minibus")) {
    caveats.add("minibusSectionFares");
  }

  for (let i = 1; i < segments.length; i += 1) {
    const previous = segments[i - 1]!;
    const next = segments[i]!;
    const gmbMtr =
      (previous.kind === "mtr" && isMinibus(next)) || (isMinibus(previous) && next.kind === "mtr");

    if (gmbMtr) {
      // The interchange is at the MTR end of the pair.
      const station =
        previous.kind === "mtr" ? previous.toCode : next.kind === "mtr" ? next.fromCode : "";
      const withinWindow = next.boardT - previous.alightT <= GMB_MTR_INTERCHANGE_WINDOW_MIN;
      if (withinWindow && !NO_INTERCHANGE_DISCOUNT_STATIONS.has(station)) {
        // The discount reduces the second paid part, and never more than that part costs.
        if (next.fareHkd !== null && next.fareHkd > 0) {
          const discount = Math.min(GMB_MTR_INTERCHANGE_DISCOUNT_HKD, next.fareHkd);
          parts[i] = {
            label: parts[i]!.label,
            fareHkd: roundHkd(next.fareHkd - discount),
            discountHkd: roundHkd(discount),
          };
        }
        continue;
      }
    }

    if ((previous.kind === "mtr") !== (next.kind === "mtr")) {
      const bus = previous.kind === "ride" ? previous : next.kind === "ride" ? next : null;
      if (bus && bus.mode === "bus") caveats.add("franchisedInterchange");
    } else if (
      previous.kind === "ride" &&
      next.kind === "ride" &&
      previous.mode === "bus" &&
      next.mode === "bus"
    ) {
      caveats.add("busTransfer");
    }
  }

  const fareHkd = parts.some((part) => part.fareHkd === null)
    ? null
    : roundHkd(parts.reduce((sum, part) => sum + (part.fareHkd ?? 0), 0));
  const discountHkd = roundHkd(parts.reduce((sum, part) => sum + part.discountHkd, 0));

  return { parts, fareHkd, discountHkd, caveats: [...caveats] };
}

function isMinibus(segment: Segment): boolean {
  return segment.kind === "ride" && segment.mode === "minibus";
}
