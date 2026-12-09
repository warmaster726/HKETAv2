import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  REFERENCE_DATASET_NAMES,
  type ReferenceDatasetName,
} from "../../packages/core/src/referenceSnapshot.js";
import {
  REFERENCE_SCHEMA_VERSIONS,
  referenceRevision,
  validReferenceDataset,
  validReferenceSnapshotDatasets,
  validateReferenceManifest,
  type RawReferenceSnapshot,
  type ReferenceManifest,
} from "../../apps/web/src/data/referenceSnapshotSchema.js";
import { createGmbOdStagingValue } from "./gmb-od-staging.mts";

export const SOURCE_SNAPSHOT_SCHEMA_VERSION = 1;
export const MAX_SOURCE_SNAPSHOT_BYTES = 24 * 1024 * 1024;
export const MAX_SOURCE_SNAPSHOT_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;

const DATASET_PATHS: Record<ReferenceDatasetName, string> = {
  stops: "data/stops.index.json",
  routes: "data/routes.index.json",
  rail: "data/rail-stations.index.json",
  relationships: "packages/core/src/data/reference-relationships.json",
  holidays: "packages/domain/src/data/public-holidays.json",
};
const SOURCE_ROOTS = ["data/", "packages/core/src/data/", "packages/domain/src/data/"];
const GMB_OD_PATH = "data/gmb-fares-od.json";

export interface SourceSnapshotFile {
  path: string;
  sha256: string;
  byteLength: number;
  contentBase64: string;
}

export interface SourceSnapshotGmbOd {
  path: typeof GMB_OD_PATH;
  sha256: string;
  byteLength: number;
  sourceGeneratedAt: string | null;
}

export interface SourceSnapshot {
  schemaVersion: typeof SOURCE_SNAPSHOT_SCHEMA_VERSION;
  sourceSnapshotId: string;
  referenceRevision: string;
  createdAt: string;
  referenceManifest: ReferenceManifest | null;
  gmbOd: SourceSnapshotGmbOd | null;
  files: SourceSnapshotFile[];
}

export interface SourceSnapshotPointer {
  schemaVersion: 1;
  sourceSnapshotId: string;
  referenceRevision: string;
  createdAt: string;
  sha256: string;
  byteLength: number;
}

const sha256 = (value: string | Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isHex = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
/** UTF-16 code-unit ordering, matching the default `Array.prototype.sort()`. */
const comparePaths = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function safeSourcePath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes("\0")) return false;
  if (path.split("/").some((part) => part === ".." || part === "")) return false;
  return SOURCE_ROOTS.some((root) => path.startsWith(root));
}

async function collectFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) files.push(relative(root, path).split("\\").join("/"));
    }
  }
  for (const sourceRoot of SOURCE_ROOTS) {
    const directory = join(root, sourceRoot);
    try {
      await visit(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return files.sort(comparePaths);
}

function parseJson(bytes: Uint8Array, label: string): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`${label} is not valid UTF-8 JSON`);
  }
}

async function validateRequiredDatasets(
  files: ReadonlyMap<string, Uint8Array>,
): Promise<{ revision: string; manifest: ReferenceManifest["datasets"] }> {
  const parsed = {} as RawReferenceSnapshot["datasets"];
  const hashes = {} as Record<ReferenceDatasetName, string>;
  const descriptors = {} as ReferenceManifest["datasets"];
  for (const name of REFERENCE_DATASET_NAMES) {
    const path = DATASET_PATHS[name];
    const bytes = files.get(path);
    if (!bytes) throw new Error(`Source snapshot is missing required dataset ${path}`);
    const value = parseJson(bytes, path);
    if (!validReferenceDataset(name, value)) {
      throw new Error(`${path} failed application schema validation`);
    }
    parsed[name] = value as never;
    hashes[name] = sha256(bytes);
    descriptors[name] = {
      schemaVersion: REFERENCE_SCHEMA_VERSIONS[name],
      sha256: hashes[name],
      byteLength: bytes.byteLength,
    };
  }
  if (!validReferenceSnapshotDatasets(parsed)) {
    throw new Error("Source snapshot datasets are not a compatible catalogue release");
  }
  return { revision: await referenceRevision(hashes), manifest: descriptors };
}

function snapshotIdFor(
  files: ReadonlyArray<Pick<SourceSnapshotFile, "path" | "sha256" | "byteLength">>,
  referenceRevisionValue: string,
  createdAt: string,
  referenceManifest: ReferenceManifest | null,
  gmbOd: SourceSnapshotGmbOd | null,
): string {
  // The timestamp is inside the identity. Re-storing one id must never rewrite different bytes
  // under the same immutable key, so every preparation is either byte-identical or has a new id.
  // Sort here as well as at decode time: an archive's file order must never change its identity.
  // The optional manifest/sidecar metadata is part of the identity too: changing provenance must
  // never leave different archive bytes under the same immutable key.
  const material = `${[...files]
    .sort((a, b) => comparePaths(a.path, b.path))
    .map((file) => `${file.path}\n${file.sha256}\n${file.byteLength}\n`)
    .join(
      "",
    )}referenceRevision:${referenceRevisionValue}\ncreatedAt:${createdAt}\nreferenceManifest:${JSON.stringify(
    referenceManifest,
  )}\ngmbOd:${JSON.stringify(gmbOd)}\n`;
  return sha256(material);
}

/** Build a compressed, self-validating source release without contacting any upstream. */
export async function createSourceSnapshot(
  root: string,
  options: { createdAt?: string; referenceManifestPath?: string } = {},
): Promise<{ snapshot: SourceSnapshot; bytes: Uint8Array }> {
  const paths = await collectFiles(root);
  const files: SourceSnapshotFile[] = [];
  const bytesByPath = new Map<string, Uint8Array>();
  for (const path of paths) {
    const bytes = new Uint8Array(await readFile(join(root, path)));
    bytesByPath.set(path, bytes);
    files.push({
      path,
      sha256: sha256(bytes),
      byteLength: bytes.byteLength,
      contentBase64: Buffer.from(bytes).toString("base64"),
    });
  }
  for (const [path, bytes] of bytesByPath) {
    if (path.endsWith(".json")) parseJson(bytes, path);
  }

  const required = await validateRequiredDatasets(bytesByPath);
  const manifestPath =
    options.referenceManifestPath ?? join(root, ".cache", "reference-snapshot", "manifest.json");
  const manifestRequired = options.referenceManifestPath !== undefined;
  let referenceManifest: ReferenceManifest | null = null;
  try {
    const candidate = await validateReferenceManifest(
      parseJson(new Uint8Array(await readFile(manifestPath)), "reference manifest"),
    );
    if (candidate.revision !== required.revision) {
      throw new Error("Reference manifest revision does not match the source datasets");
    }
    for (const name of REFERENCE_DATASET_NAMES) {
      const descriptor = candidate.datasets[name];
      if (
        descriptor.sha256 !== required.manifest[name].sha256 ||
        descriptor.byteLength !== required.manifest[name].byteLength
      ) {
        throw new Error(`Reference manifest ${name} descriptor does not match its dataset`);
      }
    }
    referenceManifest = candidate;
  } catch (error) {
    if (!manifestRequired && (error as NodeJS.ErrnoException).code === "ENOENT") {
      // The manifest is optional for ad-hoc source archives; the publisher always supplies one.
    } else {
      throw error;
    }
  }

  let gmbOd: SourceSnapshotGmbOd | null = null;
  const gmbBytes = bytesByPath.get(GMB_OD_PATH);
  if (gmbBytes) {
    const staged = createGmbOdStagingValue(parseJson(gmbBytes, GMB_OD_PATH));
    gmbOd = {
      path: GMB_OD_PATH,
      sha256: sha256(gmbBytes),
      byteLength: gmbBytes.byteLength,
      sourceGeneratedAt: staged.value.sourceGeneratedAt,
    };
  }

  const createdAt = options.createdAt ?? new Date().toISOString();
  const sourceSnapshotId = snapshotIdFor(
    files,
    required.revision,
    createdAt,
    referenceManifest,
    gmbOd,
  );
  const snapshot: SourceSnapshot = {
    schemaVersion: SOURCE_SNAPSHOT_SCHEMA_VERSION,
    sourceSnapshotId,
    referenceRevision: required.revision,
    createdAt,
    referenceManifest,
    gmbOd,
    files,
  };
  const bytes = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(snapshot)), { level: 9 }));
  if (bytes.byteLength > MAX_SOURCE_SNAPSHOT_BYTES) {
    throw new Error(
      `Source snapshot is ${bytes.byteLength} bytes; the ${MAX_SOURCE_SNAPSHOT_BYTES}-byte KV safety limit was exceeded`,
    );
  }
  // Round-trip before any upload so a malformed archive can never become the latest pointer.
  await decodeSourceSnapshot(bytes);
  return { snapshot, bytes };
}

/** Validate archive structure, every hash, all five datasets and the optional GMB OD sidecar. */
export async function decodeSourceSnapshot(bytes: Uint8Array): Promise<SourceSnapshot> {
  if (bytes.byteLength > MAX_SOURCE_SNAPSHOT_BYTES) {
    throw new Error("Source snapshot exceeds the KV safety size limit");
  }
  let value: unknown;
  try {
    const json = gunzipSync(Buffer.from(bytes), {
      maxOutputLength: MAX_SOURCE_SNAPSHOT_UNCOMPRESSED_BYTES,
    }).toString("utf8");
    value = JSON.parse(json);
  } catch {
    throw new Error("Source snapshot is not a valid bounded gzip JSON archive");
  }
  if (!isRecord(value) || value.schemaVersion !== SOURCE_SNAPSHOT_SCHEMA_VERSION) {
    throw new Error("Source snapshot has an unsupported schema");
  }
  if (
    !isHex(value.sourceSnapshotId) ||
    !isHex(value.referenceRevision) ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !Array.isArray(value.files)
  ) {
    throw new Error("Source snapshot has an unsupported shape");
  }

  const seen = new Set<string>();
  const files: SourceSnapshotFile[] = [];
  const bytesByPath = new Map<string, Uint8Array>();
  for (const entry of value.files) {
    if (
      !isRecord(entry) ||
      typeof entry.path !== "string" ||
      !safeSourcePath(entry.path) ||
      seen.has(entry.path) ||
      !isHex(entry.sha256) ||
      !Number.isSafeInteger(entry.byteLength) ||
      (entry.byteLength as number) < 0 ||
      typeof entry.contentBase64 !== "string" ||
      entry.contentBase64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(entry.contentBase64)
    ) {
      throw new Error("Source snapshot contains an invalid file entry");
    }
    const bytes = new Uint8Array(Buffer.from(entry.contentBase64, "base64"));
    if (bytes.byteLength !== entry.byteLength || sha256(bytes) !== entry.sha256) {
      throw new Error(`Source snapshot file failed its hash/length check: ${entry.path}`);
    }
    seen.add(entry.path);
    files.push({
      path: entry.path,
      sha256: entry.sha256,
      byteLength: entry.byteLength,
      contentBase64: entry.contentBase64,
    });
    bytesByPath.set(entry.path, bytes);
  }
  for (const [path, bytes] of bytesByPath) {
    if (path.endsWith(".json")) parseJson(bytes, path);
  }
  files.sort((a, b) => comparePaths(a.path, b.path));
  const required = await validateRequiredDatasets(bytesByPath);
  if (required.revision !== value.referenceRevision) {
    throw new Error("Source snapshot reference revision does not match its datasets");
  }
  let referenceManifest: ReferenceManifest | null = null;
  if (value.referenceManifest !== null) {
    referenceManifest = await validateReferenceManifest(value.referenceManifest);
    if (referenceManifest.revision !== required.revision) {
      throw new Error("Source snapshot manifest revision does not match its datasets");
    }
    for (const name of REFERENCE_DATASET_NAMES) {
      const descriptor = referenceManifest.datasets[name];
      if (
        descriptor.sha256 !== required.manifest[name].sha256 ||
        descriptor.byteLength !== required.manifest[name].byteLength
      ) {
        throw new Error(`Source snapshot manifest ${name} descriptor is inconsistent`);
      }
    }
  }

  let gmbOd: SourceSnapshotGmbOd | null = null;
  const gmbBytes = bytesByPath.get(GMB_OD_PATH);
  if (value.gmbOd !== null) {
    if (
      !isRecord(value.gmbOd) ||
      value.gmbOd.path !== GMB_OD_PATH ||
      !isHex(value.gmbOd.sha256) ||
      !Number.isSafeInteger(value.gmbOd.byteLength) ||
      !gmbBytes ||
      value.gmbOd.sha256 !== sha256(gmbBytes) ||
      value.gmbOd.byteLength !== gmbBytes.byteLength
    ) {
      throw new Error("Source snapshot GMB OD descriptor is inconsistent");
    }
    const staged = createGmbOdStagingValue(parseJson(gmbBytes, GMB_OD_PATH));
    if (value.gmbOd.sourceGeneratedAt !== staged.value.sourceGeneratedAt) {
      throw new Error("Source snapshot GMB OD provenance is inconsistent");
    }
    gmbOd = {
      path: GMB_OD_PATH,
      sha256: value.gmbOd.sha256,
      byteLength: value.gmbOd.byteLength,
      sourceGeneratedAt: staged.value.sourceGeneratedAt,
    };
  } else if (gmbBytes) {
    throw new Error("Source snapshot contains an unvalidated GMB OD sidecar");
  }

  if (
    snapshotIdFor(files, required.revision, value.createdAt, referenceManifest, gmbOd) !==
    value.sourceSnapshotId
  ) {
    throw new Error("Source snapshot id does not match its file inventory and metadata");
  }

  return {
    schemaVersion: SOURCE_SNAPSHOT_SCHEMA_VERSION,
    sourceSnapshotId: value.sourceSnapshotId,
    referenceRevision: value.referenceRevision,
    createdAt: value.createdAt,
    referenceManifest,
    gmbOd,
    files,
  };
}

/**
 * Restore only validated, repository-relative source files.
 *
 * `clean` removes the managed source roots first, so an older snapshot cannot accidentally be
 * combined with a newer file that happened to be present in the checkout.
 */
export async function restoreSourceSnapshot(
  snapshot: SourceSnapshot,
  targetRoot: string,
  options: { clean?: boolean } = {},
): Promise<void> {
  const root = resolve(targetRoot);
  if (options.clean) {
    if (dirname(root) === root) throw new Error("Refusing to clean a filesystem root");
    for (const sourceRoot of SOURCE_ROOTS) {
      const relativeRoot = sourceRoot.replace(/\/$/, "");
      if (!safeSourcePath(`${relativeRoot}/.keep`)) {
        throw new Error(`Unsafe managed source root: ${sourceRoot}`);
      }
      await rm(join(root, relativeRoot), { recursive: true, force: true });
    }
    await rm(join(root, "manifest.json"), { force: true });
  }
  for (const file of snapshot.files) {
    if (!safeSourcePath(file.path)) throw new Error(`Unsafe source path: ${file.path}`);
    const destination = resolve(root, file.path);
    const relativePath = relative(root, destination);
    if (!relativePath || relativePath.startsWith("..") || relativePath.includes("\0")) {
      throw new Error(`Source path escapes the restore root: ${file.path}`);
    }
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, Buffer.from(file.contentBase64, "base64"));
  }
  if (snapshot.referenceManifest) {
    await writeFile(
      join(root, "manifest.json"),
      `${JSON.stringify(snapshot.referenceManifest, null, 2)}\n`,
    );
  }
}

export function parseSourceSnapshotPointer(value: unknown): SourceSnapshotPointer {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !isHex(value.sourceSnapshotId) ||
    !isHex(value.referenceRevision) ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !isHex(value.sha256) ||
    !Number.isSafeInteger(value.byteLength) ||
    (value.byteLength as number) < 1 ||
    (value.byteLength as number) > MAX_SOURCE_SNAPSHOT_BYTES
  ) {
    throw new Error("Source snapshot pointer has an unsupported shape");
  }
  return {
    schemaVersion: 1,
    sourceSnapshotId: value.sourceSnapshotId,
    referenceRevision: value.referenceRevision,
    createdAt: value.createdAt,
    sha256: value.sha256,
    byteLength: value.byteLength as number,
  };
}

export function sourceSnapshotKey(id: string): string {
  if (!isHex(id)) throw new Error("Source snapshot id must be 64 lowercase hex characters");
  return `source-snapshots/${id}.json`;
}

export const SOURCE_SNAPSHOT_LATEST_KEY = "control/source-latest.json";
export const SOURCE_SNAPSHOT_PREVIOUS_KEY = "control/source-previous.json";

export function sourceSnapshotSummary(snapshot: SourceSnapshot): Record<string, unknown> {
  return {
    sourceSnapshotId: snapshot.sourceSnapshotId,
    referenceRevision: snapshot.referenceRevision,
    createdAt: snapshot.createdAt,
    files: snapshot.files.length,
    bytes: snapshot.files.reduce((sum, file) => sum + file.byteLength, 0),
    gmbOd: snapshot.gmbOd !== null,
  };
}
