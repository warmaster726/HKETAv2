import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deriveOfficialJointEvidence,
  deriveOfficialJointJourneyPairs,
  type JointGtfsMapping,
} from "../lib/joint-gtfs-evidence.mts";

function mapping(
  key: string,
  {
    routeId = "101",
    directionId = "1",
    agencyId = "KMB+CTB",
    resolution = "unique-sequence",
  }: {
    routeId?: string;
    directionId?: string;
    agencyId?: string;
    resolution?: string;
  } = {},
): JointGtfsMapping {
  return {
    key,
    gtfsRouteId: routeId,
    directionId,
    agencyId,
    crosswalkEvidence: { resolutionBasis: resolution },
  };
}

test("jointness requires the same official combined GTFS route identity to crosswalk uniquely to both operators", () => {
  const evidence = deriveOfficialJointEvidence(
    {
      verifiedMappings: [
        mapping("KMB:101:O:1", { directionId: "1" }),
        mapping("KMB:101:I:1", { directionId: "2" }),
      ],
    },
    {
      verifiedMappings: [
        mapping("CTB:101:I:0", { directionId: "1" }),
        mapping("CTB:101:O:0", { directionId: "2" }),
      ],
    },
  );
  assert.deepEqual(evidence.routes, ["101"]);
  assert.deepEqual(evidence.bounds, [
    [
      "101",
      [
        ["I", "O"],
        ["O", "I"],
      ],
    ],
  ]);
  assert.equal(evidence.rejectedAmbiguousGroups, 0);
});

test("route-number coincidence or single-operator GTFS evidence is not joint-operation evidence", () => {
  const evidence = deriveOfficialJointEvidence(
    { verifiedMappings: [mapping("KMB:101:O:1", { agencyId: "KMB" })] },
    { verifiedMappings: [mapping("CTB:101:O:0", { agencyId: "CTB" })] },
  );
  assert.deepEqual(evidence.routes, []);
  assert.deepEqual(evidence.bounds, []);
});

test("dominant or otherwise non-unique crosswalks remain unknown", () => {
  const evidence = deriveOfficialJointEvidence(
    { verifiedMappings: [mapping("KMB:101:O:1", { resolution: "dominant-candidate" })] },
    { verifiedMappings: [mapping("CTB:101:O:0")] },
  );
  assert.deepEqual(evidence.routes, []);
});

test("direction correspondence comes from a shared GTFS direction ID, not stop geometry or guessed inverses", () => {
  const evidence = deriveOfficialJointEvidence(
    { verifiedMappings: [mapping("KMB:101:O:1")] },
    { verifiedMappings: [mapping("CTB:101:O:0", { directionId: "2" })] },
  );
  assert.deepEqual(evidence.routes, []);
});

test("native journey pairs require one unique ordered-stop crosswalk on each side", () => {
  const evidence = deriveOfficialJointJourneyPairs(
    { verifiedMappings: [mapping("KMB:101:O:2")] },
    { verifiedMappings: [mapping("CTB:101:O:1")] },
  );
  assert.deepEqual(evidence.pairs, [["101", ["CTB:O:v1", "KMB:O:2"]]]);
  const ambiguous = deriveOfficialJointJourneyPairs(
    { verifiedMappings: [mapping("KMB:101:O:2", { resolution: "dominant-candidate" })] },
    { verifiedMappings: [mapping("CTB:101:O:1")] },
  );
  assert.deepEqual(ambiguous.pairs, []);
});

test("a shared GTFS route/direction that points to multiple native bounds is rejected", () => {
  const evidence = deriveOfficialJointEvidence(
    { verifiedMappings: [mapping("KMB:101:O:1"), mapping("KMB:101:I:2")] },
    { verifiedMappings: [mapping("CTB:101:O:0")] },
  );
  assert.deepEqual(evidence.routes, []);
  assert.equal(evidence.rejectedAmbiguousGroups, 1);
});
