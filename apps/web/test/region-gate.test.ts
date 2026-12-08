import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { countryName, REFERENCE_DATASET_NAMES } from "@hkbus/core";
import {
  MAX_REFERENCE_DATASET_BYTES,
  referenceRevision,
  REFERENCE_SCHEMA_VERSIONS,
} from "../src/data/referenceSnapshotSchema.js";
import worker from "../../../workers/api/src/index.js";

function request(
  path: string,
  country?: string,
  host = "hketa.example",
  headers?: HeadersInit,
  method = "GET",
): Request {
  const value = new Request(`https://${host}${path}`, { method, headers });
  if (country !== undefined) Object.defineProperty(value, "cf", { value: { country } });
  return value;
}

function env() {
  return {
    ASSETS: {
      fetch: vi.fn(async (next: Request) => {
        const path = new URL(next.url).pathname;
        if (path === "/version.json")
          return new Response(JSON.stringify({ version: "/assets/index-8rt2f7Rv.js" }), {
            headers: { "content-type": "application/json" },
          });
        return new Response(`asset:${path}`);
      }),
    },
  };
}

function kvNamespace(
  values: Record<string, string>,
  metadataOverrides: Record<string, unknown> = {},
) {
  const bytesFor = (key: string) => {
    const value = values[key];
    return value === undefined ? null : new TextEncoder().encode(value);
  };
  return {
    get: vi.fn(async (key: string, options: { type?: string } = {}) => {
      const bytes = bytesFor(key);
      if (!bytes) return null;
      if (options.type === "arrayBuffer")
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      if (options.type === "stream") return new Response(bytes).body;
      return values[key]!;
    }),
    getWithMetadata: vi.fn(async (key: string) => {
      const bytes = bytesFor(key);
      if (!bytes) return { value: null, metadata: null };
      return {
        value: new Response(bytes).body,
        metadata: { byteLength: metadataOverrides[key] ?? bytes.byteLength },
      };
    }),
  };
}

async function referenceManifest() {
  const datasets = Object.fromEntries(
    REFERENCE_DATASET_NAMES.map((name, index) => [
      name,
      {
        schemaVersion: REFERENCE_SCHEMA_VERSIONS[name],
        sha256: (index + 1).toString(16).repeat(64),
        byteLength: 10,
      },
    ]),
  ) as Record<string, { schemaVersion: number; sha256: string; byteLength: number }>;
  const hashes = Object.fromEntries(
    REFERENCE_DATASET_NAMES.map((name) => [name, datasets[name]!.sha256]),
  ) as Record<(typeof REFERENCE_DATASET_NAMES)[number], string>;
  return {
    manifestSchema: 1,
    revision: await referenceRevision(hashes),
    publishedAt: "2026-12-04T00:00:00.000Z",
    clientContract: 1,
    sources: {},
    datasets,
  };
}

it.each(["US", "GB", "CN", "MO", "XX", "T1", undefined])(
  "blocks app pages outside HK or when location is unknown (%s)",
  async (country) => {
    const assets = env();
    const response = await worker.fetch(request("/", country), assets, {} as never);
    expect(response.status).toBe(451);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("vary")).toBe("cf-ipcountry");
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(
      assets.ASSETS.fetch.mock.calls.every(
        ([next]) => new URL(next.url).pathname === "/version.json",
      ),
    ).toBe(true);
    const html = await response.text();
    expect(html).toContain("Hong Kong only · 只限香港");
    expect(html).toContain("This app is for Hong Kong bus riders");
    expect(html).toContain("本應用程式只為香港巴士乘客而設");
    expect(html).toContain("Buses and minibuses are still running");
    expect(html).toContain("Build index-8rt2f7Rv.js.");
    expect(html).not.toContain("HKETA is available only from Hong Kong networks");
    const displayCountry =
      country === undefined || country === "XX" || country === "T1" ? "XX" : country;
    expect(html).toContain(countryName(displayCountry, "en"));
    expect(html).toContain(countryName(displayCountry, "tc"));
    if (displayCountry === "XX") {
      expect(html).toContain("unknown location");
      expect(html).toContain("未知地區");
    } else {
      expect(html).not.toContain("unknown location");
    }
  },
);

it.each([
  "/__relay",
  "/api/stop-eta",
  "/api/reference/manifest",
  "/api/reference/" + "a".repeat(64) + "/stops",
  "/data/stops.index.json",
])("returns JSON 451 for a blocked gateway request to %s", async (path) => {
  const assets = env();
  const response = await worker.fetch(request(path, "GB"), assets, {} as never);
  expect(response.status).toBe(451);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toMatchObject({
    error: "region_not_allowed",
    reason: "outside",
    country: "GB",
  });
  expect(assets.ASSETS.fetch).not.toHaveBeenCalled();
});

it.each(["/", "/assets/app.js"])("serves app assets to a Hong Kong network: %s", async (path) => {
  const assets = env();
  const response = await worker.fetch(request(path, "HK"), assets, {} as never);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(`asset:${path}`);
  expect(assets.ASSETS.fetch).toHaveBeenCalledOnce();
});

it("serves the stop directory to HK with its long-lived cache headers", async () => {
  const assets = env();
  const response = await worker.fetch(
    request("/data/stops.index.json?v=1", "HK"),
    assets,
    {} as never,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(assets.ASSETS.fetch).toHaveBeenCalledOnce();
});

it("serves and validates the mutable manifest from the private KV binding", async () => {
  const manifest = await referenceManifest();
  const body = JSON.stringify(manifest);
  const kv = kvNamespace({ "manifest.json": body });
  const assets = env();
  const response = await worker.fetch(
    request("/api/reference/manifest", "HK"),
    { ...assets, REFERENCE_DATA: kv },
    {} as never,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(response.headers.get("content-length")).toBe(
    String(new TextEncoder().encode(body).byteLength),
  );
  expect(response.headers.get("etag")).toMatch(/^"[a-f0-9]{64}"$/);
  expect(await response.json()).toMatchObject({ manifestSchema: 1, revision: manifest.revision });
  expect(kv.get).toHaveBeenCalledWith("manifest.json", { type: "arrayBuffer", cacheTtl: 60 });
  expect(assets.ASSETS.fetch).not.toHaveBeenCalled();
});

it("fails closed when no published private KV manifest is available", async () => {
  const response = await worker.fetch(request("/api/reference/manifest", "HK"), env(), {} as never);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: "reference_data_unavailable" });
});

it("rejects an invalid KV manifest without advertising a data release", async () => {
  const kv = kvNamespace({ "manifest.json": JSON.stringify({ manifestSchema: 1 }) });
  const response = await worker.fetch(
    request("/api/reference/manifest", "HK"),
    { REFERENCE_DATA: kv },
    {} as never,
  );
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: "reference_manifest_invalid" });
});

it("answers manifest HEAD from KV and still advertises its verified byte length", async () => {
  const manifest = await referenceManifest();
  const body = JSON.stringify(manifest);
  const kv = kvNamespace({ "manifest.json": body });
  const response = await worker.fetch(
    request("/api/reference/manifest", "HK", "hketa.example", undefined, "HEAD"),
    { REFERENCE_DATA: kv },
    {} as never,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-length")).toBe(
    String(new TextEncoder().encode(body).byteLength),
  );
  expect(await response.text()).toBe("");
  expect(kv.get).toHaveBeenCalledOnce();
});

it("streams only a versioned allowlisted KV dataset with immutable caching", async () => {
  const revision = "b".repeat(64);
  const payload = '{"stops":[]}';
  const key = `snapshots/${revision}/stops.json`;
  const kv = kvNamespace({ [key]: payload });
  const response = await worker.fetch(
    request(`/api/reference/${revision}/stops`, "HK"),
    { REFERENCE_DATA: kv },
    {} as never,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(response.headers.get("content-length")).toBe(
    String(new TextEncoder().encode(payload).byteLength),
  );
  expect(await response.text()).toBe(payload);
  expect(kv.getWithMetadata).toHaveBeenCalledWith(key, { type: "stream", cacheTtl: 86_400 });
});

it("refuses unknown snapshot paths and datasets with invalid KV size metadata", async () => {
  const revision = "b".repeat(64);
  const key = `snapshots/${revision}/stops.json`;
  const kv = kvNamespace(
    { [key]: '{"stops":[]}' },
    { [key]: MAX_REFERENCE_DATASET_BYTES.stops + 1 },
  );
  const unknown = await worker.fetch(
    request(`/api/reference/${revision}/presentation`, "HK"),
    { REFERENCE_DATA: kv },
    {} as never,
  );
  expect(unknown.status).toBe(404);
  expect(kv.getWithMetadata).not.toHaveBeenCalled();

  const large = await worker.fetch(
    request(`/api/reference/${revision}/stops`, "HK"),
    { REFERENCE_DATA: kv },
    {} as never,
  );
  expect(large.status).toBe(502);
  expect(await large.json()).toMatchObject({ error: "reference_dataset_too_large" });
});

it("does not touch the KV namespace before rejecting a non-HK reference-data request", async () => {
  const kv = kvNamespace({ "manifest.json": "{}" });
  const response = await worker.fetch(
    request("/api/reference/manifest", "GB"),
    { REFERENCE_DATA: kv },
    {} as never,
  );
  expect(response.status).toBe(451);
  expect(kv.get).not.toHaveBeenCalled();
});

it("ignores a forged country header on public hostnames and trusts the edge country", async () => {
  const foreign = env();
  const denied = await worker.fetch(
    request("/", "US", "hketa.example", { "cf-ipcountry": "HK" }),
    foreign,
    {} as never,
  );
  expect(denied.status).toBe(451);
  expect(foreign.ASSETS.fetch).not.toHaveBeenCalled();

  const hongKong = env();
  const allowed = await worker.fetch(
    request("/", "HK", "hketa.example", { "cf-ipcountry": "US" }),
    hongKong,
    {} as never,
  );
  expect(allowed.status).toBe(200);
  expect(hongKong.ASSETS.fetch).toHaveBeenCalledOnce();
});

it("allows a test country override only on loopback hosts", async () => {
  const local = env();
  const allowed = await worker.fetch(
    request("/", "US", "localhost:8787", { "cf-ipcountry": "HK" }),
    local,
    {} as never,
  );
  expect(allowed.status).toBe(200);
  expect(local.ASSETS.fetch).toHaveBeenCalledOnce();

  const publicHost = env();
  const denied = await worker.fetch(
    request("/", "US", "hketa.example", { "cf-ipcountry": "HK" }),
    publicHost,
    {} as never,
  );
  expect(denied.status).toBe(451);
  expect(publicHost.ASSETS.fetch).not.toHaveBeenCalled();
});

it("routes every asset through the worker so the location check cannot be skipped", () => {
  const config = readFileSync(new URL("../../../wrangler.jsonc", import.meta.url), "utf8");
  expect(config).toMatch(/"run_worker_first"\s*:\s*true/);
  expect(config).toMatch(
    /"tag"\s*:\s*"v1"[^}]*"new_sqlite_classes"\s*:\s*\[\s*"RuntimeAmbiguityReportStore"\s*\]/,
  );
  expect(config).toMatch(
    /"tag"\s*:\s*"v2"[^}]*"deleted_classes"\s*:\s*\[\s*"RuntimeAmbiguityReportStore"\s*\]/,
  );
});
