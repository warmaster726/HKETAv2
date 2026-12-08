#!/usr/bin/env node
/** Refresh the generated LWB ownership values from TD's franchised-bus route GeoJSON. */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fetchRawSourceJson } from "./lib/raw-source.mts";
import { lwbRouteCodesFrom } from "./lib/lwb-route-codes.mts";

const FEED = "https://static.data.gov.hk/td/routes-fares-geojson/JSON_BUS.json";
const OUT = fileURLToPath(new URL("../packages/core/src/data/lwbRoutes.ts", import.meta.url));
const source = await fetchRawSourceJson<unknown>(FEED, {
  headers: { "user-agent": "hkbus-eta-widget/0.1" },
  timeoutMs: 60_000,
});
if (source === null) throw new Error(`${FEED} was not found`);
const codes = lwbRouteCodesFrom(source);
const capturedAt = new Date().toISOString();
const body = codes.map((code) => `  ${JSON.stringify(code)},`).join("\n");
await writeFile(
  OUT,
  `/**
 * Published operator ownership — GENERATED, do not edit by hand.
 *
 * Source: ${FEED}
 * Entries whose companyCode includes LWB, including LWB+CTB.
 * Regenerate with \`npm run data:lwb-ownership\`.
 */
export const LWB_ROUTE_CODES_CAPTURED_AT: string = ${JSON.stringify(capturedAt)};
export const LWB_ROUTE_CODES: readonly string[] = [
${body}
];
`,
);
console.log(`${codes.length} LWB-owned route codes fetched ${capturedAt} -> ${OUT}`);
