import test from "node:test";
import assert from "node:assert/strict";
import { gmbStopFare, type GmbStopFares } from "../src/gmbStopFares.js";

const fares: GmbStopFares = {
  "42|1": { ids: ["s1", "s2", "s3"], f: [7.5, null, 5] },
};

test("GMB compatibility fare lookup uses native route identity and stop id", () => {
  assert.equal(gmbStopFare(fares, 42, 1, "s1"), 7.5);
  assert.equal(gmbStopFare(fares, 42, 1, "s2"), null);
  assert.equal(gmbStopFare(fares, 42, 1, "missing"), undefined);
  assert.equal(gmbStopFare(fares, 42, 2, "s1"), undefined);
  assert.equal(gmbStopFare(fares, undefined, 1, "s1"), undefined);
});
