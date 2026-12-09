#!/usr/bin/env node
/**
 * Validate, version and optionally publish the complete compatible app-data release.
 *
 * Publication is intentionally two-phase: write immutable dataset values first, then replace
 * the one small mutable manifest only after every value upload succeeded. KV is bound privately;
 * browsers read values only through the region-gated Worker endpoints.
 *
 *   npm run reference:snapshot                  # validate and stage under .cache/
 *   npm run publish:reference-snapshot         # stage, then publish through the KV REST API
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
  CloudflareKvClient,
  pruneReferenceSnapshots,
  readReferenceNamespaceId,
} from "./lib/reference-kv.mts";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REFERENCE_DATASET_NAMES,
  type ReferenceDatasetName,
} from "../packages/core/src/referenceSnapshot.js";
import { LWB_ROUTE_CODES_CAPTURED_AT } from "../packages/core/src/data/lwbRoutes.js";
import {
  REFERENCE_SCHEMA_VERSIONS,
  parseAndVerifyReferenceDataset,
  referenceRevision,
  referenceSha256,
  validReferenceDataset,
  validReferenceSnapshotDatasets,
  validateReferenceManifest,
  type RawReferenceSnapshot,
  type ReferenceManifest,
} from "../apps/web/src/data/referenceSnapshotSchema.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_DIR = join(ROOT, ".cache", "reference-snapshot");
const inputArg = process.argv.find((arg) => arg.startsWith("--input-dir="));
const INPUT_ROOT = resolve(
  inputArg?.slice("--input-dir=".length) || process.env.REFERENCE_SNAPSHOT_INPUT_DIR || ROOT,
);
const DATASET_FILES: Record<ReferenceDatasetName, string> = {
  stops: join(INPUT_ROOT, "data", "stops.index.json"),
  routes: join(INPUT_ROOT, "data", "routes.index.json"),
  rail: join(INPUT_ROOT, "data", "rail-stations.index.json"),
  relationships: join(
    INPUT_ROOT,
    "packages",
    "core",
    "src",
    "data",
    "reference-relationships.json",
  ),
  holidays: join(INPUT_ROOT, "packages", "domain", "src", "data", "public-holidays.json"),
};
const UPLOAD = process.argv.includes("--upload");

async function readReleaseInputs(): Promise<{
  bytes: Record<ReferenceDatasetName, Uint8Array>;
  datasets: RawReferenceSnapshot["datasets"];
}> {
  const raw = await Promise.all(
    REFERENCE_DATASET_NAMES.map(
      async (name) => [name, new Uint8Array(await readFile(DATASET_FILES[name]))] as const,
    ),
  );
  const bytes = Object.fromEntries(raw) as Record<ReferenceDatasetName, Uint8Array>;
  const parsed = Object.fromEntries(
    REFERENCE_DATASET_NAMES.map((name) => {
      let value: unknown;
      try {
        value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes[name]));
      } catch {
        throw new Error(`${DATASET_FILES[name]} is not valid UTF-8 JSON`);
      }
      if (!validReferenceDataset(name, value))
        throw new Error(`${name} dataset failed application schema validation`);
      return [name, value];
    }),
  ) as RawReferenceSnapshot["datasets"];
  if (!validReferenceSnapshotDatasets(parsed)) {
    throw new Error("Stop, route and relationship datasets are not a compatible catalogue release");
  }
  return { bytes, datasets: parsed };
}

async function readOptionalJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readFile(path, "utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function sourceMetadata(datasets: RawReferenceSnapshot["datasets"]): Record<string, unknown> {
  const stops = datasets.stops as Record<string, unknown>;
  const routes = datasets.routes as Record<string, unknown>;
  const holidays = datasets.holidays;
  const rail = datasets.rail as { sources?: unknown };
  return {
    stops: { generatedAt: stops.generatedAt ?? null, tdBuiltAt: stops.tdBuiltAt ?? null },
    routes: { generatedAt: routes.generatedAt ?? null },
    rail: rail.sources ?? {},
    relationships: {
      kmbGtfs: null,
      ctbGtfs: null,
      lwbOwnershipCapturedAt: LWB_ROUTE_CODES_CAPTURED_AT,
    },
    holidays: { source: holidays.source ?? null, capturedAt: holidays.capturedAt ?? null },
  };
}

async function fullSourceMetadata(
  datasets: RawReferenceSnapshot["datasets"],
): Promise<Record<string, unknown>> {
  const base = sourceMetadata(datasets);
  const [kmbGtfs, ctbGtfs] = await Promise.all([
    readOptionalJson(join(INPUT_ROOT, "data", "kmb-gtfs-schedules.json")),
    readOptionalJson(join(INPUT_ROOT, "data", "ctb-gtfs-schedules.json")),
  ]);
  const relationships = base.relationships as Record<string, unknown>;
  relationships.kmbGtfs = kmbGtfs
    ? {
        revisionDate: kmbGtfs.revisionDate ?? null,
        generatedAt: kmbGtfs.generatedAt ?? null,
      }
    : null;
  relationships.ctbGtfs = ctbGtfs
    ? {
        revisionDate: ctbGtfs.revisionDate ?? null,
        generatedAt: ctbGtfs.generatedAt ?? null,
      }
    : null;
  return base;
}

async function makeManifest(
  bytes: Record<ReferenceDatasetName, Uint8Array>,
  datasets: RawReferenceSnapshot["datasets"],
  sourceMetadataOverride?: Record<string, unknown>,
): Promise<ReferenceManifest> {
  const descriptors = {} as ReferenceManifest["datasets"];
  const hashes = {} as Record<ReferenceDatasetName, string>;
  for (const name of REFERENCE_DATASET_NAMES) {
    const body = bytes[name];
    const hash = await referenceSha256(body);
    hashes[name] = hash;
    descriptors[name] = {
      schemaVersion: REFERENCE_SCHEMA_VERSIONS[name],
      sha256: hash,
      byteLength: body.byteLength,
    };
  }
  const manifest: ReferenceManifest = {
    manifestSchema: 1,
    revision: await referenceRevision(hashes),
    publishedAt: new Date().toISOString(),
    clientContract: 1,
    sources: sourceMetadataOverride ?? (await fullSourceMetadata(datasets)),
    datasets: descriptors,
  };
  await validateReferenceManifest(manifest);
  return manifest;
}

async function readStoredManifest(
  kv: CloudflareKvClient,
  key: string,
): Promise<{ bytes: Uint8Array; manifest: ReferenceManifest } | null> {
  const bytes = await kv.get(key);
  if (!bytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error(
      `Stored ${key} is not valid UTF-8 JSON; refusing to replace the active release`,
    );
  }
  return { bytes, manifest: await validateReferenceManifest(value) };
}

async function publish(revision: string): Promise<void> {
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!apiToken || !accountId) {
    throw new Error(
      "Publishing requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the process environment",
    );
  }
  const namespaceId = await readReferenceNamespaceId(join(ROOT, "wrangler.jsonc"));
  const kv = new CloudflareKvClient({ accountId, apiToken, namespaceId });
  const active = await readStoredManifest(kv, "manifest.json");
  const previous = await readStoredManifest(kv, "control/previous-manifest.json");
  const manifestBytes = new Uint8Array(await readFile(join(OUTPUT_DIR, revision, "manifest.json")));

  // Reusing a complete source snapshot must not cause pointless KV writes. Verify the archived
  // release first; a missing/corrupt archive is repaired by the normal upload path below.
  if (active?.manifest.revision === revision) {
    try {
      const archived = await readStoredManifest(kv, `snapshots/${revision}/manifest.json`);
      if (!archived || archived.manifest.revision !== revision) throw new Error("archive missing");
      for (const name of REFERENCE_DATASET_NAMES) {
        const archivedBytes = await kv.get(`snapshots/${revision}/${name}.json`);
        if (!archivedBytes) throw new Error(`${name} archive missing`);
        await parseAndVerifyReferenceDataset(name, archived.manifest.datasets[name], archivedBytes);
      }
      console.log(
        `Reference release ${revision} is already active and complete; no KV writes needed.`,
      );
      return;
    } catch (error) {
      console.warn(
        `Active release ${revision} has an incomplete/invalid archive; it will be repaired: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // KV is eventually consistent, so keep each complete release under immutable revision keys.
  // The active pointer is changed only after all five datasets and the archived manifest are stored.
  await Promise.all(
    REFERENCE_DATASET_NAMES.map((name) =>
      kv.put(`snapshots/${revision}/${name}.json`, bytes[name], {
        byteLength: bytes[name].byteLength,
      }),
    ),
  );
  await kv.put(`snapshots/${revision}/manifest.json`, manifestBytes);

  // Preserve the previously active complete release for rollback. Re-publishing the same content
  // updates metadata but does not overwrite the prior distinct rollback target.
  if (active && active.manifest.revision !== revision) {
    await kv.put("control/previous-manifest.json", active.bytes);
  }

  // This mutable pointer is written last. A failure before this point leaves the old release live.
  await kv.put("manifest.json", manifestBytes);

  const retained = new Set<string>([revision]);
  if (active && active.manifest.revision !== revision) retained.add(active.manifest.revision);
  else if (previous) retained.add(previous.manifest.revision);
  const removed = await pruneReferenceSnapshots(kv, retained);
  console.log(
    `Published ${revision} to Workers KV (${REFERENCE_DATASET_NAMES.length} datasets); ` +
      `retained ${retained.size} release(s), pruned ${removed.length} archived key(s).`,
  );
}

const { bytes, datasets } = await readReleaseInputs();
let sourceMetadataOverride: Record<string, unknown> | undefined;
if (INPUT_ROOT !== ROOT) {
  const storedManifest = await readOptionalJson(join(INPUT_ROOT, "manifest.json"));
  if (storedManifest) {
    const validated = await validateReferenceManifest(storedManifest);
    sourceMetadataOverride = validated.sources;
  }
}
const manifest = await makeManifest(bytes, datasets, sourceMetadataOverride);
const directory = join(OUTPUT_DIR, manifest.revision);
await mkdir(directory, { recursive: true });
await Promise.all(
  REFERENCE_DATASET_NAMES.map((name) => writeFile(join(directory, `${name}.json`), bytes[name])),
);
const manifestPath = join(OUTPUT_DIR, "manifest.json");
const manifestBody = `${JSON.stringify(manifest, null, 2)}\n`;
await Promise.all([
  writeFile(manifestPath, manifestBody),
  // Keep a copy with the immutable datasets so the live pointer can be rolled back later.
  writeFile(join(directory, "manifest.json"), manifestBody),
]);

const totalBytes = Object.values(bytes).reduce((sum, body) => sum + body.byteLength, 0);
const sourceManifestHash = createHash("sha256")
  .update(await readFile(manifestPath))
  .digest("hex");
console.log(
  `Reference release ${manifest.revision}: ${(totalBytes / 1024 / 1024).toFixed(2)} MiB, manifest sha256 ${sourceManifestHash}`,
);
for (const name of REFERENCE_DATASET_NAMES) {
  console.log(
    `  ${name}: ${manifest.datasets[name].byteLength} bytes, sha256 ${manifest.datasets[name].sha256}`,
  );
}
if (UPLOAD) await publish(manifest.revision);
else console.log(`Validated/staged under ${OUTPUT_DIR}; no KV upload requested.`);
