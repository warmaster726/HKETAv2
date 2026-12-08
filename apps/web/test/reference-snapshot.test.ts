import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  REFERENCE_DATASET_NAMES,
  parseAndVerifyReferenceDataset,
  referenceRevision,
  referenceSnapshotSchemaTesting,
  validReferenceDataset,
  validReferenceSnapshotDatasets,
  validateReferenceManifest,
  type RawReferenceSnapshot,
  type ReferenceDatasetName,
  type ReferenceManifest,
} from "../src/data/referenceSnapshotSchema.js";
import { REFERENCE_TAG } from "../tags.js";

const files: Record<ReferenceDatasetName, URL> = {
  stops: new URL("../../../data/stops.index.json", import.meta.url),
  routes: new URL("../../../data/routes.index.json", import.meta.url),
  rail: new URL("../../../data/rail-stations.index.json", import.meta.url),
  relationships: new URL(
    "../../../packages/core/src/data/reference-relationships.json",
    import.meta.url,
  ),
  holidays: new URL("../../../packages/domain/src/data/public-holidays.json", import.meta.url),
};
const bytes = Object.fromEntries(
  REFERENCE_DATASET_NAMES.map((name) => [name, readFileSync(files[name])]),
) as Record<ReferenceDatasetName, Buffer>;
const datasets = Object.fromEntries(
  REFERENCE_DATASET_NAMES.map((name) => [name, JSON.parse(bytes[name].toString("utf8"))]),
) as RawReferenceSnapshot["datasets"];
const descriptor = (name: ReferenceDatasetName) => ({
  schemaVersion: { stops: 6, routes: 2, rail: 1, relationships: 1, holidays: 1 }[name],
  sha256: createHash("sha256").update(bytes[name]).digest("hex"),
  byteLength: bytes[name].byteLength,
});

async function manifest(): Promise<ReferenceManifest> {
  const descriptors = Object.fromEntries(
    REFERENCE_DATASET_NAMES.map((name) => [name, descriptor(name)]),
  ) as ReferenceManifest["datasets"];
  const hashes = Object.fromEntries(
    REFERENCE_DATASET_NAMES.map((name) => [name, descriptors[name].sha256]),
  ) as Record<ReferenceDatasetName, string>;
  return {
    manifestSchema: 1,
    revision: await referenceRevision(hashes),
    publishedAt: "2026-12-04T00:00:00.000Z",
    clientContract: 1,
    sources: {},
    datasets: descriptors,
  };
}

describe("versioned reference snapshot contract", () => {
  it("accepts every current catalogue and enforces stop/route/relationship compatibility", () => {
    for (const name of REFERENCE_DATASET_NAMES) {
      expect(validReferenceDataset(name, datasets[name]), name).toBe(true);
    }
    expect(validReferenceSnapshotDatasets(datasets)).toBe(true);
  });

  it("rejects a route catalogue whose GMB fare projection is missing native route coverage", () => {
    const missingFareBook = structuredClone(datasets.routes) as Record<string, unknown>;
    missingFareBook.gmbFares = {};
    expect(validReferenceDataset("routes", missingFareBook)).toBe(false);

    const emptyProjection = structuredClone(datasets.routes) as unknown as {
      gmbFares: { byStop: Record<string, unknown> };
    };
    emptyProjection.gmbFares.byStop = {};
    expect(validReferenceDataset("routes", emptyProjection)).toBe(false);
  });

  it("derives the same default release tag used by Vite from the exact shipped bytes", async () => {
    const release = await manifest();
    expect(release.revision).toBe(REFERENCE_TAG);
    expect((await validateReferenceManifest(release)).revision).toBe(REFERENCE_TAG);
  });

  it("checks exact bytes, hash, UTF-8 JSON and the dataset schema before use", async () => {
    const release = await manifest();
    const parsed = await parseAndVerifyReferenceDataset(
      "holidays",
      release.datasets.holidays,
      new Uint8Array(bytes.holidays),
    );
    expect(parsed.value).toEqual(datasets.holidays);
    await expect(
      parseAndVerifyReferenceDataset(
        "holidays",
        { ...release.datasets.holidays, byteLength: release.datasets.holidays.byteLength + 1 },
        new Uint8Array(bytes.holidays),
      ),
    ).rejects.toThrow(/length/);
    await expect(
      parseAndVerifyReferenceDataset(
        "holidays",
        { ...release.datasets.holidays, sha256: "0".repeat(64) },
        new Uint8Array(bytes.holidays),
      ),
    ).rejects.toThrow(/hash/);
  });

  it("rejects a mismatched revision, unknown contract or a partial relationship pair", async () => {
    const release = await manifest();
    await expect(
      validateReferenceManifest({ ...release, revision: "0".repeat(64) }),
    ).rejects.toThrow(/revision/);
    await expect(validateReferenceManifest({ ...release, clientContract: 2 })).rejects.toThrow(
      /unsupported/,
    );

    const broken = structuredClone(datasets);
    broken.relationships.jointRoutes = broken.relationships.jointRoutes.slice(1);
    expect(validReferenceSnapshotDatasets(broken)).toBe(false);
  });

  it("bounds response bytes even if Content-Length is absent or inaccurate", async () => {
    const accepted = await referenceSnapshotSchemaTesting.readBoundedResponseBody(
      new Response(new Uint8Array([1, 2, 3])),
      3,
    );
    expect([...accepted]).toEqual([1, 2, 3]);
    await expect(
      referenceSnapshotSchemaTesting.readBoundedResponseBody(
        new Response(new Uint8Array([1, 2, 3, 4])),
        3,
      ),
    ).rejects.toThrow(/size limit/);
  });
});
