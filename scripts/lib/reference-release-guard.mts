import {
  REFERENCE_DATASET_NAMES,
  type ReferenceDatasetName,
} from "../../packages/core/src/referenceSnapshot.js";
import {
  MAX_REFERENCE_MANIFEST_BYTES,
  parseAndVerifyReferenceDataset,
  validateReferenceManifest,
  validReferenceSnapshotDatasets,
  type RawReferenceSnapshot,
  type ReferenceManifest,
} from "../../apps/web/src/data/referenceSnapshotSchema.js";
import { pruneReferenceSnapshots, type CloudflareKvClient } from "./reference-kv.mts";

export const ACTIVE_REFERENCE_MANIFEST_KEY = "manifest.json";
export const PREVIOUS_REFERENCE_MANIFEST_KEY = "control/previous-manifest.json";

/**
 * Read-back budget for an archive/pointer that was just written.
 *
 * Workers KV caches negative lookups as well as values. A key read before its write becomes
 * visible can therefore keep returning 404 for up to roughly a minute. The publication guard
 * must not mistake that propagation delay for a lost dataset, so archive read-back gets a
 * two-minute budget instead of the short retry used for ordinary control-pointer discovery.
 */
export const KV_ARCHIVE_READBACK_POLICY = {
  attempts: 25,
  retryDelayMs: 5_000,
} as const;

export type ReferenceReleaseOrigin = "active" | "previous" | "candidate" | "archive";
export type ReferenceGuardAction =
  | "active"
  | "published"
  | "restored"
  | "rolled-back"
  | "validated"
  | "would-restore"
  | "unavailable";

export interface StoredReferenceManifest {
  key: string;
  bytes: Uint8Array;
  manifest: ReferenceManifest;
}

export interface VerifiedReferenceRelease extends StoredReferenceManifest {
  origin: ReferenceReleaseOrigin;
  datasets: Record<ReferenceDatasetName, Uint8Array>;
}

export interface ReferenceReleaseAttempt {
  origin: "active" | "previous";
  key: string;
  error: string;
}

export interface ReferenceCandidate {
  /** Exact manifest bytes staged for the immutable archive and active pointer. */
  manifestBytes: Uint8Array;
  /** Exact dataset bytes staged for the candidate archive. */
  datasets: Record<ReferenceDatasetName, Uint8Array>;
}

export interface ReferenceGuardOptions {
  /** Validate the candidate/target and current releases without changing a KV pointer. */
  validateOnly?: boolean;
  /** Re-read KV before declaring a release unusable (KV is eventually consistent). */
  verificationAttempts?: number;
  retryDelayMs?: number;
  /** Longer read-back budget for keys that were just written. */
  archiveVerificationAttempts?: number;
  archiveRetryDelayMs?: number;
}

export type ReferenceGuardRequest =
  | ({ action: "ensure" } & ReferenceGuardOptions)
  | ({ action: "publish"; candidate: ReferenceCandidate } & ReferenceGuardOptions)
  | ({ action: "rollback"; revision: string } & ReferenceGuardOptions);

export interface ReferenceGuardResult {
  action: ReferenceGuardAction;
  release: VerifiedReferenceRelease | null;
  /** Verification failures for the existing active/previous releases, if any. */
  attempts: ReferenceReleaseAttempt[];
  /** KV keys written by this operation, in write order. */
  writes: string[];
  /** Obsolete archive keys removed after a successful publication or rollback. */
  prunedKeys: string[];
}

export class ReferenceReleaseGuardError extends Error {
  readonly recovery: ReferenceGuardResult | null;

  constructor(message: string, recovery: ReferenceGuardResult | null, options?: ErrorOptions) {
    super(message, options);
    this.name = "ReferenceReleaseGuardError";
    this.recovery = recovery;
  }
}

interface GuardContext {
  kv: CloudflareKvClient;
  verificationAttempts: number;
  retryDelayMs: number;
  archiveVerificationAttempts: number;
  archiveRetryDelayMs: number;
  writes: string[];
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let index = 0; index < a.byteLength; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

async function withRetries<T>(
  operation: () => Promise<T>,
  attempts: number,
  retryDelayMs: number,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < attempts && retryDelayMs > 0) await wait(retryDelayMs);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function put(
  ctx: GuardContext,
  key: string,
  bytes: Uint8Array,
  metadata?: Record<string, unknown>,
): Promise<void> {
  await ctx.kv.put(key, bytes, metadata);
  ctx.writes.push(key);
}

async function parseManifestBytes(
  bytes: Uint8Array,
  key: string,
  expectedRevision?: string,
): Promise<StoredReferenceManifest> {
  if (bytes.byteLength > MAX_REFERENCE_MANIFEST_BYTES) {
    throw new Error(
      `Stored ${key} exceeds the ${MAX_REFERENCE_MANIFEST_BYTES}-byte manifest limit`,
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`Stored ${key} is not valid UTF-8 JSON`);
  }
  let manifest: ReferenceManifest;
  try {
    manifest = await validateReferenceManifest(value);
  } catch (error) {
    throw new Error(`Stored ${key} is invalid: ${errorMessage(error)}`, { cause: error });
  }
  if (expectedRevision && manifest.revision !== expectedRevision) {
    throw new Error(
      `Stored ${key} declares revision ${manifest.revision}, expected ${expectedRevision}`,
    );
  }
  return { key, bytes, manifest };
}

async function readManifest(
  kv: CloudflareKvClient,
  key: string,
  expectedRevision?: string,
): Promise<StoredReferenceManifest> {
  const bytes = await kv.get(key);
  if (!bytes) throw new Error(`No reference manifest exists at ${key}`);
  return parseManifestBytes(bytes, key, expectedRevision);
}

/** Verify exact dataset bytes against a manifest and the complete cross-dataset contract. */
async function verifyReleaseBytes(
  stored: StoredReferenceManifest,
  datasetBytes: Record<ReferenceDatasetName, Uint8Array>,
  origin: ReferenceReleaseOrigin,
): Promise<VerifiedReferenceRelease> {
  const datasets = {} as Record<ReferenceDatasetName, Uint8Array>;
  const parsedEntries: Array<[ReferenceDatasetName, unknown]> = [];
  for (const name of REFERENCE_DATASET_NAMES) {
    const bytes = datasetBytes[name];
    if (!bytes) throw new Error(`Candidate ${name} dataset is missing`);
    const verified = await parseAndVerifyReferenceDataset(
      name,
      stored.manifest.datasets[name],
      bytes,
    );
    datasets[name] = bytes;
    parsedEntries.push([name, verified.value]);
  }
  const parsed = Object.fromEntries(parsedEntries) as RawReferenceSnapshot["datasets"];
  if (!validReferenceSnapshotDatasets(parsed)) {
    throw new Error(
      `Reference release ${stored.manifest.revision} failed cross-dataset validation`,
    );
  }
  return { ...stored, origin, datasets };
}

/**
 * Verify one complete KV data release. The control pointer and its archived manifest must be the
 * same bytes; every archived dataset must then match the manifest hash/length and schema, and the
 * five datasets must satisfy the cross-dataset invariants.
 */
async function verifyRelease(
  kv: CloudflareKvClient,
  stored: StoredReferenceManifest,
  origin: ReferenceReleaseOrigin,
): Promise<VerifiedReferenceRelease> {
  const revision = stored.manifest.revision;
  const archiveKey = `snapshots/${revision}/manifest.json`;
  const archived = await readManifest(kv, archiveKey, revision);
  if (!sameBytes(stored.bytes, archived.bytes)) {
    throw new Error(`Archived manifest for ${revision} disagrees with the ${origin} pointer`);
  }

  const datasetBytes = {} as Record<ReferenceDatasetName, Uint8Array>;
  for (const name of REFERENCE_DATASET_NAMES) {
    const key = `snapshots/${revision}/${name}.json`;
    const bytes = await kv.get(key);
    if (!bytes) {
      throw new Error(`Archived ${name} dataset is missing for revision ${revision}`);
    }
    datasetBytes[name] = bytes;
  }
  return verifyReleaseBytes(stored, datasetBytes, origin);
}

/** Independently verify active and previous; neither pointer is trusted without its archive. */
async function verifyKnownReleases(ctx: GuardContext): Promise<{
  active: VerifiedReferenceRelease | null;
  previous: VerifiedReferenceRelease | null;
  attempts: ReferenceReleaseAttempt[];
}> {
  const attempts: ReferenceReleaseAttempt[] = [];
  const verifyPointer = async (
    origin: "active" | "previous",
    key: string,
  ): Promise<VerifiedReferenceRelease | null> => {
    try {
      return await withRetries(
        async () => verifyRelease(ctx.kv, await readManifest(ctx.kv, key), origin),
        ctx.verificationAttempts,
        ctx.retryDelayMs,
      );
    } catch (error) {
      attempts.push({ origin, key, error: errorMessage(error) });
      return null;
    }
  };

  // Verify previous even when active is healthy so publication cannot overwrite a good rollback
  // target with an unverified active manifest.
  const active = await verifyPointer("active", ACTIVE_REFERENCE_MANIFEST_KEY);
  const previous = await verifyPointer("previous", PREVIOUS_REFERENCE_MANIFEST_KEY);
  return { active, previous, attempts };
}

/** Only a fully verified existing release is eligible to become the previous pointer. */
function selectRollbackRelease(
  active: VerifiedReferenceRelease | null,
  previous: VerifiedReferenceRelease | null,
  candidateRevision: string,
): VerifiedReferenceRelease | null {
  if (active && active.manifest.revision !== candidateRevision) return active;
  return previous;
}

function shouldUpdatePreviousPointer(
  previous: VerifiedReferenceRelease | null,
  rollback: VerifiedReferenceRelease | null,
): boolean {
  return rollback !== null && previous?.manifest.revision !== rollback.manifest.revision;
}

async function verifyActiveRevision(
  ctx: GuardContext,
  revision: string,
): Promise<VerifiedReferenceRelease> {
  return withRetries(
    async () => {
      const active = await readManifest(ctx.kv, ACTIVE_REFERENCE_MANIFEST_KEY, revision);
      return verifyRelease(ctx.kv, active, "active");
    },
    ctx.archiveVerificationAttempts,
    ctx.archiveRetryDelayMs,
  );
}

async function ensureRelease(
  ctx: GuardContext,
  validateOnly: boolean,
): Promise<ReferenceGuardResult> {
  const known = await verifyKnownReleases(ctx);
  if (known.active) {
    return {
      action: "active",
      release: known.active,
      attempts: known.attempts,
      writes: ctx.writes,
      prunedKeys: [],
    };
  }
  if (!known.previous) {
    return {
      action: "unavailable",
      release: null,
      attempts: known.attempts,
      writes: ctx.writes,
      prunedKeys: [],
    };
  }
  if (validateOnly) {
    return {
      action: "would-restore",
      release: known.previous,
      attempts: known.attempts,
      writes: ctx.writes,
      prunedKeys: [],
    };
  }

  await put(ctx, ACTIVE_REFERENCE_MANIFEST_KEY, known.previous.bytes);
  // Confirm the restored pointer resolves to the complete verified fallback release.
  await verifyActiveRevision(ctx, known.previous.manifest.revision);
  return {
    action: "restored",
    release: known.previous,
    attempts: known.attempts,
    writes: ctx.writes,
    prunedKeys: [],
  };
}

async function publishRelease(
  ctx: GuardContext,
  candidateRequest: ReferenceCandidate,
  validateOnly: boolean,
): Promise<ReferenceGuardResult> {
  // This gate is deliberately before any KV write, including pointer repair or archive upload.
  const candidateManifest = await parseManifestBytes(
    candidateRequest.manifestBytes,
    "candidate manifest",
  );
  const candidate = await verifyReleaseBytes(
    candidateManifest,
    candidateRequest.datasets,
    "candidate",
  );
  const revision = candidate.manifest.revision;
  const known = await verifyKnownReleases(ctx);

  if (known.active?.manifest.revision === revision) {
    return {
      action: "active",
      release: known.active,
      attempts: known.attempts,
      writes: ctx.writes,
      prunedKeys: [],
    };
  }
  if (validateOnly) {
    return {
      action: "validated",
      release: candidate,
      attempts: known.attempts,
      writes: ctx.writes,
      prunedKeys: [],
    };
  }

  // Immutable archive first. The active pointer moves only after a full KV read-back verifies.
  await Promise.all(
    REFERENCE_DATASET_NAMES.map((name) =>
      put(ctx, `snapshots/${revision}/${name}.json`, candidate.datasets[name], {
        byteLength: candidate.datasets[name].byteLength,
      }),
    ),
  );
  await put(ctx, `snapshots/${revision}/manifest.json`, candidateManifest.bytes);
  await withRetries(
    () => verifyRelease(ctx.kv, candidateManifest, "candidate"),
    ctx.archiveVerificationAttempts,
    ctx.archiveRetryDelayMs,
  );

  // Never replace a valid previous pointer with an active manifest whose archive did not verify.
  const rollback = selectRollbackRelease(known.active, known.previous, revision);
  if (rollback && shouldUpdatePreviousPointer(known.previous, rollback)) {
    await put(ctx, PREVIOUS_REFERENCE_MANIFEST_KEY, rollback.bytes);
  }
  await put(ctx, ACTIVE_REFERENCE_MANIFEST_KEY, candidateManifest.bytes);
  await verifyActiveRevision(ctx, revision);

  // A transient read failure must not delete an archive that could still be needed for recovery.
  let prunedKeys: string[] = [];
  if (known.attempts.length === 0) {
    const retained = new Set<string>([revision]);
    if (rollback) retained.add(rollback.manifest.revision);
    prunedKeys = await pruneReferenceSnapshots(ctx.kv, retained);
  }
  return {
    action: "published",
    release: candidate,
    attempts: known.attempts,
    writes: ctx.writes,
    prunedKeys,
  };
}

async function rollbackRelease(
  ctx: GuardContext,
  revision: string,
  validateOnly: boolean,
): Promise<ReferenceGuardResult> {
  if (!/^[a-f0-9]{64}$/.test(revision)) {
    throw new Error("Rollback revision must be 64 lowercase hex characters");
  }

  // Validate the requested target before touching either control pointer. The archive may have
  // been written recently, so use the same negative-cache-tolerant read-back budget as publish.
  const target = await withRetries(
    async () => {
      const archived = await readManifest(ctx.kv, `snapshots/${revision}/manifest.json`, revision);
      return verifyRelease(ctx.kv, archived, "archive");
    },
    ctx.archiveVerificationAttempts,
    ctx.archiveRetryDelayMs,
  );
  const known = await verifyKnownReleases(ctx);

  if (validateOnly) {
    return {
      action: "validated",
      release: target,
      attempts: known.attempts,
      writes: ctx.writes,
      prunedKeys: [],
    };
  }
  if (known.active?.manifest.revision === revision) {
    return {
      action: "active",
      release: known.active,
      attempts: known.attempts,
      writes: ctx.writes,
      prunedKeys: [],
    };
  }

  const rollback = selectRollbackRelease(known.active, known.previous, revision);
  if (rollback && shouldUpdatePreviousPointer(known.previous, rollback)) {
    await put(ctx, PREVIOUS_REFERENCE_MANIFEST_KEY, rollback.bytes);
  }
  await put(ctx, ACTIVE_REFERENCE_MANIFEST_KEY, target.bytes);
  await verifyActiveRevision(ctx, revision);

  let prunedKeys: string[] = [];
  if (known.attempts.length === 0) {
    const retained = new Set<string>([revision]);
    if (rollback) retained.add(rollback.manifest.revision);
    prunedKeys = await pruneReferenceSnapshots(ctx.kv, retained);
  }
  return {
    action: "rolled-back",
    release: target,
    attempts: known.attempts,
    writes: ctx.writes,
    prunedKeys,
  };
}

/**
 * AIO KV data-snapshot guard. This is the only path used to validate a candidate, publish it,
 * verify active/previous releases, restore a healthy fallback, or roll back to a retained archive.
 *
 * Publish and rollback failures trigger the same ensure path before the original error is
 * re-thrown. A bad candidate therefore cannot replace the last known-good active release, and a
 * fallback cannot turn a failed publication into a successful one.
 */
export async function handleReferenceRelease(
  kv: CloudflareKvClient,
  request: ReferenceGuardRequest,
): Promise<ReferenceGuardResult> {
  const verificationAttempts = Math.max(1, request.verificationAttempts ?? 1);
  const retryDelayMs = Math.max(0, request.retryDelayMs ?? 0);
  const ctx: GuardContext = {
    kv,
    verificationAttempts,
    retryDelayMs,
    archiveVerificationAttempts: Math.max(
      1,
      request.archiveVerificationAttempts ?? verificationAttempts,
    ),
    archiveRetryDelayMs: Math.max(0, request.archiveRetryDelayMs ?? retryDelayMs),
    writes: [],
  };

  try {
    switch (request.action) {
      case "ensure":
        return await ensureRelease(ctx, request.validateOnly === true);
      case "publish":
        return await publishRelease(ctx, request.candidate, request.validateOnly === true);
      case "rollback":
        return await rollbackRelease(ctx, request.revision, request.validateOnly === true);
    }
  } catch (error) {
    if (request.action === "ensure" || request.validateOnly) throw error;

    let recovery: ReferenceGuardResult | null = null;
    try {
      recovery = await ensureRelease(ctx, false);
    } catch {
      // Preserve the original publication/rollback failure if recovery cannot complete.
    }
    const recoveryText = recovery?.release
      ? `${recovery.action} ${recovery.release.manifest.revision}`
      : "unavailable";
    throw new ReferenceReleaseGuardError(
      `${errorMessage(error)}; KV data-snapshot recovery ${recoveryText}`,
      recovery,
      { cause: error },
    );
  }
}
