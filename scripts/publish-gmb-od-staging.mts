#!/usr/bin/env node
/**
 * Upload the validated GMB OD matrix as an isolated KV staging value.
 *
 * This key is deliberately outside the five-dataset reference manifest and has no production
 * reader. It seeds KV ahead of a later, separately reviewed application migration.
 *
 *   npm run publish:gmb-od-staging
 */
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CloudflareKvClient, readReferenceNamespaceId } from "./lib/reference-kv.mts";
import { createGmbOdStagingValue } from "./lib/gmb-od-staging.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.env.GMB_OD_SOURCE
  ? resolve(process.env.GMB_OD_SOURCE)
  : join(ROOT, "data", "gmb-fares-od.json");
const KEY = "staging/gmb-od/current.json";
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!apiToken || !accountId) {
  throw new Error(
    "Publishing requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the process environment",
  );
}

const source = JSON.parse(await readFile(SOURCE, "utf8")) as Record<string, unknown>;
const staged = createGmbOdStagingValue(source);
const namespaceId = await readReferenceNamespaceId(join(ROOT, "wrangler.jsonc"));
const kv = new CloudflareKvClient({ accountId, apiToken, namespaceId });
await kv.put(KEY, new Uint8Array(staged.bytes), {
  schemaVersion: 1,
  sha256: staged.sha256,
  odSha256: staged.odSha256,
  sourceGeneratedAt: (staged.value as { sourceGeneratedAt: string | null }).sourceGeneratedAt,
});

console.log(
  `Staged GMB OD matrix at ${KEY}: ${staged.bytes.byteLength} bytes, ` +
    `${(staged.value as { counts: { variants: number; fareRows: number } }).counts.variants} variants, ` +
    `${(staged.value as { counts: { variants: number; fareRows: number } }).counts.fareRows} cells, ` +
    `sha256 ${staged.sha256}. The active manifest and application readers were not changed.`,
);
