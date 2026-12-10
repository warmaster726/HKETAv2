import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fetchCachedSourceText } from "../lib/cached-source.mts";

// The publisher sets a shared raw-source cache for builder steps. These tests use fixed
// fixture URLs and temporary snapshot roots, so sharing that cache would leak state between
// test runs and make a fresh fetch look like a cache hit.
delete process.env.RAW_SOURCE_CACHE_DIR;

async function fixture(t, body = "last known good page") {
  const directory = await mkdtemp(join(tmpdir(), "hkbus-cached-source-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cachePath = join(directory, "page.html");
  await writeFile(cachePath, body);
  return { directory, cachePath };
}

const resetError = () => {
  const socket = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  return new TypeError("fetch failed", { cause: socket });
};

test("forced source refresh uses a recent cached page only for transient errors", async (t) => {
  const { cachePath } = await fixture(t);
  const result = await fetchCachedSourceText("https://citybus.example/search", {
    cachePath,
    refresh: true,
    staleIfTransientError: true,
    maxStaleAgeMs: 14 * 24 * 60 * 60 * 1000,
    retries: 1,
    fetchImpl: async () => {
      throw resetError();
    },
  });
  assert.equal(result.text, "last known good page");
  assert.equal(result.source, "stale-fallback");
  assert.match(result.error, /ECONNRESET/);
  assert.equal(await readFile(cachePath, "utf8"), "last known good page");
});

test("stale fallback refuses old cache entries and permanent HTTP failures", async (t) => {
  const { cachePath } = await fixture(t);
  const old = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  await utimes(cachePath, old, old);
  await assert.rejects(
    fetchCachedSourceText("https://citybus.example/old", {
      cachePath,
      refresh: true,
      staleIfTransientError: true,
      maxStaleAgeMs: 14 * 24 * 60 * 60 * 1000,
      retries: 1,
      fetchImpl: async () => {
        throw resetError();
      },
    }),
    /failed after 1 attempt/,
  );

  await assert.rejects(
    fetchCachedSourceText("https://citybus.example/forbidden", {
      cachePath,
      refresh: true,
      staleIfTransientError: true,
      maxStaleAgeMs: 14 * 24 * 60 * 60 * 1000,
      retries: 1,
      fetchImpl: async () => new Response("forbidden", { status: 403 }),
    }),
    /HTTP 403/,
  );
});

test("refresh reuses a complete page inside the configured cache freshness window", async (t) => {
  const { cachePath } = await fixture(t);
  let requests = 0;
  const result = await fetchCachedSourceText("https://citybus.example/recent", {
    cachePath,
    refresh: true,
    maxCacheAgeMs: 14 * 24 * 60 * 60 * 1000,
    fetchImpl: async () => {
      requests += 1;
      return new Response("unexpected request", { status: 200 });
    },
  });
  assert.equal(result.text, "last known good page");
  assert.equal(result.source, "cache");
  assert.equal(requests, 0);
});

test("freshly fetched response replaces cached page during refresh", async (t) => {
  const { cachePath } = await fixture(t);
  const result = await fetchCachedSourceText("https://citybus.example/fresh", {
    cachePath,
    refresh: true,
    retries: 1,
    fetchImpl: async () => new Response("fresh page", { status: 200 }),
  });
  assert.equal(result.source, "fresh");
  assert.equal(result.text, "fresh page");
  assert.equal(await readFile(cachePath, "utf8"), "fresh page");
});

test("ordinary cache use refreshes entries older than the configured freshness window", async (t) => {
  const { cachePath } = await fixture(t);
  let requests = 0;
  const options = {
    cachePath,
    refresh: false,
    maxCacheAgeMs: 14 * 24 * 60 * 60 * 1000,
    retries: 1,
    fetchImpl: async () => {
      requests += 1;
      return new Response("fresh page", { status: 200 });
    },
  };
  const recent = await fetchCachedSourceText("https://citybus.example/due", options);
  assert.equal(recent.source, "cache");
  assert.equal(requests, 0);

  const old = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  await utimes(cachePath, old, old);
  const due = await fetchCachedSourceText("https://citybus.example/due", options);
  assert.equal(due.source, "fresh");
  assert.equal(due.text, "fresh page");
  assert.equal(requests, 1);
  assert.equal(await readFile(cachePath, "utf8"), "fresh page");
});

test("an explicit zero-age refresh bypasses a fresh shared raw-cache entry", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "hkbus-cached-source-raw-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cachePath = join(directory, "page.html");
  const cacheDir = join(directory, "http");
  const sourceUrl = "https://citybus.example/shared";
  await fetchCachedSourceText(sourceUrl, {
    cachePath,
    cacheDir,
    refresh: true,
    maxCacheAgeMs: 0,
    retries: 1,
    fetchImpl: async () => new Response("raw cache body", { status: 200 }),
  });
  await writeFile(cachePath, "older wrapper body");

  const result = await fetchCachedSourceText(sourceUrl, {
    cachePath,
    cacheDir,
    refresh: true,
    maxCacheAgeMs: 0,
    retries: 1,
    fetchImpl: async () => new Response("network body", { status: 200 }),
  });
  assert.equal(result.source, "fresh");
  assert.equal(result.text, "network body");
  assert.equal(await readFile(cachePath, "utf8"), "network body");
});
