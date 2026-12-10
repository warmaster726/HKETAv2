#!/usr/bin/env node
/**
 * Temporary read-only production KV inspection for release/source provenance.
 *
 * This script deliberately uses only CloudflareKvClient.list() and get(). The workflow supplies a
 * read-only token, so an accidental write would also be rejected by Cloudflare. No dataset bytes,
 * source archives, credentials, or other large values are written to the diagnostic artifact.
 */
import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REFERENCE_DATASET_NAMES } from "../packages/core/src/referenceSnapshot.js";
import {
  validateReferenceManifest,
  type ReferenceManifest,
} from "../apps/web/src/data/referenceSnapshotSchema.js";
import { CloudflareKvClient, readReferenceNamespaceId } from "./lib/reference-kv.mts";
import {
  parseSourceSnapshotPointer,
  SOURCE_SNAPSHOT_LATEST_KEY,
  SOURCE_SNAPSHOT_PREVIOUS_KEY,
  sourceSnapshotKey,
  type SourceSnapshotPointer,
} from "./lib/source-snapshot.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, ".cache", "kv-diagnostic", "reference-kv-diagnostic.json");
const DEFAULT_CANDIDATE_REVISION =
  "2e5d3d44d4c5dd5a4927cad3bf2e7976f2082777631d198dfe9fbb10415b1e06";
const candidateRevision = process.env.CANDIDATE_REVISION?.trim() || DEFAULT_CANDIDATE_REVISION;
if (!/^[a-f0-9]{64}$/.test(candidateRevision)) {
  throw new Error("CANDIDATE_REVISION must be 64 lowercase hex characters");
}
const decoder = new TextDecoder("utf-8", { fatal: true });
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

interface JsonRead {
  key: string;
  exists: boolean;
  byteLength?: number;
  sha256?: string;
  value?: unknown;
  error?: string;
}

async function readJson(kv: CloudflareKvClient, key: string): Promise<JsonRead> {
  try {
    const bytes = await kv.get(key);
    if (!bytes) return { key, exists: false };
    const result: JsonRead = {
      key,
      exists: true,
      byteLength: bytes.byteLength,
      sha256: sha256(bytes),
    };
    try {
      result.value = JSON.parse(decoder.decode(bytes));
    } catch (error) {
      result.error = `Invalid UTF-8 JSON: ${errorMessage(error)}`;
    }
    return result;
  } catch (error) {
    return { key, exists: false, error: errorMessage(error) };
  }
}

interface ManifestRead extends JsonRead {
  manifest?: ReferenceManifest;
}

async function readManifest(kv: CloudflareKvClient, key: string): Promise<ManifestRead> {
  const stored = await readJson(kv, key);
  if (!stored.exists || stored.error || stored.value === undefined) return stored;
  try {
    return { ...stored, manifest: await validateReferenceManifest(stored.value) };
  } catch (error) {
    return { ...stored, error: errorMessage(error) };
  }
}

interface PointerRead extends JsonRead {
  pointer?: SourceSnapshotPointer;
  archiveExists?: boolean;
}

async function readSourcePointer(
  kv: CloudflareKvClient,
  key: string,
  sourceKeys: ReadonlySet<string>,
): Promise<PointerRead> {
  const stored = await readJson(kv, key);
  if (!stored.exists || stored.error || stored.value === undefined) return stored;
  try {
    const pointer = parseSourceSnapshotPointer(stored.value);
    return {
      ...stored,
      pointer,
      archiveExists: sourceKeys.has(sourceSnapshotKey(pointer.sourceSnapshotId)),
    };
  } catch (error) {
    return { ...stored, error: errorMessage(error) };
  }
}

interface DatasetCheck {
  key: string;
  exists: boolean;
  byteLength?: number;
  sha256?: string;
  matchesManifest?: boolean;
  generatedAt?: string | null;
  tdBuiltAt?: string | null;
  counts?: unknown;
  routeCount?: number;
  error?: string;
}

async function checkDataset(
  kv: CloudflareKvClient,
  revision: string,
  name: (typeof REFERENCE_DATASET_NAMES)[number],
  manifest: ReferenceManifest | undefined,
  listedKeys: ReadonlySet<string>,
): Promise<DatasetCheck> {
  const key = `snapshots/${revision}/${name}.json`;
  if (!listedKeys.has(key)) return { key, exists: false };
  try {
    const bytes = await kv.get(key);
    if (!bytes) return { key, exists: false, error: "Listed but GET returned no value" };
    const descriptor = manifest?.datasets[name];
    const result: DatasetCheck = {
      key,
      exists: true,
      byteLength: bytes.byteLength,
      sha256: sha256(bytes),
      matchesManifest: descriptor
        ? descriptor.byteLength === bytes.byteLength && descriptor.sha256 === sha256(bytes)
        : undefined,
    };
    if (name === "stops" || name === "routes") {
      const value = JSON.parse(decoder.decode(bytes)) as Record<string, unknown>;
      result.generatedAt = typeof value.generatedAt === "string" ? value.generatedAt : null;
      if (name === "stops") {
        result.tdBuiltAt = typeof value.tdBuiltAt === "string" ? value.tdBuiltAt : null;
        result.counts = value.counts ?? null;
      } else {
        result.routeCount = Array.isArray(value.routes) ? value.routes.length : undefined;
      }
    }
    return result;
  } catch (error) {
    return { key, exists: true, error: errorMessage(error) };
  }
}

const apiToken = process.env.CF_KV_READ_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!apiToken || !accountId) {
  throw new Error("Read-only inspection requires CF_KV_READ_TOKEN and CLOUDFLARE_ACCOUNT_ID");
}
const namespaceId = await readReferenceNamespaceId(join(ROOT, "wrangler.jsonc"));
const kv = new CloudflareKvClient({ accountId, apiToken, namespaceId });

const keys = (await kv.list("")).sort();
const keySet = new Set(keys);
const snapshotKeys = keys.filter((key) => key.startsWith("snapshots/"));
const sourceKeys = new Set(keys.filter((key) => key.startsWith("source-snapshots/")));
const controlKeys = keys.filter((key) => key.startsWith("control/"));
const manifestRevisions = [
  ...new Set(
    snapshotKeys
      .map((key) => /^snapshots\/([a-f0-9]{64})\/manifest\.json$/.exec(key)?.[1])
      .filter((revision): revision is string => Boolean(revision)),
  ),
].sort();

const [active, previous, sourceLatest, sourcePrevious] = await Promise.all([
  readManifest(kv, "manifest.json"),
  readManifest(kv, "control/previous-manifest.json"),
  readSourcePointer(kv, SOURCE_SNAPSHOT_LATEST_KEY, sourceKeys),
  readSourcePointer(kv, SOURCE_SNAPSHOT_PREVIOUS_KEY, sourceKeys),
]);

const revisions = [
  ...new Set(
    [
      candidateRevision,
      active.manifest?.revision,
      previous.manifest?.revision,
      sourceLatest.pointer?.referenceRevision,
      sourcePrevious.pointer?.referenceRevision,
      ...manifestRevisions,
    ].filter((revision): revision is string => Boolean(revision)),
  ),
].sort();
const archives = [];
for (const revision of revisions) {
  const stored = await readManifest(kv, `snapshots/${revision}/manifest.json`);
  const datasets = [];
  for (const name of REFERENCE_DATASET_NAMES) {
    datasets.push(await checkDataset(kv, revision, name, stored.manifest, keySet));
  }
  archives.push({
    revision,
    roles: [
      active.manifest?.revision === revision ? "active" : null,
      previous.manifest?.revision === revision ? "previous" : null,
      revision === candidateRevision ? "candidate" : null,
      sourceLatest.pointer?.referenceRevision === revision ? "source-latest" : null,
      sourcePrevious.pointer?.referenceRevision === revision ? "source-previous" : null,
    ].filter(Boolean),
    manifest: stored,
    datasets,
    complete:
      Boolean(stored.manifest) &&
      datasets.every(
        (dataset) => dataset.exists && dataset.matchesManifest === true && !dataset.error,
      ),
  });
}

const diagnostic = {
  inspectedAt: new Date().toISOString(),
  mode: "read-only",
  candidateRevision: candidateRevision,
  counts: {
    allKeys: keys.length,
    snapshotKeys: snapshotKeys.length,
    sourceSnapshotKeys: sourceKeys.size,
    controlKeys: controlKeys.length,
  },
  controlKeys,
  active,
  previous,
  sourceLatest,
  sourcePrevious,
  archives,
  candidateSourceKey: {
    key: `source-snapshots/${candidateRevision}.json`,
    exists: sourceKeys.has(`source-snapshots/${candidateRevision}.json`),
    note: "The candidate is a reference revision; this checks the exact key used by the failed restore. It is not expected to exist merely because the reference archive exists.",
  },
  snapshotKeys,
  sourceSnapshotKeys: [...sourceKeys].sort(),
};

const releaseRows = archives.map((archive) => {
  const stops = archive.datasets.find((dataset) => dataset.key.endsWith("/stops.json"));
  const routes = archive.datasets.find((dataset) => dataset.key.endsWith("/routes.json"));
  return `| \`${archive.revision}\` | ${archive.roles.join(", ") || "retained"} | ${archive.manifest.manifest?.publishedAt ?? "unavailable"} | ${stops?.generatedAt ?? "unavailable"} | ${stops?.tdBuiltAt ?? "null"} | ${routes?.generatedAt ?? "unavailable"} | ${archive.complete ? "complete" : "INCOMPLETE"} |`;
});
const pointerRow = (name: string, value: PointerRead): string =>
  `| ${name} | \`${value.pointer?.sourceSnapshotId ?? "unavailable"}\` | \`${value.pointer?.referenceRevision ?? "unavailable"}\` | ${value.pointer?.createdAt ?? "unavailable"} | ${value.archiveExists === undefined ? "unknown" : value.archiveExists ? "yes" : "NO"} | ${value.error ?? ""} |`;
const summary = [
  "## Read-only reference KV inspection",
  "",
  `- Inspected at: \`${diagnostic.inspectedAt}\``,
  `- Keys: ${keys.length} total; ${manifestRevisions.length} reference manifests; ${sourceKeys.size} source archives`,
  `- Candidate source-snapshot key exists: **${diagnostic.candidateSourceKey.exists ? "yes" : "no"}**`,
  "- No KV writes or deletes were performed.",
  "",
  "### Reference releases",
  "",
  "| Revision | Roles | Published at | Stops generatedAt | Stops tdBuiltAt | Routes generatedAt | Verification |",
  "|---|---|---|---|---|---|---|",
  ...releaseRows,
  "",
  "### Source pointers",
  "",
  "| Pointer | Source snapshot ID | Reference revision | Created at | Archive exists | Error |",
  "|---|---|---|---|---|---|",
  pointerRow("latest", sourceLatest),
  pointerRow("previous", sourcePrevious),
  "",
  "The complete JSON diagnostic is attached as the `reference-kv-diagnostic` artifact.",
  "",
].join("\n");

await mkdir(dirname(OUTPUT), { recursive: true });
await writeFile(OUTPUT, `${JSON.stringify(diagnostic, null, 2)}\n`);
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}
