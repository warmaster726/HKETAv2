#!/usr/bin/env node
/** Restore the active manifest pointer to a previously published, fully validated KV release. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REFERENCE_DATASET_NAMES,
  type ReferenceDatasetName,
} from "../packages/core/src/referenceSnapshot.js";
import {
  parseAndVerifyReferenceDataset,
  validReferenceSnapshotDatasets,
  validateReferenceManifest,
  type RawReferenceSnapshot,
  type ReferenceManifest,
} from "../apps/web/src/data/referenceSnapshotSchema.js";
import {
  CloudflareKvClient,
  pruneReferenceSnapshots,
  readReferenceNamespaceId,
} from "./lib/reference-kv.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_ROOT = join(ROOT, ".cache", "reference-snapshot", "rollback");
const revision = process.argv[2] ?? "";
const validateOnly =
  process.argv.includes("--validate-only") ||
  process.env.REFERENCE_ROLLBACK_VALIDATE_ONLY === "true";
if (!/^[a-f0-9]{64}$/.test(revision)) {
  throw new Error(
    "Usage: npm run rollback:reference-snapshot -- <64-character retained reference revision>",
  );
}
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!apiToken || !accountId) {
  throw new Error(
    "Rollback requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the process environment",
  );
}
const namespaceId = await readReferenceNamespaceId(join(ROOT, "wrangler.jsonc"));
const kv = new CloudflareKvClient({ accountId, apiToken, namespaceId });
const directory = join(CACHE_ROOT, revision);
await mkdir(directory, { recursive: true });

async function readStoredManifest(
  key: string,
): Promise<{ bytes: Uint8Array; manifest: ReferenceManifest } | null> {
  const bytes = await kv.get(key);
  if (!bytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`Stored ${key} is not valid UTF-8 JSON`);
  }
  return { bytes, manifest: await validateReferenceManifest(value) };
}

const archivedManifestKey = `snapshots/${revision}/manifest.json`;
const archivedManifestBytes = await kv.get(archivedManifestKey);
if (!archivedManifestBytes)
  throw new Error(`No archived KV manifest exists for revision ${revision}`);
await writeFile(join(directory, "archived-manifest.json"), archivedManifestBytes);
let archivedValue: unknown;
try {
  archivedValue = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(archivedManifestBytes),
  );
} catch {
  throw new Error("The archived manifest is not valid UTF-8 JSON");
}
const manifest = await validateReferenceManifest(archivedValue);
if (manifest.revision !== revision)
  throw new Error("Archived manifest revision does not match the requested revision");

const parsedEntries: Array<[ReferenceDatasetName, unknown]> = [];
for (const name of REFERENCE_DATASET_NAMES) {
  const key = `snapshots/${revision}/${name}.json`;
  const bytes = await kv.get(key);
  if (!bytes) throw new Error(`Archived ${name} dataset is missing for revision ${revision}`);
  await writeFile(join(directory, `${name}.json`), bytes);
  const verified = await parseAndVerifyReferenceDataset(name, manifest.datasets[name], bytes);
  parsedEntries.push([name, verified.value]);
}
const parsed = Object.fromEntries(parsedEntries) as RawReferenceSnapshot["datasets"];
if (!validReferenceSnapshotDatasets(parsed)) {
  throw new Error(
    "The archived release no longer satisfies this client's cross-dataset invariants",
  );
}

if (validateOnly) {
  console.log(
    `Validated archived reference release ${revision} and all ${REFERENCE_DATASET_NAMES.length} ` +
      "datasets. Validation-only mode did not change the active manifest, rollback target, or archives.",
  );
  process.exit(0);
}

const active = await readStoredManifest("manifest.json");
const previous = await readStoredManifest("control/previous-manifest.json");
if (active && active.manifest.revision !== revision) {
  // Keep the complete release being replaced as the next rollback target.
  await kv.put("control/previous-manifest.json", active.bytes);
}
// This pointer is switched only after every archived value was fetched, hashed and schema-checked.
await kv.put("manifest.json", archivedManifestBytes);

const retained = new Set<string>([revision]);
if (active && active.manifest.revision !== revision) retained.add(active.manifest.revision);
else if (previous) retained.add(previous.manifest.revision);
const removed = await pruneReferenceSnapshots(kv, retained);
console.log(
  `Restored Workers KV reference-data pointer to ${revision}; ` +
    `retained ${retained.size} release(s), pruned ${removed.length} archived key(s). No app deployment was made.`,
);
