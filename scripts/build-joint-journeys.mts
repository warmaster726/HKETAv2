#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveOfficialJointJourneyPairs } from "./lib/joint-gtfs-evidence.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "packages", "core", "src", "data", "jointJourneys.ts");
const [kmb, ctb] = await Promise.all([
  readFile(join(ROOT, "data", "kmb-gtfs-schedules.json"), "utf8").then(JSON.parse),
  readFile(join(ROOT, "data", "ctb-gtfs-schedules.json"), "utf8").then(JSON.parse),
]);
const evidence = deriveOfficialJointJourneyPairs(kmb, ctb);
const table: Record<string, [string, string][]> = {};
for (const [code, pair] of evidence.pairs) table[code] = [...(table[code] ?? []), pair];
const codes = Object.keys(table).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
const body = codes
  .map(
    (code) =>
      `  ${JSON.stringify(code)}: [\n${table[code]!.map(([a, b]) => `    [${JSON.stringify(a)}, ${JSON.stringify(b)}],`).join("\n")}\n  ],`,
  )
  .join("\n");
await writeFile(
  OUT,
  `/**
 * Native joint-journey pairings — GENERATED, do not edit by hand.
 *
 * Each pair joins one KMB-family pattern and one Citybus pattern only when both have a
 * unique ordered-stop crosswalk to the same official combined-agency GTFS route_id and
 * direction_id. Non-unique, dominant-candidate, or unmatched patterns remain unpaired.
 * GTFS schedule identity is not live vehicle identity.
 *
 * Regenerate with \`npm run joint:journeys\`. Keys are
 * \`OPERATOR:DIRECTION:SERVICE_TYPE\` or \`OPERATOR:DIRECTION:vVARIANT\`.
 */
export const JOINT_JOURNEY_PAIRS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
${body}
};
`,
);
const count = Object.values(table).reduce((sum, pairs) => sum + pairs.length, 0);
console.log(
  `wrote ${OUT} (${count} official unique-crosswalk pairs over ${codes.length} numbers; ` +
    `${evidence.rejectedAmbiguousGroups} ambiguous groups and ${evidence.rejectedNonUniquePatterns} pattern cross-mappings rejected)`,
);
