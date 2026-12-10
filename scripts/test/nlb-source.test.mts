import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { NLB_WEBSITE_CA_CERTIFICATES } from "../lib/nlb-source.mts";
import { fetchRawSourceText } from "../lib/raw-source.mts";

// The publisher sets a shared raw-source cache for builder steps. These tests use fixed
// fixture URLs and temporary snapshot roots, so sharing that cache would leak state between
// test runs and make a fresh fetch look like a cache hit.
delete process.env.RAW_SOURCE_CACHE_DIR;

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/tls-chain/${name}`, import.meta.url), "utf8");
}

async function tempSnapshotRoot(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "hkbus-nlb-tls-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("the pinned NLB intermediate is the expected GoDaddy G2 CA", () => {
  const certificate = new X509Certificate(NLB_WEBSITE_CA_CERTIFICATES[0]);
  assert.match(certificate.subject, /CN=Go Daddy Secure Certificate Authority - G2/);
  assert.equal(
    certificate.fingerprint256,
    "97:3A:41:27:6F:FD:01:E0:27:A2:AA:D4:9E:34:C3:78:46:D3:E9:76:FF:6A:62:0B:67:12:E3:38:32:04:1A:A6",
  );
});

test("an additional CA repairs an incomplete server chain without disabling verification", async (t) => {
  // The server intentionally presents only its leaf, matching www.nlb.com.hk.
  const server = createServer(
    { cert: fixture("leaf.pem"), key: fixture("leaf.key") },
    (_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("leaf-only chain repaired");
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const address = server.address();
  assert.ok(address && typeof address === "object");
  const sourceUrl = `https://127.0.0.1:${address.port}/route`;
  const snapshotRoot = await tempSnapshotRoot(t);

  await assert.rejects(
    fetchRawSourceText(sourceUrl, { retries: 1, baseDelayMs: 0, snapshotRoot }),
    /failed after 1 attempt\(s\)/,
  );

  const text = await fetchRawSourceText(sourceUrl, {
    retries: 1,
    baseDelayMs: 0,
    snapshotRoot,
    additionalCaCertificates: [fixture("intermediate.pem"), fixture("root.pem")],
  });
  assert.equal(text, "leaf-only chain repaired");
});
