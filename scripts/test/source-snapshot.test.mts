import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { after, before, test } from "node:test";
import {
  createSourceSnapshot,
  decodeSourceSnapshot,
  parseSourceSnapshotPointer,
  restoreSourceSnapshot,
  SOURCE_SNAPSHOT_LATEST_KEY,
  SOURCE_SNAPSHOT_PREVIOUS_KEY,
  sourceSnapshotKey,
  type SourceSnapshot,
} from "../lib/source-snapshot.mts";
import { publishSourceSnapshot, readStoredSourceSnapshot } from "../lib/source-snapshot-store.mts";
import { REFERENCE_DATASET_NAMES } from "../../packages/core/src/referenceSnapshot.js";
import { REFERENCE_SCHEMA_VERSIONS } from "../../apps/web/src/data/referenceSnapshotSchema.js";
import type { CloudflareKvClient } from "../lib/reference-kv.mts";

const ROOT = new URL("../../", import.meta.url).pathname;
const REQUIRED = [
  "data/stops.index.json",
  "data/routes.index.json",
  "data/rail-stations.index.json",
  "packages/core/src/data/reference-relationships.json",
  "packages/domain/src/data/public-holidays.json",
];

let fixture: string;
let snapshot: SourceSnapshot;
let bytes: Uint8Array;

before(async () => {
  fixture = await mkdtemp(join(tmpdir(), "hkbus-source-snapshot-"));
  for (const path of REQUIRED) {
    const destination = join(fixture, path);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(ROOT, path), destination);
  }
  await writeFile(join(fixture, "data", "extra.json"), '{"kept":true}\n');
  // These names sort differently under localeCompare and code-unit ordering; snapshot identity
  // must use one canonical order on both create and decode.
  await writeFile(join(fixture, "data", "Z-last.json"), '{"order":"upper"}\n');
  await writeFile(join(fixture, "data", "a-first.json"), '{"order":"lower"}\n');
  const created = await createSourceSnapshot(fixture, {
    createdAt: "2026-12-09T00:00:00.000Z",
  });
  snapshot = created.snapshot;
  bytes = created.bytes;
});

after(async () => {
  await rm(fixture, { recursive: true, force: true });
});

test("a source snapshot round-trips through validation and restores its exact files", async () => {
  const decoded = await decodeSourceSnapshot(bytes);
  assert.equal(decoded.sourceSnapshotId, snapshot.sourceSnapshotId);
  assert.equal(decoded.referenceRevision, snapshot.referenceRevision);

  const reorderedBytes = new Uint8Array(
    gzipSync(Buffer.from(JSON.stringify({ ...snapshot, files: [...snapshot.files].reverse() }))),
  );
  const reordered = await decodeSourceSnapshot(reorderedBytes);
  assert.equal(reordered.sourceSnapshotId, snapshot.sourceSnapshotId);
  assert.deepEqual(
    decoded.files.map((file) => file.path).sort(),
    [...REQUIRED, "data/extra.json", "data/Z-last.json", "data/a-first.json"].sort(),
  );

  const target = join(fixture, "restored");
  await mkdir(join(target, "data"), { recursive: true });
  await writeFile(join(target, "data", "stale-from-checkout.json"), "stale");
  await restoreSourceSnapshot(decoded, target, { clean: true });
  for (const path of [...REQUIRED, "data/extra.json", "data/Z-last.json", "data/a-first.json"]) {
    assert.deepEqual(await readFile(join(target, path)), await readFile(join(fixture, path)), path);
  }
  await assert.rejects(readFile(join(target, "data", "stale-from-checkout.json")), /ENOENT/);
});

test("a tampered source file cannot be decoded or restored", async () => {
  const tampered = {
    ...snapshot,
    files: snapshot.files.map((file, index) =>
      index === 0
        ? { ...file, contentBase64: Buffer.from('{"tampered":true}').toString("base64") }
        : file,
    ),
  };
  const tamperedBytes = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(tampered))));
  await assert.rejects(decodeSourceSnapshot(tamperedBytes), /hash\/length check/);
});

test("source creation refuses a missing required dataset", async () => {
  const incomplete = await mkdtemp(join(tmpdir(), "hkbus-source-incomplete-"));
  try {
    await mkdir(join(incomplete, "data"), { recursive: true });
    await copyFile(join(ROOT, "data/stops.index.json"), join(incomplete, "data/stops.index.json"));
    await assert.rejects(createSourceSnapshot(incomplete), /missing required dataset/);
  } finally {
    await rm(incomplete, { recursive: true, force: true });
  }
});

test("restore rejects paths outside the source roots", async () => {
  const malicious = {
    ...snapshot,
    files: [
      {
        path: "../outside.json",
        sha256: "a".repeat(64),
        byteLength: 1,
        contentBase64: "e30=",
      },
    ],
  } as SourceSnapshot;
  await assert.rejects(restoreSourceSnapshot(malicious, fixture), /Unsafe source path/);
});

test("source snapshot pointers validate shape and bound the KV value size", () => {
  const pointer = {
    schemaVersion: 1,
    sourceSnapshotId: "a".repeat(64),
    referenceRevision: "b".repeat(64),
    createdAt: "2026-12-09T00:00:00.000Z",
    sha256: "c".repeat(64),
    byteLength: 123,
  };
  assert.deepEqual(parseSourceSnapshotPointer(pointer), pointer);
  assert.throws(
    () => parseSourceSnapshotPointer({ ...pointer, byteLength: 0 }),
    /unsupported shape/,
  );
  assert.throws(
    () => parseSourceSnapshotPointer({ ...pointer, sourceSnapshotId: "../escape" }),
    /unsupported shape/,
  );
  assert.equal(sourceSnapshotKey("a".repeat(64)), `source-snapshots/${"a".repeat(64)}.json`);
});

class FakeKv {
  values = new Map<string, Uint8Array>();
  async get(key: string) {
    return this.values.get(key) ?? null;
  }
  async put(key: string, value: Uint8Array) {
    this.values.set(key, new Uint8Array(value));
  }
  async list(prefix: string) {
    return [...this.values.keys()].filter((key) => key.startsWith(prefix));
  }
  async delete(keys: string[]) {
    for (const key of keys) this.values.delete(key);
  }
}

test("source storage writes an immutable archive before moving the source-only pointers", async () => {
  const kv = new FakeKv();
  const client = kv as unknown as CloudflareKvClient;
  const pointer = await publishSourceSnapshot(client, bytes, snapshot);
  assert.equal(pointer.sourceSnapshotId, snapshot.sourceSnapshotId);
  assert.deepEqual(await kv.get(sourceSnapshotKey(snapshot.sourceSnapshotId)), bytes);
  assert.ok(kv.values.has(SOURCE_SNAPSHOT_LATEST_KEY));
  assert.equal(kv.values.has(SOURCE_SNAPSHOT_PREVIOUS_KEY), false);
  assert.equal(
    kv.values.has("manifest.json"),
    false,
    "source preparation must not touch the active release",
  );

  const restored = await readStoredSourceSnapshot(client);
  assert.equal(restored.snapshot.sourceSnapshotId, snapshot.sourceSnapshotId);

  const second = await createSourceSnapshot(fixture, {
    createdAt: "2026-12-10T00:00:00.000Z",
  });
  await publishSourceSnapshot(client, second.bytes, second.snapshot);
  assert.ok(kv.values.has(SOURCE_SNAPSHOT_PREVIOUS_KEY));
  assert.equal(kv.values.has(sourceSnapshotKey(snapshot.sourceSnapshotId)), true);

  const third = await createSourceSnapshot(fixture, {
    createdAt: "2026-12-11T00:00:00.000Z",
  });
  await publishSourceSnapshot(client, third.bytes, third.snapshot);
  assert.equal(
    kv.values.has(sourceSnapshotKey(snapshot.sourceSnapshotId)),
    false,
    "the oldest source archive is pruned after two newer generations",
  );
});

test("source storage refuses to overwrite an immutable archive with different bytes", async () => {
  const kv = new FakeKv();
  const client = kv as unknown as CloudflareKvClient;
  const key = sourceSnapshotKey(snapshot.sourceSnapshotId);
  kv.values.set(key, new Uint8Array([1, 2, 3]));
  await assert.rejects(
    publishSourceSnapshot(client, bytes, snapshot),
    /Refusing to overwrite immutable/,
  );
});

test("source identity also binds the optional manifest and GMB sidecar metadata", async () => {
  const datasetPaths = {
    stops: "data/stops.index.json",
    routes: "data/routes.index.json",
    rail: "data/rail-stations.index.json",
    relationships: "packages/core/src/data/reference-relationships.json",
    holidays: "packages/domain/src/data/public-holidays.json",
  } as const;
  const descriptors = Object.fromEntries(
    REFERENCE_DATASET_NAMES.map((name) => {
      const file = snapshot.files.find((entry) => entry.path === datasetPaths[name])!;
      return [
        name,
        {
          schemaVersion: REFERENCE_SCHEMA_VERSIONS[name],
          sha256: file.sha256,
          byteLength: file.byteLength,
        },
      ];
    }),
  );
  const manifestPath = join(fixture, "manifest.json");
  const manifest = {
    manifestSchema: 1,
    revision: snapshot.referenceRevision,
    publishedAt: "2026-12-09T00:00:00.000Z",
    clientContract: 1,
    sources: { test: "first" },
    datasets: descriptors,
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const first = await createSourceSnapshot(fixture, {
    createdAt: "2026-12-09T00:00:00.000Z",
    referenceManifestPath: manifestPath,
  });
  await writeFile(
    manifestPath,
    `${JSON.stringify({ ...manifest, publishedAt: "2026-12-09T00:00:01.000Z", sources: { test: "second" } }, null, 2)}\n`,
  );
  const second = await createSourceSnapshot(fixture, {
    createdAt: "2026-12-09T00:00:00.000Z",
    referenceManifestPath: manifestPath,
  });
  assert.notEqual(first.snapshot.sourceSnapshotId, second.snapshot.sourceSnapshotId);
  await assert.rejects(
    decodeSourceSnapshot(
      new Uint8Array(
        gzipSync(
          Buffer.from(
            JSON.stringify({
              ...first.snapshot,
              sourceSnapshotId: second.snapshot.sourceSnapshotId,
            }),
          ),
        ),
      ),
    ),
    /id does not match its file inventory and metadata/,
  );
});
