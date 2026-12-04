import { db } from "../api.js";
import {
  MAX_REFERENCE_DATASET_BYTES,
  MAX_REFERENCE_MANIFEST_BYTES,
  REFERENCE_DATASET_NAMES,
  parseAndVerifyReferenceDataset,
  readBoundedResponseBody,
  validReferenceSnapshotDatasets,
  validateReferenceManifest,
  type RawReferenceSnapshot,
  type ReferenceDatasetName,
  type ReferenceManifest,
} from "./referenceSnapshotSchema.js";

export type {
  HolidayCalendarDataset,
  RawReferenceSnapshot,
  ReferenceDatasetDescriptor,
  ReferenceDatasetName,
  ReferenceManifest,
} from "./referenceSnapshotSchema.js";

const MANIFEST_PATH = "/api/reference/manifest";
const LAST_GOOD_KEY = "reference:last-good-manifest:v1";
const datasetCacheKey = (revision: string, name: ReferenceDatasetName) =>
  `reference:${revision}:${name}`;

declare const __INDEX_TAG__: string;
declare const __ROUTES_TAG__: string;
declare const __RAIL_TAG__: string;
declare const __REFERENCE_TAG__: string;
declare const __REFERENCE_DATASET_HASHES__: Record<ReferenceDatasetName, string>;

/** Reuse exact bundled bytes whenever a dataset is unchanged in a newer manifest. */
function bundledDatasetUrl(name: ReferenceDatasetName): string {
  switch (name) {
    case "stops": return `/data/stops.index.json?v=${__INDEX_TAG__}`;
    case "routes": return `/data/routes.index.json?v=${__ROUTES_TAG__}`;
    case "rail": return `/data/rail-stations.index.json?v=${__RAIL_TAG__}`;
    case "relationships":
      return `/data/reference-relationships.json?v=${__REFERENCE_DATASET_HASHES__.relationships}`;
    case "holidays":
      return `/data/public-holidays.json?v=${__REFERENCE_DATASET_HASHES__.holidays}`;
  }
}

async function readStoredDataset(
  manifest: ReferenceManifest,
  name: ReferenceDatasetName,
): Promise<{ text: string; value: unknown } | null> {
  try {
    const row = await db.kv.get(datasetCacheKey(manifest.revision, name));
    if (typeof row?.value !== "string" || row.value.length > manifest.datasets[name].byteLength) return null;
    const bytes = new TextEncoder().encode(row.value);
    return await parseAndVerifyReferenceDataset(name, manifest.datasets[name], bytes);
  } catch {
    return null;
  }
}

async function fetchDataset(
  manifest: ReferenceManifest,
  name: ReferenceDatasetName,
  signal?: AbortSignal,
): Promise<{ text: string; value: unknown }> {
  const bundledHash = typeof __REFERENCE_DATASET_HASHES__ === "object"
    ? __REFERENCE_DATASET_HASHES__[name]
    : null;
  const url = bundledHash === manifest.datasets[name].sha256
    ? bundledDatasetUrl(name)
    : `/api/reference/${manifest.revision}/${name}`;
  const response = await fetch(url, {
    signal,
    cache: "force-cache",
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Reference ${name} request returned HTTP ${response.status}`);
  const contentLengthHeader = response.headers.get("content-length");
  const declaredLength = contentLengthHeader === null ? 0 : Number(contentLengthHeader);
  if (contentLengthHeader !== null && (!Number.isSafeInteger(declaredLength) ||
      declaredLength !== manifest.datasets[name].byteLength || declaredLength > MAX_REFERENCE_DATASET_BYTES[name])) {
    throw new Error(`${name} response length disagrees with the manifest`);
  }
  const bytes = await readBoundedResponseBody(response, manifest.datasets[name].byteLength);
  return parseAndVerifyReferenceDataset(name, manifest.datasets[name], bytes);
}

async function readCompleteSnapshot(manifest: ReferenceManifest): Promise<RawReferenceSnapshot | null> {
  const rows = await Promise.all(REFERENCE_DATASET_NAMES.map((name) => readStoredDataset(manifest, name)));
  if (rows.some((row) => row === null)) return null;
  const datasets = Object.fromEntries(REFERENCE_DATASET_NAMES.map((name, index) => [name, rows[index]!.value])) as
    RawReferenceSnapshot["datasets"];
  if (!validReferenceSnapshotDatasets(datasets)) return null;
  return { manifest, revision: manifest.revision, datasets };
}

async function readLastGoodSnapshot(): Promise<RawReferenceSnapshot | null> {
  try {
    const row = await db.kv.get(LAST_GOOD_KEY);
    if (!row) return null;
    const manifest = await validateReferenceManifest(row.value);
    return await readCompleteSnapshot(manifest);
  } catch {
    return null;
  }
}

async function fetchAndStoreSnapshot(manifest: ReferenceManifest, signal?: AbortSignal): Promise<RawReferenceSnapshot> {
  const cached = await readCompleteSnapshot(manifest);
  if (cached) return cached;

  const rows = await Promise.all(REFERENCE_DATASET_NAMES.map(async (name) => {
    const local = await readStoredDataset(manifest, name);
    return local ?? fetchDataset(manifest, name, signal);
  }));
  const datasets = Object.fromEntries(REFERENCE_DATASET_NAMES.map((name, index) => [name, rows[index]!.value])) as
    RawReferenceSnapshot["datasets"];
  if (!validReferenceSnapshotDatasets(datasets)) {
    throw new Error("Reference-data snapshot failed cross-dataset validation");
  }

  const savedAt = Date.now();
  try {
    await db.transaction("rw", db.kv, async () => {
      const previous = await db.kv.get(LAST_GOOD_KEY);
      for (let index = 0; index < REFERENCE_DATASET_NAMES.length; index += 1) {
        const name = REFERENCE_DATASET_NAMES[index]!;
        await db.kv.put({ key: datasetCacheKey(manifest.revision, name), value: rows[index]!.text, savedAt });
      }
      await db.kv.put({ key: LAST_GOOD_KEY, value: manifest, savedAt });
      const previousRevision = isRecord(previous?.value) ? previous.value.revision : null;
      if (typeof previousRevision === "string" && previousRevision !== manifest.revision) {
        await Promise.all(REFERENCE_DATASET_NAMES.map((name) => db.kv.delete(datasetCacheKey(previousRevision, name))));
      }
    });
  } catch {
    // Private-mode/storage failure does not prevent this in-memory snapshot from being used.
  }
  return { manifest, revision: manifest.revision, datasets };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Fetch a complete compatible release from the runtime endpoint. If it is unreachable, return
 * the last complete cached release; never expose a partially downloaded new revision. If the
 * manifest is exactly the data baked into this build, the ordinary build-tagged asset loaders
 * already have those bytes and no duplicate multi-megabyte Workers KV download is needed.
 */
export async function loadLatestReferenceSnapshot(
  signal?: AbortSignal,
  activeRevision?: string,
): Promise<RawReferenceSnapshot | null> {
  let response: Response;
  try {
    response = await fetch(MANIFEST_PATH, {
      signal,
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  } catch {
    return readLastGoodSnapshot();
  }
  if (!response.ok) return readLastGoodSnapshot();

  let manifest: ReferenceManifest;
  try {
    const manifestBytes = await readBoundedResponseBody(response, MAX_REFERENCE_MANIFEST_BYTES);
    const manifestText = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes);
    manifest = await validateReferenceManifest(JSON.parse(manifestText));
  } catch {
    return readLastGoodSnapshot();
  }

  // The initial app state is the bundled release, so avoid downloading that same ~19 MiB again.
  // If an open tab currently has a different runtime revision, however, the manifest may be a
  // rollback to this bundle's release; fetch its archived KV values so the tab can switch back.
  if (typeof __REFERENCE_TAG__ === "string" && manifest.revision === __REFERENCE_TAG__ &&
      (activeRevision === undefined || activeRevision === __REFERENCE_TAG__)) return null;

  try {
    return await fetchAndStoreSnapshot(manifest, signal);
  } catch {
    return readLastGoodSnapshot();
  }
}
