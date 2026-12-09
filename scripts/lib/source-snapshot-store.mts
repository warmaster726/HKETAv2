import { createHash } from "node:crypto";
import type { CloudflareKvClient } from "./reference-kv.mts";
import {
  decodeSourceSnapshot,
  parseSourceSnapshotPointer,
  SOURCE_SNAPSHOT_LATEST_KEY,
  SOURCE_SNAPSHOT_PREVIOUS_KEY,
  sourceSnapshotKey,
  type SourceSnapshot,
  type SourceSnapshotPointer,
} from "./source-snapshot.mts";

const sha256 = (value: Uint8Array): string => createHash("sha256").update(value).digest("hex");

async function readPointer(
  kv: CloudflareKvClient,
  key: string,
): Promise<{ bytes: Uint8Array; pointer: SourceSnapshotPointer } | null> {
  const bytes = await kv.get(key);
  if (!bytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`Stored ${key} is not valid UTF-8 JSON`);
  }
  return { bytes, pointer: parseSourceSnapshotPointer(value) };
}

export interface StoredSourceSnapshot {
  snapshot: SourceSnapshot;
  bytes: Uint8Array;
  pointer: SourceSnapshotPointer | null;
}

/** Read and fully verify a source snapshot; an explicitly selected id needs no pointer. */
export async function readStoredSourceSnapshot(
  kv: CloudflareKvClient,
  id?: string,
): Promise<StoredSourceSnapshot> {
  let pointer: SourceSnapshotPointer | null = null;
  let key: string;
  if (id) {
    key = sourceSnapshotKey(id);
  } else {
    const latest = await readPointer(kv, SOURCE_SNAPSHOT_LATEST_KEY);
    if (!latest) {
      throw new Error(
        "No complete source snapshot exists yet; run the publisher once with source preparation enabled",
      );
    }
    pointer = latest.pointer;
    key = sourceSnapshotKey(pointer.sourceSnapshotId);
  }

  const bytes = await kv.get(key);
  if (!bytes) throw new Error(`No source snapshot exists at ${key}`);
  if (pointer) {
    if (bytes.byteLength !== pointer.byteLength || sha256(bytes) !== pointer.sha256) {
      throw new Error("Source snapshot bytes do not match the latest-pointer descriptor");
    }
  }
  const snapshot = await decodeSourceSnapshot(bytes);
  if (id && snapshot.sourceSnapshotId !== id) {
    throw new Error("Source snapshot id does not match the requested id");
  }
  if (
    pointer &&
    (pointer.sourceSnapshotId !== snapshot.sourceSnapshotId ||
      pointer.referenceRevision !== snapshot.referenceRevision ||
      pointer.createdAt !== snapshot.createdAt)
  ) {
    throw new Error("Source snapshot pointer metadata does not match the archive");
  }
  return { snapshot, bytes, pointer };
}

/**
 * Publish an immutable source snapshot, then move the source-latest pointer. The app's active
 * manifest is deliberately untouched: source preparation and reference publication are separate.
 */
export async function publishSourceSnapshot(
  kv: CloudflareKvClient,
  bytes: Uint8Array,
  snapshot: SourceSnapshot,
): Promise<SourceSnapshotPointer> {
  const verified = await decodeSourceSnapshot(bytes);
  if (verified.sourceSnapshotId !== snapshot.sourceSnapshotId) {
    throw new Error("Source snapshot id changed during publication");
  }
  const pointer: SourceSnapshotPointer = {
    schemaVersion: 1,
    sourceSnapshotId: snapshot.sourceSnapshotId,
    referenceRevision: snapshot.referenceRevision,
    createdAt: snapshot.createdAt,
    sha256: sha256(bytes),
    byteLength: bytes.byteLength,
  };
  const pointerBytes = new TextEncoder().encode(`${JSON.stringify(pointer, null, 2)}\n`);

  const key = sourceSnapshotKey(snapshot.sourceSnapshotId);
  const existing = await kv.get(key);
  if (existing) {
    if (existing.byteLength !== bytes.byteLength || sha256(existing) !== pointer.sha256) {
      throw new Error(
        `Refusing to overwrite immutable source snapshot ${key} with different bytes`,
      );
    }
  } else {
    await kv.put(key, bytes, {
      schemaVersion: 1,
      sourceSnapshotId: snapshot.sourceSnapshotId,
      referenceRevision: snapshot.referenceRevision,
      sha256: pointer.sha256,
    });
  }

  const current = await readPointer(kv, SOURCE_SNAPSHOT_LATEST_KEY);
  if (current && current.pointer.sourceSnapshotId !== pointer.sourceSnapshotId) {
    await kv.put(SOURCE_SNAPSHOT_PREVIOUS_KEY, current.bytes);
  }
  await kv.put(SOURCE_SNAPSHOT_LATEST_KEY, pointerBytes);

  const previous = await readPointer(kv, SOURCE_SNAPSHOT_PREVIOUS_KEY);
  const retain = new Set<string>([pointer.sourceSnapshotId]);
  if (previous) retain.add(previous.pointer.sourceSnapshotId);
  await pruneSourceSnapshots(kv, retain);
  return pointer;
}

/** Delete only old source archives; active reference snapshots use a different prefix. */
export async function pruneSourceSnapshots(
  kv: CloudflareKvClient,
  retainedIds: ReadonlySet<string>,
): Promise<string[]> {
  const keys = await kv.list("source-snapshots/");
  const obsolete = keys.filter((key) => {
    const match = /^source-snapshots\/([a-f0-9]{64})\.json$/.exec(key);
    return match !== null && !retainedIds.has(match[1]!);
  });
  if (obsolete.length > 0) await kv.delete(obsolete);
  return obsolete;
}
