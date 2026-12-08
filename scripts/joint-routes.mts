#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveOfficialJointEvidence } from "./lib/joint-gtfs-evidence.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "packages", "core", "src", "data", "jointRoutes.ts");
const [kmb, ctb] = await Promise.all([
  readFile(join(ROOT, "data", "kmb-gtfs-schedules.json"), "utf8").then(JSON.parse),
  readFile(join(ROOT, "data", "ctb-gtfs-schedules.json"), "utf8").then(JSON.parse),
]);
const evidence = deriveOfficialJointEvidence(kmb, ctb);
const routeRows = evidence.routes.map((route) => `  ${JSON.stringify(route)},`).join("\n");
const boundsRows = evidence.bounds
  .map(([route, pairs]) => `    [${JSON.stringify(route)}, ${JSON.stringify(pairs)}],`)
  .join("\n");
const body = `/**
 * Official joint-operation evidence — GENERATED, do not edit by hand.
 *
 * Regenerate with \`npx tsx scripts/joint-routes.mts\`. A route enters this set only when TD's
 * combined-agency GTFS route record (KMB+CTB or LWB+CTB) has a unique complete ordered-stop
 * crosswalk to both operators' native pattern IDs. The shared official GTFS route_id and
 * direction_id establish the native bound correspondence. Route number, terminus names, and
 * geometric stop similarity alone never establish joint operation.
 *
 * Schedule GTFS is used here only as official route/joint-operation evidence; it is not used to
 * identify a live vehicle. Ambiguous or incomplete native crosswalks remain unknown.
 */
export const JOINT_ROUTES: ReadonlySet<string> = new Set([
${routeRows}
]);

export const JOINT_BOUNDS: ReadonlyMap<string, ReadonlyArray<readonly ["O" | "I", "O" | "I"]>> =
  new Map([
${boundsRows}
  ]);
`;
await writeFile(OUT, body);
console.log(
  `wrote ${evidence.routes.length} official joint routes, ${evidence.bounds.reduce((n, [, pairs]) => n + pairs.length, 0)} bound correspondences; ` +
    `rejected ${evidence.rejectedAmbiguousGroups} ambiguous GTFS groups`,
);
