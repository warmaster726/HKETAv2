#!/usr/bin/env node
/**
 * Assemble the generated joint-service, journey-pairing and LWB-ownership facts into one
 * JSON reference dataset. Lookup/identity behavior remains in @hkbus/core application code.
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { JOINT_JOURNEY_PAIRS } from "../packages/core/src/data/jointJourneys.js";
import { JOINT_BOUNDS, JOINT_ROUTES } from "../packages/core/src/data/jointRoutes.js";
import {
  LWB_ROUTE_CODES,
  LWB_ROUTE_CODES_CAPTURED_AT,
} from "../packages/core/src/data/lwbRoutes.js";
import type { ReferenceRelationshipsDataset } from "../packages/core/src/referenceData.js";

const OUT = fileURLToPath(
  new URL("../packages/core/src/data/reference-relationships.json", import.meta.url),
);
const jointRoutes = [...JOINT_ROUTES].map((route) => route.trim().toUpperCase()).sort();
const jointBounds = Object.fromEntries(
  [...JOINT_BOUNDS.entries()]
    .sort(([one], [other]) => one.localeCompare(other, "en", { numeric: true }))
    .map(([route, pairs]) => [
      route.trim().toUpperCase(),
      pairs.map(([one, other]) => [one, other]),
    ]),
) as ReferenceRelationshipsDataset["jointBounds"];
const jointJourneyPairs = Object.fromEntries(
  Object.entries(JOINT_JOURNEY_PAIRS)
    .sort(([one], [other]) => one.localeCompare(other, "en", { numeric: true }))
    .map(([route, pairs]) => [
      route.trim().toUpperCase(),
      pairs.map(([one, other]) => [one, other]),
    ]),
) as ReferenceRelationshipsDataset["jointJourneyPairs"];
const lwbRouteCodes = [...new Set(LWB_ROUTE_CODES.map((route) => route.trim().toUpperCase()))].sort(
  (a, b) => a.localeCompare(b, "en", { numeric: true }),
);

if (
  jointRoutes.length < 20 ||
  Object.keys(jointBounds).length < 20 ||
  Object.keys(jointJourneyPairs).length < 5 ||
  lwbRouteCodes.length < 30
) {
  throw new Error("Generated relationship inputs look incomplete; refusing to write runtime data");
}
for (const route of [...Object.keys(jointBounds), ...Object.keys(jointJourneyPairs)]) {
  if (!jointRoutes.includes(route))
    throw new Error(`Relationship table contains unknown joint route ${route}`);
}
for (const [route, pairs] of Object.entries(jointJourneyPairs)) {
  if (pairs.length === 0 || pairs.some(([one, other]) => !one || !other || one === other)) {
    throw new Error(`Relationship table contains an invalid journey pair for ${route}`);
  }
}

const output: ReferenceRelationshipsDataset = {
  schemaVersion: 1,
  jointRoutes,
  jointBounds,
  jointJourneyPairs,
  lwbRouteCodes,
};
await writeFile(OUT, `${JSON.stringify(output, null, 2)}\n`);
console.log(
  `wrote runtime relationships: ${jointRoutes.length} joint routes, ` +
    `${Object.keys(jointJourneyPairs).length} paired-journey route tables, ${lwbRouteCodes.length} LWB ownership codes` +
    (LWB_ROUTE_CODES_CAPTURED_AT
      ? ` (LWB source captured ${LWB_ROUTE_CODES_CAPTURED_AT})`
      : " (LWB capture time not recorded)"),
);
