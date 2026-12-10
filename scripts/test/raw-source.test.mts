import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import {
  fetchRawSourceJson,
  fetchRawSourceText,
  fetchRawSourceTextWithMetadata,
} from "../lib/raw-source.mts";

// The publisher sets a shared raw-source cache for builder steps. These tests use fixed
// fixture URLs and temporary snapshot roots, so sharing that cache would leak state between
// test runs and make a fresh fetch look like a cache hit.
delete process.env.RAW_SOURCE_CACHE_DIR;

async function tempSnapshotRoot(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "hkbus-raw-source-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function snapshotFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(directory: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else files.push(path);
    }
  }
  await visit(root);
  return files;
}

test("raw JSON capture preserves the exact body and records a content hash", async (t) => {
  const snapshotRoot = await tempSnapshotRoot(t);
  const sourceUrl = "https://raw.example.test/kmb/routes";
  const raw = '\uFEFF{"data":[{"route":"101"}]}';
  const payload = await fetchRawSourceJson(sourceUrl, {
    snapshotRoot,
    fetchImpl: async () =>
      new Response(raw, {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", etag: '"rev-1"' },
      }),
  });

  assert.deepEqual(payload, { data: [{ route: "101" }] });
  const files = await snapshotFiles(snapshotRoot);
  const bodyPath = files.find((file) => file.endsWith(".body"));
  const metadataPath = files.find((file) => file.endsWith(".json"));
  assert.ok(bodyPath);
  assert.ok(metadataPath);
  assert.equal(await readFile(bodyPath, "utf8"), raw);
  const metadata = JSON.parse(await readFile(metadataPath, "utf8")) as Record<string, unknown>;
  assert.equal(metadata.sourceUrl, sourceUrl);
  assert.equal(metadata.contentType, "application/json; charset=utf-8");
  assert.equal(metadata.etag, '"rev-1"');
  assert.equal(metadata.sha256, createHash("sha256").update(raw).digest("hex"));
  assert.equal(metadata.byteLength, Buffer.byteLength(raw));
});

test("missing endpoints return null without recording a successful source snapshot", async (t) => {
  const snapshotRoot = await tempSnapshotRoot(t);
  const payload = await fetchRawSourceJson("https://raw.example.test/missing", {
    snapshotRoot,
    fetchImpl: async () => new Response("not found", { status: 404 }),
  });
  assert.equal(payload, null);
  assert.deepEqual(await snapshotFiles(snapshotRoot), []);
});

test("transient upstream errors retry before the raw response is captured", async (t) => {
  const snapshotRoot = await tempSnapshotRoot(t);
  let calls = 0;
  const text = await fetchRawSourceText("https://raw.example.test/retry", {
    retries: 2,
    snapshotRoot,
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? new Response("temporary", { status: 503 })
        : new Response('{"ok":true}', { status: 200 });
    },
  });
  assert.equal(calls, 2);
  assert.equal(text, '{"ok":true}');
  assert.equal(
    (await snapshotFiles(snapshotRoot)).filter((file) => file.endsWith(".body")).length,
    1,
  );
});

test("forbidden responses fail loudly rather than being treated as absent data", async (t) => {
  const snapshotRoot = await tempSnapshotRoot(t);
  await assert.rejects(
    fetchRawSourceJson("https://raw.example.test/blocked", {
      retries: 1,
      snapshotRoot,
      forbiddenMessage: "upstream blocked",
      fetchImpl: async () => new Response("blocked", { status: 403 }),
    }),
    /upstream blocked/,
  );
  assert.deepEqual(await snapshotFiles(snapshotRoot), []);
});

test("network errors retain the underlying cause and exhaust attempts before failing", async (t) => {
  const snapshotRoot = await tempSnapshotRoot(t);
  let calls = 0;
  const cause = Object.assign(new Error("socket disconnected"), { code: "ECONNRESET" });
  await assert.rejects(
    fetchRawSourceText("https://raw.example.test/unreachable", {
      retries: 4,
      baseDelayMs: 0,
      snapshotRoot,
      fetchImpl: async () => {
        calls += 1;
        throw new TypeError("fetch failed", { cause });
      },
    }),
    (error: Error & { cause?: { cause?: unknown } }) => {
      assert.match(error.message, /failed after 4 attempt\(s\): fetch failed/);
      assert.match(error.message, /socket disconnected \[ECONNRESET\]/);
      assert.equal(error.cause?.cause, cause);
      return true;
    },
  );
  assert.equal(calls, 4);
  assert.deepEqual(await snapshotFiles(snapshotRoot), []);
});

test("network failures can recover on a later attempt", async (t) => {
  const snapshotRoot = await tempSnapshotRoot(t);
  let calls = 0;
  const result = await fetchRawSourceText("https://raw.example.test/recover", {
    retries: 4,
    baseDelayMs: 0,
    timeoutMs: 30_000,
    snapshotRoot,
    fetchImpl: async () => {
      if (++calls < 4) throw new TypeError("fetch failed");
      return new Response("complete", { status: 200 });
    },
  });
  assert.equal(calls, 4);
  assert.equal(result, "complete");
});

test("the shared raw HTTP cache is reusable across calls and only falls back on transient errors", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "hkbus-raw-cache-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const snapshotRoot = join(directory, "snapshots");
  const cacheDir = join(directory, "http");
  let requests = 0;
  const options = {
    cacheDir,
    snapshotRoot,
    maxCacheAgeMs: 14 * 24 * 60 * 60 * 1000,
    maxStaleAgeMs: 45 * 24 * 60 * 60 * 1000,
    staleIfTransientError: true,
    retries: 1,
    fetchImpl: async () => {
      requests += 1;
      return new Response('{"ok":true}', {
        status: 200,
        headers: { "content-type": "application/json", etag: '"v1"' },
      });
    },
  };
  const first = await fetchRawSourceTextWithMetadata("https://example.test/data.json", options);
  assert.equal(first?.text, '{"ok":true}');
  const second = await fetchRawSourceTextWithMetadata("https://example.test/data.json", options);
  assert.equal(second?.text, '{"ok":true}');
  assert.equal(requests, 1, "a fresh shared-cache hit must not touch the upstream");

  const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  const stale = await fetchRawSourceTextWithMetadata("https://example.test/data.json", {
    ...options,
    refreshCache: true,
    fetchImpl: async () => {
      requests += 1;
      throw new TypeError("fetch failed", { cause: reset });
    },
  });
  assert.equal(stale?.text, '{"ok":true}');
  assert.equal(stale?.metadata.etag, '"v1"');

  await assert.rejects(
    fetchRawSourceTextWithMetadata("https://example.test/data.json", {
      ...options,
      refreshCache: true,
      fetchImpl: async () => new Response("forbidden", { status: 403 }),
    }),
    /HTTP 403/,
  );
});
