import { readFileSync } from "node:fs";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { REFERENCE_DATASET_NAMES } from "@hkbus/core";
import {
  REFERENCE_SCHEMA_VERSIONS,
  referenceRevision,
  referenceSha256,
  type ReferenceDatasetName,
  type ReferenceManifest,
} from "../src/data/referenceSnapshotSchema.js";
import { REFERENCE_TAG } from "../tags.js";

const fakeStorage = vi.hoisted(() => {
  const values = new Map<string, { key: string; value: unknown; savedAt: number }>();
  const kv = {
    get: vi.fn(async (key: string) => values.get(key)),
    put: vi.fn(async (row: { key: string; value: unknown; savedAt: number }) => {
      values.set(row.key, row);
    }),
    delete: vi.fn(async (key: string) => values.delete(key)),
  };
  const db = {
    kv,
    transaction: vi.fn(async (_mode: string, _table: unknown, run: () => Promise<unknown>) =>
      run(),
    ),
  };
  return { values, db };
});

vi.mock("../src/api.js", () => ({ db: fakeStorage.db }));

const sourceFiles: Record<ReferenceDatasetName, string> = {
  stops: "../../../data/stops.index.json",
  routes: "../../../data/routes.index.json",
  rail: "../../../data/rail-stations.index.json",
  relationships: "../../../packages/core/src/data/reference-relationships.json",
  holidays: "../../../packages/domain/src/data/public-holidays.json",
};

interface SnapshotFixture {
  manifest: ReferenceManifest;
  bytes: Record<ReferenceDatasetName, Uint8Array>;
}

async function makeFixture(modifyHoliday = true): Promise<SnapshotFixture> {
  const datasets = Object.fromEntries(
    REFERENCE_DATASET_NAMES.map((name) => {
      const source = readFileSync(new URL(sourceFiles[name], import.meta.url));
      const original = JSON.parse(source.toString("utf8"));
      if (modifyHoliday && name === "holidays") {
        original.holidays.push("2028-01-01");
        return [name, new TextEncoder().encode(JSON.stringify(original))];
      }
      return [name, new Uint8Array(source)];
    }),
  ) as Record<ReferenceDatasetName, Uint8Array>;
  const descriptors = {} as ReferenceManifest["datasets"];
  const hashes = {} as Record<ReferenceDatasetName, string>;
  for (const name of REFERENCE_DATASET_NAMES) {
    const bytes = datasets[name];
    hashes[name] = await referenceSha256(bytes);
    descriptors[name] = {
      schemaVersion: REFERENCE_SCHEMA_VERSIONS[name],
      sha256: hashes[name],
      byteLength: bytes.byteLength,
    };
  }
  return {
    bytes: datasets,
    manifest: {
      manifestSchema: 1,
      revision: await referenceRevision(hashes),
      publishedAt: "2026-12-04T00:00:00.000Z",
      clientContract: 1,
      sources: {},
      datasets: descriptors,
    },
  };
}

function mockFetch(fixture: SnapshotFixture, brokenName?: ReferenceDatasetName) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
      "https://hketa.example",
    );
    if (url.pathname === "/api/reference/manifest") {
      return new Response(JSON.stringify(fixture.manifest), {
        headers: {
          "content-type": "application/json",
          "content-length": String(JSON.stringify(fixture.manifest).length),
        },
      });
    }
    const staticNames: Record<string, ReferenceDatasetName> = {
      "/data/stops.index.json": "stops",
      "/data/routes.index.json": "routes",
      "/data/rail-stations.index.json": "rail",
      "/data/reference-relationships.json": "relationships",
      "/data/public-holidays.json": "holidays",
    };
    const name =
      staticNames[url.pathname] ?? (url.pathname.split("/").at(-1) as ReferenceDatasetName);
    const bytes = staticNames[url.pathname]
      ? new Uint8Array(readFileSync(new URL(sourceFiles[name], import.meta.url)))
      : fixture.bytes[name];
    let body = bytes;
    if (name === brokenName) {
      body = new Uint8Array(bytes.byteLength + 1);
      body.set(bytes);
    }
    return new Response(body, {
      headers: { "content-type": "application/json", "content-length": String(body.byteLength) },
    });
  });
}

beforeEach(() => {
  fakeStorage.values.clear();
  fakeStorage.db.kv.get.mockClear();
  fakeStorage.db.kv.put.mockClear();
  fakeStorage.db.kv.delete.mockClear();
  fakeStorage.db.transaction.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("reference snapshot last-known-good cache", () => {
  it("commits a whole validated release and returns it when the manifest is unreachable", async () => {
    const fixture = await makeFixture();
    const fetch = mockFetch(fixture);
    vi.stubGlobal("fetch", fetch);
    const { loadLatestReferenceSnapshot } = await import("../src/data/referenceSnapshots.js");

    const downloaded = await loadLatestReferenceSnapshot();
    expect(downloaded?.revision).toBe(fixture.manifest.revision);
    expect(downloaded?.datasets.holidays.holidays).toContain("2028-01-01");
    const requestedPaths = fetch.mock.calls.map(
      ([input]) =>
        new URL(
          typeof input === "string" || input instanceof URL ? input : input.url,
          "https://hketa.example",
        ).pathname,
    );
    expect(requestedPaths.filter((path) => path.startsWith("/api/reference/"))).toEqual([
      "/api/reference/manifest",
      `/api/reference/${fixture.manifest.revision}/holidays`,
    ]);
    expect(requestedPaths.filter((path) => path.startsWith("/data/")).sort()).toEqual([
      "/data/rail-stations.index.json",
      "/data/reference-relationships.json",
      "/data/routes.index.json",
      "/data/stops.index.json",
    ]);
    expect(fakeStorage.db.kv.put).toHaveBeenCalledTimes(REFERENCE_DATASET_NAMES.length + 1);
    expect(fakeStorage.values.size).toBe(REFERENCE_DATASET_NAMES.length + 1);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    const offline = await loadLatestReferenceSnapshot();
    expect(offline?.revision).toBe(fixture.manifest.revision);
    expect(offline?.datasets.holidays.holidays).toContain("2028-01-01");
  });

  it("avoids re-downloading the bundled release initially but fetches it when an open tab rolls back to it", async () => {
    const fixture = await makeFixture(false);
    expect(fixture.manifest.revision).toBe(REFERENCE_TAG);
    const fetch = mockFetch(fixture);
    vi.stubGlobal("fetch", fetch);
    const { loadLatestReferenceSnapshot } = await import("../src/data/referenceSnapshots.js");

    expect(await loadLatestReferenceSnapshot()).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1); // manifest only; bundled data already matches.

    const restored = await loadLatestReferenceSnapshot(undefined, "c".repeat(64));
    expect(restored?.revision).toBe(REFERENCE_TAG);
    expect(fetch).toHaveBeenCalledTimes(REFERENCE_DATASET_NAMES.length + 2);
    expect(fakeStorage.db.kv.put).toHaveBeenCalledTimes(REFERENCE_DATASET_NAMES.length + 1);
  });

  it("never saves a partial or hash-mismatched release", async () => {
    const fixture = await makeFixture();
    vi.stubGlobal("fetch", mockFetch(fixture, "routes"));
    const { loadLatestReferenceSnapshot } = await import("../src/data/referenceSnapshots.js");

    expect(await loadLatestReferenceSnapshot()).toBeNull();
    expect(fakeStorage.db.kv.put).not.toHaveBeenCalled();
    expect(fakeStorage.values.size).toBe(0);
  });
});
