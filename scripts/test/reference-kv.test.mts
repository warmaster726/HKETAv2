import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  CloudflareKvClient,
  parseJsonc,
  pruneReferenceSnapshots,
  readReferenceNamespaceId,
} from "../lib/reference-kv.mts";

const accountId = "a".repeat(32);
const namespaceId = "b".repeat(32);
const token = "test-token-never-logged";

function client(fetcher: typeof fetch): CloudflareKvClient {
  return new CloudflareKvClient({ accountId, apiToken: token, namespaceId, fetcher });
}

test("JSONC reader strips comments and trailing commas without changing strings", () => {
  const parsed = parseJsonc(`{
    // worker config comment
    "url":"https://example.test/path//kept",
    "block": {"value": 1,},
    /* block comment */
  }`);
  assert.deepEqual(parsed, { url: "https://example.test/path//kept", block: { value: 1 } });
});

test("namespace id is read from the configured REFERENCE_DATA binding", async () => {
  const namespace = await readReferenceNamespaceId(
    fileURLToPath(new URL("../../wrangler.jsonc", import.meta.url)),
  );
  assert.equal(namespace, "68a88d6990b54e7a9d659d4a29aab273");
});

test("KV reads encode hierarchical keys and treat only a 404 as a missing value", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const kv = client(async (input, init) => {
    requests.push({ url: String(input), init });
    return new Response("payload", { status: 200 });
  });
  const bytes = await kv.get("snapshots/revision/stops.json");
  assert.ok(bytes);
  assert.equal(new TextDecoder().decode(bytes), "payload");
  assert.match(requests[0]!.url, /\/values\/snapshots%2Frevision%2Fstops\.json$/);
  assert.equal(requests[0]!.init?.method, "GET");
  assert.equal(
    (requests[0]!.init?.headers as Record<string, string>).authorization,
    `Bearer ${token}`,
  );

  const missing = client(async () => new Response("", { status: 404 }));
  assert.equal(await missing.get("manifest.json"), null);
  const forbidden = client(async () => new Response("denied", { status: 403 }));
  await assert.rejects(forbidden.get("manifest.json"), /HTTP 403/);
});

test("KV put supports per-value byte-length metadata for Worker size checks", async () => {
  let request: { url: string; init?: RequestInit } | undefined;
  const kv = client(async (input, init) => {
    request = { url: String(input), init };
    return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 });
  });
  const payload = new TextEncoder().encode('{"ok":true}');
  await kv.put("snapshots/rev/stops.json", payload, { byteLength: payload.byteLength });
  assert.ok(request);
  assert.equal(request.init?.method, "PUT");
  assert.equal((request.init?.headers as Record<string, string>).authorization, `Bearer ${token}`);
  assert.ok(request.init?.body instanceof FormData);
  assert.equal(
    request.init.body.get("metadata"),
    JSON.stringify({ byteLength: payload.byteLength }),
  );
  const value = request.init.body.get("value");
  assert.ok(value instanceof Blob);
  assert.deepEqual(new Uint8Array(await value.arrayBuffer()), payload);
});

test("KV put rejects values above 25 MiB before making an API call", async () => {
  let calls = 0;
  const kv = client(async () => {
    calls += 1;
    return new Response("{}");
  });
  await assert.rejects(
    kv.put("too-large", new Uint8Array(25 * 1024 * 1024 + 1)),
    /25 MiB KV value limit/,
  );
  assert.equal(calls, 0);
});

test("KV listing follows cursors and pruning keeps only the active and rollback revisions", async () => {
  const oldRevision = "1".repeat(64);
  const activeRevision = "2".repeat(64);
  const rollbackRevision = "3".repeat(64);
  const listed = [
    `snapshots/${oldRevision}/stops.json`,
    `snapshots/${activeRevision}/manifest.json`,
    `snapshots/${rollbackRevision}/routes.json`,
  ];
  const requests: Array<{ url: URL; init?: RequestInit }> = [];
  const kv = client(async (input, init) => {
    const url = new URL(String(input));
    requests.push({ url, init });
    if (url.pathname.endsWith("/keys") && url.searchParams.get("cursor") !== "next") {
      return Response.json({
        success: true,
        result: [{ name: listed[0] }],
        result_info: { cursor: "next" },
      });
    }
    if (url.pathname.endsWith("/keys")) {
      return Response.json({
        success: true,
        result: listed.slice(1).map((name) => ({ name })),
        result_info: {},
      });
    }
    if (url.pathname.endsWith("/bulk/delete")) {
      const body = await new Response(requests.at(-1)?.init?.body).text();
      return Response.json({
        success: true,
        result: {
          successful_key_count: (JSON.parse(body) as unknown[]).length,
          unsuccessful_keys: [],
        },
      });
    }
    return new Response("{}");
  });
  const removed = await pruneReferenceSnapshots(kv, new Set([activeRevision, rollbackRevision]));
  assert.deepEqual(removed, [listed[0]]);
  assert.equal(requests.filter(({ url }) => url.pathname.endsWith("/keys")).length, 2);
  assert.ok(requests.some(({ url }) => url.pathname.endsWith("/bulk/delete")));
});

test("KV retries transient API failures but not permanent refusals", async () => {
  let calls = 0;
  const flaky = new CloudflareKvClient({
    accountId,
    apiToken: token,
    namespaceId,
    retries: 2,
    retryBaseMs: 1,
    retryMaxMs: 2,
    fetcher: async () => {
      calls += 1;
      if (calls < 3) return new Response("unavailable", { status: 503 });
      return new Response("payload", { status: 200 });
    },
  });
  assert.equal(new TextDecoder().decode(await flaky.get("manifest.json")), "payload");
  assert.equal(calls, 3);

  let permanentCalls = 0;
  const forbidden = new CloudflareKvClient({
    accountId,
    apiToken: token,
    namespaceId,
    retries: 2,
    retryBaseMs: 1,
    fetcher: async () => {
      permanentCalls += 1;
      return new Response("denied", { status: 403 });
    },
  });
  await assert.rejects(forbidden.get("manifest.json"), /HTTP 403/);
  assert.equal(permanentCalls, 1);
});
