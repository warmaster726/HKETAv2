import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, test } from "node:test";
import {
  REFERENCE_DATASET_NAMES,
  type ReferenceDatasetName,
} from "../../packages/core/src/referenceSnapshot.js";
import {
  REFERENCE_SCHEMA_VERSIONS,
  referenceRevision,
  referenceSha256,
  type ReferenceManifest,
} from "../../apps/web/src/data/referenceSnapshotSchema.js";
import {
  ACTIVE_REFERENCE_MANIFEST_KEY,
  PREVIOUS_REFERENCE_MANIFEST_KEY,
  ReferenceReleaseGuardError,
  handleReferenceRelease,
  type ReferenceCandidate,
} from "../lib/reference-release-guard.mts";
import type { CloudflareKvClient } from "../lib/reference-kv.mts";

const ROOT = new URL("../../", import.meta.url).pathname;
const DATASET_PATHS: Record<ReferenceDatasetName, string> = {
  stops: "data/stops.index.json",
  routes: "data/routes.index.json",
  rail: "data/rail-stations.index.json",
  relationships: "packages/core/src/data/reference-relationships.json",
  holidays: "packages/domain/src/data/public-holidays.json",
};

interface FixtureRelease {
  revision: string;
  manifest: ReferenceManifest;
  manifestBytes: Uint8Array;
  datasets: Record<ReferenceDatasetName, Uint8Array>;
}

class FakeKv {
  values = new Map<string, Uint8Array>();
  writes: string[] = [];
  metadata = new Map<string, Record<string, unknown>>();

  async get(key: string) {
    return this.values.get(key) ?? null;
  }

  async put(key: string, value: Uint8Array, metadata?: Record<string, unknown>) {
    this.writes.push(key);
    this.values.set(key, new Uint8Array(value));
    if (metadata) this.metadata.set(key, metadata);
  }

  async list(prefix: string) {
    return [...this.values.keys()].filter((key) => key.startsWith(prefix));
  }

  async delete(keys: string[]) {
    for (const key of keys) this.values.delete(key);
  }
}

/** Simulate archive corruption after the active pointer has moved. */
class CorruptCandidateAfterSwitch extends FakeKv {
  constructor(private readonly candidateRevision: string) {
    super();
  }

  override async put(key: string, value: Uint8Array, metadata?: Record<string, unknown>) {
    await super.put(key, value, metadata);
    if (key === ACTIVE_REFERENCE_MANIFEST_KEY) {
      this.values.set(`snapshots/${this.candidateRevision}/stops.json`, new Uint8Array([1, 2, 3]));
    }
  }
}

/** Simulate a just-written archive value whose KV 404 remains cached for the first reads. */
class DelayedStopsReadKv extends FakeKv {
  private hiddenStopsReads: number;

  constructor(
    private readonly candidateRevision: string,
    hiddenStopsReads: number,
  ) {
    super();
    this.hiddenStopsReads = hiddenStopsReads;
  }

  override async get(key: string) {
    const value = await super.get(key);
    if (key === `snapshots/${this.candidateRevision}/stops.json` && this.hiddenStopsReads > 0) {
      this.hiddenStopsReads -= 1;
      return null;
    }
    return value;
  }
}

let current: FixtureRelease;
let previous: FixtureRelease;
let next: FixtureRelease;
let baseDatasets: Record<ReferenceDatasetName, Uint8Array>;

async function makeRelease(
  publishedAt: string,
  changedDataset?: ReferenceDatasetName,
): Promise<FixtureRelease> {
  const datasets = {} as Record<ReferenceDatasetName, Uint8Array>;
  const descriptors = {} as ReferenceManifest["datasets"];
  const hashes = {} as Record<ReferenceDatasetName, string>;
  for (const name of REFERENCE_DATASET_NAMES) {
    // JSON whitespace is a harmless byte-level change that produces a distinct valid release.
    const bytes =
      name === changedDataset ? new Uint8Array([...baseDatasets[name], 0x0a]) : baseDatasets[name];
    datasets[name] = bytes;
    hashes[name] = await referenceSha256(bytes);
    descriptors[name] = {
      schemaVersion: REFERENCE_SCHEMA_VERSIONS[name],
      sha256: hashes[name],
      byteLength: bytes.byteLength,
    };
  }
  const manifest: ReferenceManifest = {
    manifestSchema: 1,
    revision: await referenceRevision(hashes),
    publishedAt,
    clientContract: 1,
    sources: { fixture: true },
    datasets: descriptors,
  };
  return {
    revision: manifest.revision,
    manifest,
    manifestBytes: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
    datasets,
  };
}

function seedRelease(
  kv: FakeKv,
  release: FixtureRelease,
  options: { active?: boolean; previous?: boolean; archive?: boolean } = {},
): void {
  if (options.archive !== false) {
    for (const name of REFERENCE_DATASET_NAMES) {
      kv.values.set(`snapshots/${release.revision}/${name}.json`, release.datasets[name]);
    }
    kv.values.set(`snapshots/${release.revision}/manifest.json`, release.manifestBytes);
  }
  if (options.active) kv.values.set(ACTIVE_REFERENCE_MANIFEST_KEY, release.manifestBytes);
  if (options.previous) {
    kv.values.set(PREVIOUS_REFERENCE_MANIFEST_KEY, release.manifestBytes);
  }
}

function seedStandardReleases(kv: FakeKv): void {
  seedRelease(kv, current, { active: true });
  seedRelease(kv, previous, { previous: true });
}

function client(kv: FakeKv): CloudflareKvClient {
  return kv as unknown as CloudflareKvClient;
}

function candidate(release: FixtureRelease): ReferenceCandidate {
  return { manifestBytes: release.manifestBytes, datasets: release.datasets };
}

async function expectGuardFailure(
  operation: Promise<unknown>,
): Promise<ReferenceReleaseGuardError> {
  try {
    await operation;
    assert.fail("Expected the AIO reference guard to reject the operation");
  } catch (error) {
    assert.ok(error instanceof ReferenceReleaseGuardError, String(error));
    return error;
  }
}

before(async () => {
  const entries = await Promise.all(
    REFERENCE_DATASET_NAMES.map(
      async (name) =>
        [name, new Uint8Array(await readFile(`${ROOT}${DATASET_PATHS[name]}`))] as const,
    ),
  );
  baseDatasets = Object.fromEntries(entries) as Record<ReferenceDatasetName, Uint8Array>;
  current = await makeRelease("2026-12-09T00:00:00.000Z");
  previous = await makeRelease("2026-12-08T00:00:00.000Z", "holidays");
  next = await makeRelease("2026-12-10T00:00:00.000Z", "routes");
});

test("ensure independently verifies active and previous and keeps a healthy active release", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);

  const result = await handleReferenceRelease(client(kv), {
    action: "ensure",
    verificationAttempts: 1,
  });
  assert.equal(result.action, "active");
  assert.equal(result.release?.manifest.revision, current.revision);
  assert.deepEqual(result.attempts, []);
  assert.deepEqual(result.writes, []);
  assert.deepEqual(kv.writes, []);
});

test("ensure restores a verified previous data snapshot when the active pointer is malformed", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(ACTIVE_REFERENCE_MANIFEST_KEY, new TextEncoder().encode("not json\n"));

  const result = await handleReferenceRelease(client(kv), {
    action: "ensure",
    verificationAttempts: 1,
  });
  assert.equal(result.action, "restored");
  assert.equal(result.release?.origin, "previous");
  assert.equal(result.release?.manifest.revision, previous.revision);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), previous.manifestBytes);
  assert.deepEqual(kv.values.get(PREVIOUS_REFERENCE_MANIFEST_KEY), previous.manifestBytes);
  assert.deepEqual(kv.writes, [ACTIVE_REFERENCE_MANIFEST_KEY]);
});

test("ensure restores previous when an active archived dataset is corrupt", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(`snapshots/${current.revision}/stops.json`, new Uint8Array([1, 2, 3]));

  const result = await handleReferenceRelease(client(kv), {
    action: "ensure",
    verificationAttempts: 1,
  });
  assert.equal(result.action, "restored");
  assert.equal(result.release?.manifest.revision, previous.revision);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), previous.manifestBytes);
});

test("an archived manifest that differs from its control pointer triggers fallback", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  // Semantically valid, but not the exact bytes named by the active control pointer.
  kv.values.set(
    `snapshots/${current.revision}/manifest.json`,
    new TextEncoder().encode(JSON.stringify(current.manifest)),
  );

  const result = await handleReferenceRelease(client(kv), {
    action: "ensure",
    verificationAttempts: 1,
  });
  assert.equal(result.action, "restored");
  assert.equal(result.release?.manifest.revision, previous.revision);
});

test("a healthy active release is kept even when previous is corrupt", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(`snapshots/${previous.revision}/routes.json`, new Uint8Array([1, 2, 3]));

  const result = await handleReferenceRelease(client(kv), {
    action: "ensure",
    verificationAttempts: 1,
  });
  assert.equal(result.action, "active");
  assert.equal(result.release?.manifest.revision, current.revision);
  assert.ok(result.attempts.some((attempt) => attempt.origin === "previous"));
  assert.deepEqual(kv.writes, []);
});

test("validation-only reports a recoverable fallback without writing KV", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(`snapshots/${current.revision}/rail.json`, new Uint8Array([1, 2, 3]));

  const result = await handleReferenceRelease(client(kv), {
    action: "ensure",
    validateOnly: true,
    verificationAttempts: 1,
  });
  assert.equal(result.action, "would-restore");
  assert.equal(result.release?.manifest.revision, previous.revision);
  assert.deepEqual(kv.writes, []);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), current.manifestBytes);
});

test("no pointer is changed when neither active nor previous is usable", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(`snapshots/${current.revision}/stops.json`, new Uint8Array([1, 2, 3]));
  kv.values.set(`snapshots/${previous.revision}/stops.json`, new Uint8Array([1, 2, 3]));

  const result = await handleReferenceRelease(client(kv), {
    action: "ensure",
    verificationAttempts: 1,
  });
  assert.equal(result.action, "unavailable");
  assert.equal(result.release, null);
  assert.deepEqual(kv.writes, []);
});

test("publish rejects a tampered candidate before any KV write", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  const tampered = {
    ...candidate(next),
    datasets: { ...next.datasets, holidays: new Uint8Array([1, 2, 3]) },
  };

  const error = await expectGuardFailure(
    handleReferenceRelease(client(kv), {
      action: "publish",
      candidate: tampered,
      verificationAttempts: 1,
    }),
  );
  assert.equal(error.recovery?.action, "active");
  assert.deepEqual(error.recovery?.writes, []);
  assert.deepEqual(kv.writes, []);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), current.manifestBytes);
});

test("an invalid candidate does not prevent verified fallback repair", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(`snapshots/${current.revision}/stops.json`, new Uint8Array([1, 2, 3]));
  const tampered = {
    ...candidate(next),
    datasets: { ...next.datasets, holidays: new Uint8Array([1, 2, 3]) },
  };

  const error = await expectGuardFailure(
    handleReferenceRelease(client(kv), {
      action: "publish",
      candidate: tampered,
      verificationAttempts: 1,
    }),
  );
  assert.equal(error.recovery?.action, "restored");
  assert.equal(error.recovery?.release?.manifest.revision, previous.revision);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), previous.manifestBytes);
  assert.deepEqual(error.recovery?.writes, [ACTIVE_REFERENCE_MANIFEST_KEY]);
});

test("publish validates, archives, switches previous then active, and retains both releases", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);

  const result = await handleReferenceRelease(client(kv), {
    action: "publish",
    candidate: candidate(next),
    verificationAttempts: 1,
  });
  assert.equal(result.action, "published");
  assert.equal(result.release?.manifest.revision, next.revision);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), next.manifestBytes);
  assert.deepEqual(kv.values.get(PREVIOUS_REFERENCE_MANIFEST_KEY), current.manifestBytes);
  assert.ok(result.writes.includes(`snapshots/${next.revision}/manifest.json`));
  for (const name of REFERENCE_DATASET_NAMES) {
    const key = `snapshots/${next.revision}/${name}.json`;
    assert.ok(result.writes.includes(key));
    assert.deepEqual(kv.metadata.get(key), { byteLength: next.datasets[name].byteLength });
  }
  assert.ok(
    result.writes.indexOf(PREVIOUS_REFERENCE_MANIFEST_KEY) <
      result.writes.indexOf(ACTIVE_REFERENCE_MANIFEST_KEY),
  );
  assert.ok(kv.values.has(`snapshots/${next.revision}/manifest.json`));
  assert.ok(kv.values.has(`snapshots/${current.revision}/manifest.json`));
  // The superseded previous archive is pruned only after both control pointers verify.
  assert.equal(kv.values.has(`snapshots/${previous.revision}/manifest.json`), false);
});

test("publish read-back tolerates a temporarily invisible just-written stops archive", async () => {
  const kv = new DelayedStopsReadKv(next.revision, 2);
  seedStandardReleases(kv);

  const result = await handleReferenceRelease(client(kv), {
    action: "publish",
    candidate: candidate(next),
    verificationAttempts: 1,
    archiveVerificationAttempts: 3,
    archiveRetryDelayMs: 0,
  });

  assert.equal(result.action, "published");
  assert.equal(result.release?.manifest.revision, next.revision);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), next.manifestBytes);
  assert.deepEqual(kv.values.get(PREVIOUS_REFERENCE_MANIFEST_KEY), current.manifestBytes);
});

test("an exhausted archive read-back leaves the verified active release in place", async () => {
  const kv = new DelayedStopsReadKv(next.revision, 2);
  seedStandardReleases(kv);

  const error = await expectGuardFailure(
    handleReferenceRelease(client(kv), {
      action: "publish",
      candidate: candidate(next),
      verificationAttempts: 1,
      archiveVerificationAttempts: 2,
      archiveRetryDelayMs: 0,
    }),
  );

  assert.match(
    error.message,
    new RegExp(`Archived stops dataset is missing for revision ${next.revision}`),
  );
  assert.equal(error.recovery?.action, "active");
  assert.equal(error.recovery?.release?.manifest.revision, current.revision);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), current.manifestBytes);
  assert.deepEqual(kv.values.get(PREVIOUS_REFERENCE_MANIFEST_KEY), previous.manifestBytes);
  assert.ok(error.recovery?.writes.length);
  assert.ok(
    error.recovery.writes.every((key) => key.startsWith(`snapshots/${next.revision}/`)),
    "a failed read-back must not move either control pointer",
  );
});

test("publishing the already active healthy release performs no writes", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);

  const result = await handleReferenceRelease(client(kv), {
    action: "publish",
    candidate: candidate(current),
    verificationAttempts: 1,
  });
  assert.equal(result.action, "active");
  assert.deepEqual(result.writes, []);
  assert.deepEqual(kv.writes, []);
});

test("publish failure after the pointer switch restores the verified previous release", async () => {
  const kv = new CorruptCandidateAfterSwitch(next.revision);
  seedStandardReleases(kv);

  const error = await expectGuardFailure(
    handleReferenceRelease(client(kv), {
      action: "publish",
      candidate: candidate(next),
      verificationAttempts: 1,
    }),
  );
  assert.equal(error.recovery?.action, "restored");
  assert.equal(error.recovery?.release?.manifest.revision, current.revision);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), current.manifestBytes);
  assert.deepEqual(kv.values.get(PREVIOUS_REFERENCE_MANIFEST_KEY), current.manifestBytes);
});

test("publish does not prune archives when an existing release could not be verified", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(`snapshots/${previous.revision}/rail.json`, new Uint8Array([1, 2, 3]));

  const result = await handleReferenceRelease(client(kv), {
    action: "publish",
    candidate: candidate(next),
    verificationAttempts: 1,
  });
  assert.equal(result.action, "published");
  assert.ok(result.attempts.some((attempt) => attempt.origin === "previous"));
  assert.deepEqual(result.prunedKeys, []);
  assert.ok(kv.values.has(`snapshots/${previous.revision}/manifest.json`));
});

test("rollback rejects a corrupt target before changing either control pointer", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);
  kv.values.set(`snapshots/${previous.revision}/relationships.json`, new Uint8Array([1, 2, 3]));

  const error = await expectGuardFailure(
    handleReferenceRelease(client(kv), {
      action: "rollback",
      revision: previous.revision,
      verificationAttempts: 1,
    }),
  );
  assert.equal(error.recovery?.action, "active");
  assert.deepEqual(kv.writes, []);
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), current.manifestBytes);
  assert.deepEqual(kv.values.get(PREVIOUS_REFERENCE_MANIFEST_KEY), previous.manifestBytes);
});

test("rollback restores a retained release and keeps the current release as previous", async () => {
  const kv = new FakeKv();
  seedStandardReleases(kv);

  const result = await handleReferenceRelease(client(kv), {
    action: "rollback",
    revision: previous.revision,
    verificationAttempts: 1,
  });
  assert.equal(result.action, "rolled-back");
  assert.deepEqual(kv.values.get(ACTIVE_REFERENCE_MANIFEST_KEY), previous.manifestBytes);
  assert.deepEqual(kv.values.get(PREVIOUS_REFERENCE_MANIFEST_KEY), current.manifestBytes);
  assert.deepEqual(result.writes, [PREVIOUS_REFERENCE_MANIFEST_KEY, ACTIVE_REFERENCE_MANIFEST_KEY]);
});

test("validate-only publish and rollback perform no KV writes", async () => {
  const publishKv = new FakeKv();
  seedStandardReleases(publishKv);
  const publishResult = await handleReferenceRelease(client(publishKv), {
    action: "publish",
    candidate: candidate(next),
    validateOnly: true,
    verificationAttempts: 1,
  });
  assert.equal(publishResult.action, "validated");
  assert.deepEqual(publishKv.writes, []);

  const rollbackKv = new FakeKv();
  seedStandardReleases(rollbackKv);
  const rollbackResult = await handleReferenceRelease(client(rollbackKv), {
    action: "rollback",
    revision: previous.revision,
    validateOnly: true,
    verificationAttempts: 1,
  });
  assert.equal(rollbackResult.action, "validated");
  assert.deepEqual(rollbackKv.writes, []);
});
