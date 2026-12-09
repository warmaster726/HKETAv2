import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fetchCachedSourceText } from "../lib/cached-source.mts";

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
