import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  REFERENCE_DATASET_NAMES,
  referenceRevisionMaterial,
  type ReferenceDatasetName,
} from "../../packages/core/src/referenceSnapshot.js";

/**
 * Build tags for the generated stop, route and rail assets plus the complete default reference
 * release. A running browser can compare the short manifest request with the release already in
 * its bundle and avoid downloading the same large snapshot from Workers KV a second time.
 */
const DATA_FILE = fileURLToPath(new URL("../../data/stops.index.json", import.meta.url));
const ROUTES_FILE = fileURLToPath(new URL("../../data/routes.index.json", import.meta.url));
const RAIL_FILE = fileURLToPath(new URL("../../data/rail-stations.index.json", import.meta.url));
const RELATIONSHIPS_FILE = fileURLToPath(
  new URL("../../packages/core/src/data/reference-relationships.json", import.meta.url),
);
const HOLIDAYS_FILE = fileURLToPath(
  new URL("../../packages/domain/src/data/public-holidays.json", import.meta.url),
);

const hashOf = (file: string) => {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);
  } catch {
    return "missing";
  }
};

const fullHashOf = (file: string) => {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
};

export const INDEX_TAG = hashOf(DATA_FILE);
export const ROUTES_TAG = hashOf(ROUTES_FILE);
export const RAIL_TAG = hashOf(RAIL_FILE);

const REFERENCE_FILES: Record<ReferenceDatasetName, string> = {
  stops: DATA_FILE,
  routes: ROUTES_FILE,
  rail: RAIL_FILE,
  relationships: RELATIONSHIPS_FILE,
  holidays: HOLIDAYS_FILE,
};
const hashes = Object.fromEntries(
  REFERENCE_DATASET_NAMES.map((name) => [name, fullHashOf(REFERENCE_FILES[name])]),
) as Record<ReferenceDatasetName, string | null>;
for (const name of REFERENCE_DATASET_NAMES) {
  if (!hashes[name])
    throw new Error(`Cannot compute reference-data tag: ${REFERENCE_FILES[name]} is missing`);
}
export const REFERENCE_DATASET_HASHES = hashes as Record<ReferenceDatasetName, string>;
export const REFERENCE_TAG = createHash("sha256")
  .update(referenceRevisionMaterial(REFERENCE_DATASET_HASHES))
  .digest("hex");
