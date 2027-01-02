import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GMB_MTR_INTERCHANGE_DISCOUNT_HKD,
  GMB_MTR_INTERCHANGE_WINDOW_MIN,
  boardingFareHkd,
  journeyFare,
  mtrFareHkd,
  type JourneyLeg,
  type PlanPattern,
} from "../src/planner/index.js";

const bilingual = { en: "x", tc: "x" };

function pattern(
  partial: Partial<PlanPattern> & Pick<PlanPattern, "id" | "mode" | "operator" | "label">,
): PlanPattern {
  return {
    destination: bilingual,
    stops: [],
    cumMin: [],
    fareHkd: null,
    waitMin: 0,
    ...partial,
  };
}

function ride(
  p: PlanPattern,
  boardNode: string,
  alightNode: string,
  waitMin: number,
  rideMin: number,
): JourneyLeg {
  return {
    kind: "ride",
    pattern: p,
    boardNode,
    alightNode,
    boardIndex: 0,
    alightIndex: 1,
    waitMin,
    rideMin,
    segments: 1,
  };
}

function walk(
  purpose: "access" | "transfer" | "egress",
  from: string | null,
  to: string | null,
  minutes: number,
  bufferMin: number,
  metres = 120,
): JourneyLeg {
  return { kind: "walk", purpose, from, to, metres, minutes, bufferMin };
}

const mtrLine = pattern({ id: "TWL", mode: "mtr", operator: "MTR", label: "TWL" });
const gmb = pattern({ id: "GMB:1", mode: "minibus", operator: "GMB", label: "1", fareHkd: 9.9 });
const kmb = pattern({ id: "KMB:1", mode: "bus", operator: "KMB", label: "1", fareHkd: 6.7 });
const ctb = pattern({ id: "CTB:1", mode: "bus", operator: "CTB", label: "1", fareHkd: 8.4 });

const TST_CEN = mtrFareHkd("TST", "CEN");
if (TST_CEN === null) throw new Error("fixture: TST→CEN must be in the matrix");

describe("GMB–MTR interchange discount", () => {
  it("takes HK$0.5 off the MTR fare when a minibus is followed by MTR within the window", () => {
    const legs = [
      ride(gmb, "GMB:S1", "MTR:TST", 8, 20),
      walk("transfer", "MTR:TST", "MTR:TST", 3, 4),
      ride(mtrLine, "MTR:TST", "MTR:CEN", 4, 10),
    ];
    const fare = journeyFare(legs);
    assert.equal(fare.discountHkd, GMB_MTR_INTERCHANGE_DISCOUNT_HKD);
    assert.equal(fare.parts[1]!.discountHkd, GMB_MTR_INTERCHANGE_DISCOUNT_HKD);
    assert.equal(fare.fareHkd, Math.round((9.9 + TST_CEN - 0.5) * 100) / 100);
  });

  it("takes HK$0.5 off the minibus when MTR is followed by a minibus", () => {
    const legs = [
      ride(mtrLine, "MTR:CEN", "MTR:TST", 4, 10),
      walk("transfer", "MTR:TST", "MTR:TST", 2, 4),
      ride(gmb, "MTR:TST", "GMB:S9", 6, 15),
    ];
    const fare = journeyFare(legs);
    assert.equal(fare.parts[0]!.discountHkd, 0);
    assert.equal(fare.parts[1]!.discountHkd, GMB_MTR_INTERCHANGE_DISCOUNT_HKD);
    assert.equal(fare.fareHkd, Math.round((TST_CEN + 9.9 - 0.5) * 100) / 100);
  });

  // The gap runs from the minibus alighting to the MTR boarding: the transfer walk (3 + 4 min
  // buffer) plus the MTR wait. A wait of 83 gives a 90-minute gap, which is still inside the
  // window; 84 gives 91, which is outside it.
  const gapLegs = (mtrWaitMin: number) => [
    ride(gmb, "GMB:S1", "MTR:TST", 8, 20),
    walk("transfer", "MTR:TST", "MTR:TST", 3, 4),
    ride(mtrLine, "MTR:TST", "MTR:CEN", mtrWaitMin, 10),
  ];

  it("applies the discount at exactly the 90-minute window edge", () => {
    const fare = journeyFare(gapLegs(GMB_MTR_INTERCHANGE_WINDOW_MIN - 7));
    assert.equal(fare.discountHkd, GMB_MTR_INTERCHANGE_DISCOUNT_HKD);
  });

  it("does not discount when the gap exceeds the 90-minute window", () => {
    const fare = journeyFare(gapLegs(GMB_MTR_INTERCHANGE_WINDOW_MIN - 6));
    assert.equal(fare.discountHkd, 0);
    assert.equal(fare.fareHkd, Math.round((9.9 + TST_CEN) * 100) / 100);
  });

  it("is not applied at an Airport Express station", () => {
    const legs = [
      ride(gmb, "GMB:S1", "MTR:AIR", 8, 20),
      walk("transfer", "MTR:AIR", "MTR:AIR", 3, 4),
      ride(mtrLine, "MTR:AIR", "MTR:HOK", 4, 10),
    ];
    assert.equal(journeyFare(legs).discountHkd, 0);
  });

  it("never takes more than the fare it reduces", () => {
    const cheap = pattern({
      id: "GMB:2",
      mode: "minibus",
      operator: "GMB",
      label: "2",
      fareHkd: 0.3,
    });
    const legs = [
      ride(mtrLine, "MTR:CEN", "MTR:TST", 4, 10),
      walk("transfer", "MTR:TST", "MTR:TST", 2, 4),
      ride(cheap, "MTR:TST", "GMB:S9", 6, 15),
    ];
    const fare = journeyFare(legs);
    assert.equal(fare.parts[1]!.discountHkd, 0.3);
    assert.equal(fare.parts[1]!.fareHkd, 0);
  });

  it("keeps an unknown fare unknown, with no discount applied to it", () => {
    // RAC (Racecourse) is not in the MTR fare matrix, so TST→RAC has no published fare.
    const unknownMtr = pattern({ id: "TWL-X", mode: "mtr", operator: "MTR", label: "TWL" });
    const legs = [
      ride(gmb, "GMB:S1", "MTR:TST", 8, 20),
      walk("transfer", "MTR:TST", "MTR:TST", 3, 4),
      ride(unknownMtr, "MTR:TST", "MTR:RAC", 4, 10),
    ];
    const fare = journeyFare(legs);
    assert.equal(fare.fareHkd, null);
    assert.equal(fare.parts[1]!.fareHkd, null);
  });
});

describe("caveats: what the fare does not cover", () => {
  it("flags a franchised bus meeting MTR, with no discount applied", () => {
    const legs = [
      ride(kmb, "KMB:S1", "MTR:TST", 8, 20),
      walk("transfer", "MTR:TST", "MTR:TST", 3, 4),
      ride(mtrLine, "MTR:TST", "MTR:CEN", 4, 10),
    ];
    const fare = journeyFare(legs);
    assert.equal(fare.discountHkd, 0);
    assert.ok(fare.caveats.includes("franchisedInterchange"));
    assert.ok(fare.caveats.includes("adultFullFare"));
  });

  it("flags a bus-to-bus transfer", () => {
    const legs = [
      ride(kmb, "KMB:S1", "KMB:S2", 8, 20),
      walk("transfer", "KMB:S2", "CTB:S3", 2, 4),
      ride(ctb, "CTB:S3", "CTB:S4", 6, 15),
    ];
    const fare = journeyFare(legs);
    assert.ok(fare.caveats.includes("busTransfer"));
    assert.equal(fare.fareHkd, 15.1);
  });

  it("flags minibus section fares whenever a minibus is ridden", () => {
    const fare = journeyFare([ride(gmb, "GMB:S1", "GMB:S2", 8, 20)]);
    assert.ok(fare.caveats.includes("minibusSectionFares"));
  });

  it("charges nothing and flags nothing for a walk-only journey", () => {
    const fare = journeyFare([walk("access", null, "MTR:TST", 10, 0, 800)]);
    assert.equal(fare.fareHkd, 0);
    assert.equal(fare.discountHkd, 0);
    assert.deepEqual(fare.caveats, []);
  });
});

describe("bus fares at the boarding kerb", () => {
  it("prices a bus at the fare of the kerb it boards at, not the route's full fare", () => {
    const kerbPriced = pattern({
      id: "NLB:1",
      mode: "bus",
      operator: "NLB",
      label: "1",
      fareHkd: 12.7,
      fareAtStopHkd: { "NLB:S1": 2.8, "NLB:S2": 9.4 },
    });
    assert.equal(boardingFareHkd(kerbPriced, "NLB:S1"), 2.8);
    assert.equal(boardingFareHkd(kerbPriced, "NLB:S2"), 9.4);
    assert.equal(journeyFare([ride(kerbPriced, "NLB:S2", "NLB:S3", 4, 10)]).fareHkd, 9.4);
  });

  it("keeps a kerb the table does not price unknown, rather than using the full fare", () => {
    const unpriced = pattern({
      id: "CTB:9",
      mode: "bus",
      operator: "CTB",
      label: "9",
      fareHkd: 8.4,
      fareAtStopHkd: { "CTB:S1": null },
    });
    assert.equal(boardingFareHkd(unpriced, "CTB:S1"), null);
    assert.equal(journeyFare([ride(unpriced, "CTB:S1", "CTB:S2", 4, 10)]).fareHkd, null);
  });

  it("falls back to the route fare only for a kerb with no table entry at all", () => {
    const flat = pattern({
      id: "KMB:2",
      mode: "bus",
      operator: "KMB",
      label: "2",
      fareHkd: 6.7,
      fareAtStopHkd: { "KMB:S1": 6.7 },
    });
    assert.equal(boardingFareHkd(flat, "KMB:S9"), 6.7);
  });
});
