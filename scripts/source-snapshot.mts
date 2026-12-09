#!/usr/bin/env node
/**
 * Create, store and restore complete build-source snapshots.
 *
 *   npm run source:snapshot -- create
 *   npm run source:snapshot -- restore --target-root .
 *   npm run source:snapshot -- restore --input .cache/source-snapshot/source-snapshot.json
 *
 * Creation and restoration both validate every dataset and file hash. The store commands use
 * the private REFERENCE_DATA KV namespace and never change the app's active manifest pointer.
 */
import { appendFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CloudflareKvClient, readReferenceNamespaceId } from "./lib/reference-kv.mts";
import {
  createSourceSnapshot,
  decodeSourceSnapshot,
  restoreSourceSnapshot,
  sourceSnapshotSummary,
} from "./lib/source-snapshot.mts";
import { publishSourceSnapshot, readStoredSourceSnapshot } from "./lib/source-snapshot-store.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    output: { type: "string" },
    input: { type: "string" },
    id: { type: "string" },
    "target-root": { type: "string" },
    "reference-manifest": { type: "string" },
    clean: { type: "boolean", default: false },
    "github-output": { type: "boolean", default: false },
  },
});
const command = positionals[0];

function emitOutputs(outputs: Record<string, string | boolean>): void {
  if (!values["github-output"] || !process.env.GITHUB_OUTPUT) return;
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${String(value)}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(""));
}

async function kvClient(): Promise<CloudflareKvClient> {
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!apiToken || !accountId) {
    throw new Error(
      "Source snapshot storage requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID",
    );
  }
  const namespaceId = await readReferenceNamespaceId(join(ROOT, "wrangler.jsonc"));
  return new CloudflareKvClient({ accountId, apiToken, namespaceId });
}

if (command === "create") {
  const output = values.output ?? join(ROOT, ".cache", "source-snapshot", "source-snapshot.json");
  const { snapshot, bytes } = await createSourceSnapshot(ROOT, {
    referenceManifestPath: values["reference-manifest"],
  });
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, bytes);
  console.log(`Created ${output}: ${JSON.stringify(sourceSnapshotSummary(snapshot))}`);
  emitOutputs({
    source_snapshot_id: snapshot.sourceSnapshotId,
    reference_revision: snapshot.referenceRevision,
    source_snapshot_path: output,
    source_snapshot_bytes: String(bytes.byteLength),
    gmb_od: snapshot.gmbOd !== null,
  });
} else if (command === "store") {
  if (!values.input) throw new Error("store requires --input <source-snapshot.json>");
  const bytes = new Uint8Array(await readFile(values.input));
  const snapshot = await decodeSourceSnapshot(bytes);
  const pointer = await publishSourceSnapshot(await kvClient(), bytes, snapshot);
  console.log(`Stored ${JSON.stringify(pointer)}`);
  emitOutputs({
    source_snapshot_id: pointer.sourceSnapshotId,
    reference_revision: pointer.referenceRevision,
    gmb_od: snapshot.gmbOd !== null,
  });
} else if (command === "restore") {
  const targetRoot = values["target-root"] ?? ROOT;
  if (values.input) {
    const bytes = new Uint8Array(await readFile(values.input));
    const snapshot = await decodeSourceSnapshot(bytes);
    await restoreSourceSnapshot(snapshot, targetRoot, { clean: values.clean });
    console.log(`Restored ${JSON.stringify(sourceSnapshotSummary(snapshot))} into ${targetRoot}`);
    emitOutputs({
      source_snapshot_id: snapshot.sourceSnapshotId,
      reference_revision: snapshot.referenceRevision,
      gmb_od: snapshot.gmbOd !== null,
    });
  } else {
    const stored = await readStoredSourceSnapshot(await kvClient(), values.id);
    await restoreSourceSnapshot(stored.snapshot, targetRoot, { clean: values.clean });
    console.log(
      `Restored ${JSON.stringify(sourceSnapshotSummary(stored.snapshot))} into ${targetRoot}`,
    );
    emitOutputs({
      source_snapshot_id: stored.snapshot.sourceSnapshotId,
      reference_revision: stored.snapshot.referenceRevision,
      gmb_od: stored.snapshot.gmbOd !== null,
    });
  }
} else {
  console.error(
    "Usage: tsx scripts/source-snapshot.mts create [--output file] | store --input file | restore [--input file | --id revision] [--target-root dir] [--clean]",
  );
  process.exit(2);
}
