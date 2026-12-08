import assert from "node:assert/strict";
import test from "node:test";
import { gmbFlatFare, gmbFullFare, type GmbFlatFares, type GmbFullFares } from "../src/gmbFares.js";
import { serviceBoardingFare, serviceFareAtStop } from "../src/fares.js";
import type { GmbStopFares } from "../src/gmbStopFares.js";

const service = {
  kind: "gmb" as const,
  operator: "GMB" as const,
  region: "HKI" as const,
  routeId: 2000410,
  routeSeq: 1,
  routeCode: "69",
};
const entry = {
  operator: "GMB" as const,
  code: "69",
  direction: "O" as const,
  routeId: 2000410,
  routeSeq: 1,
  origin: { en: "Cyberport", tc: "數碼港", sc: null },
  destination: { en: "Quarry Bay", tc: "鰂魚涌", sc: null },
  fare: 14.5,
};

test("GMB compact fare projections use the native route identity", () => {
  const flat: GmbFlatFares = { "2001005|1": 6.2 };
  const full: GmbFullFares = { "2000410|1": 14.5 };
  assert.equal(gmbFlatFare(flat, 2001005, 1), 6.2);
  assert.equal(gmbFlatFare(flat, 2001005, 2), null);
  assert.equal(gmbFlatFare(flat, undefined, 1), null);
  assert.equal(gmbFullFare(full, 2000410, 1), 14.5);
  assert.equal(gmbFullFare(full, 2000410, 2), null);
});

test("the current GMB boarding view uses the exact native final-destination projection", () => {
  const byStop: GmbStopFares = {
    "2000410|1": { ids: ["20003337", "20003338"], f: [14.5, null] },
  };
  assert.equal(serviceBoardingFare({}, service, "20003337", undefined, undefined, byStop), 14.5);
  assert.deepEqual(
    serviceFareAtStop({}, [entry], service, "20003337", undefined, undefined, undefined, byStop),
    {
      amount: 14.5,
      basis: "boarding",
    },
  );
  // A known stop with no positive fare is not silently filled by the route-level fare.
  assert.equal(
    serviceFareAtStop({}, [entry], service, "20003338", undefined, undefined, undefined, byStop),
    null,
  );
});

test("a flat fare is the boarding fare only when no exact per-stop projection exists", () => {
  const flat: GmbFlatFares = { "2000410|1": 7.5 };
  assert.equal(serviceBoardingFare({}, service, "some-stop", flat), 7.5);
  assert.equal(serviceBoardingFare({}, service, "some-stop", undefined), null);
});
