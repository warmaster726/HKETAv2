#!/usr/bin/env node
/**
 * Regenerate the list of jointly operated bus routes.
 *
 * Some Hong Kong routes are run by two franchised companies together — the cross-harbour
 * numbers are the classic case, where KMB and Citybus each publish the same route number
 * and each run part of the headway. Neither feed says "this route is joint", but the two
 * catalogues agree on (number, terminus) for exactly those routes, so the intersection is
 * the list. Terminus matching uses the app's own rule (`terminusCompatible`), because the
 * companies spell the same place differently: KMB "SHAM SHUI PO (PAK TIN ESTATE)" is
 * Citybus "Pak Tin Estate".
 *
 *   node_modules/.bin/tsx scripts/joint-routes.mts
 *
 * Writes packages/core/src/data/jointRoutes.ts. Re-run when the operators reorganise their
 * networks (a few times a year).
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { terminusCompatible } from "../packages/core/src/joint.js";
import { names, type LocalizedNames } from "../packages/core/src/normalize.js";
import type { Operator } from "../packages/core/src/types.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KMB_ALL = "https://data.etabus.gov.hk/v1/transport/kmb/route/";
const CTB_ALL = "https://rt.data.gov.hk/v2/transport/citybus/route/CTB";

interface RawRoute {
  co?: string;
  route: string;
  orig_en: string;
  dest_en: string;
  dest_tc?: string;
}

const n = (r: RawRoute): LocalizedNames => names(r.dest_en ?? "", r.dest_tc ?? "", null);

async function fetchData(url: string): Promise<RawRoute[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const body = (await res.json()) as { data: RawRoute[] };
  return body.data;
}

const [kmb, ctb] = await Promise.all([fetchData(KMB_ALL), fetchData(CTB_ALL)]);

/** Every (number, terminus) pair KMB or LWB publishes. */
const kmbRoutes = kmb.filter((r) => (r.co ?? "KMB") !== "CTB");

/** @type {Map<string, string>} route code -> the terminus that made it match */
const joint = new Map<string, LocalizedNames | undefined>();

for (const c of ctb) {
  const code = c.route.toUpperCase();
  const match = kmbRoutes.find(
    (k) => k.route.toUpperCase() === code && terminusCompatible(n(k), n(c)),
  );
  if (match && !joint.has(code)) joint.set(code, n(match));
}

// A route only counts as joint when *every* direction the second company publishes has a
// counterpart. One matching direction can be a coincidence of similar district names; both
// directions agreeing on both termini cannot.
for (const c of ctb) {
  const code = c.route.toUpperCase();
  if (!joint.has(code)) continue;
  const publishesEveryDirection = ctb
    .filter((r) => r.route.toUpperCase() === code)
    .every((r) =>
      kmbRoutes.some((k) => k.route.toUpperCase() === code && terminusCompatible(n(k), n(r))),
    );
  if (!publishesEveryDirection) joint.delete(code);
}

const rows = [...joint.entries()].sort((a, b) =>
  a[0].localeCompare(b[0], "en", { numeric: true }),
);

/** The companies involved, for the file header. */
const operators: Operator[] = ["KMB", "CTB"];

const body = `/**
 * Jointly operated bus routes — GENERATED, do not edit by hand.
 *
 * Regenerate with \`node_modules/.bin/tsx scripts/joint-routes.mts\`. Each entry is a route
 * number that both ${operators.join(" and ")} publish with the same terminus, which is what
 * "jointly operated" means in the two feeds: neither API states it, but the catalogues
 * agree. ${rows.length} routes as of ${new Date().toISOString().slice(0, 10)}.
 */
export const JOINT_ROUTES: ReadonlySet<string> = new Set([
${rows.map(([code, dest]) => `  "${code}", // → ${dest?.en ?? ""}`).join("\n")}
]);
`;

writeFileSync(join(ROOT, "packages/core/src/data/jointRoutes.ts"), body);
console.log(`wrote ${rows.length} joint routes`);
