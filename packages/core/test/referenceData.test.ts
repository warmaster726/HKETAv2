import assert from "node:assert/strict";
import test from "node:test";
import {
  installReferenceRelationships,
  jointHasTwin,
  jointPartnerBound,
  jointSameJourney,
  isPublicHoliday,
  resetReferenceRelationships,
  routeDisplayOperator,
  type ReferenceRelationshipsDataset,
} from "../src/index.js";

const alternate: ReferenceRelationshipsDataset = {
  schemaVersion: 1,
  jointRoutes: ["ZZ1"],
  jointBounds: { ZZ1: [["O", "I"]] },
  jointJourneyPairs: { ZZ1: [["KMB:O:1", "CTB:I:v1"]] },
  lwbRouteCodes: ["ZZ1A"],
};

test("the reference-data lookups switch as one validated runtime table and can reset", () => {
  try {
    installReferenceRelationships(alternate, ["2030-01-01", "2030-02-01"]);
    assert.deepEqual(jointPartnerBound("zz1", "KMB", "O"), "I");
    assert.deepEqual(jointPartnerBound("zz1", "CTB", "I"), "O");
    assert.deepEqual(jointPartnerBound("zz1", "GMB", "O"), null);
    assert.deepEqual(routeDisplayOperator("KMB", "zz1a"), "LWB");
    assert.equal(jointSameJourney("zz1", "KMB:O:1", "CTB:I:v1"), true);
    assert.equal(jointHasTwin("zz1", "KMB:O:1"), true);
    assert.equal(isPublicHoliday("2030-01-01"), true);
    assert.equal(isPublicHoliday("2030-01-02"), false);
  } finally {
    resetReferenceRelationships();
  }

  assert.deepEqual(jointPartnerBound("101", "KMB", "O"), "I");
  assert.equal(routeDisplayOperator("KMB", "A31"), "LWB");
  assert.equal(isPublicHoliday("2030-01-01"), false);
});

test("a bad calendar cannot partially install new relationship tables", () => {
  assert.throws(() => installReferenceRelationships(alternate, ["not-a-date"]), /ISO YYYY-MM-DD/);
  assert.deepEqual(jointPartnerBound("101", "KMB", "O"), "I");
  assert.equal(routeDisplayOperator("KMB", "A31"), "LWB");
});
