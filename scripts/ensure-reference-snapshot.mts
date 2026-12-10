#!/usr/bin/env node
/**
 * Ensure the KV namespace has at least one complete, internally consistent data snapshot.
 *
 * This is a thin CLI over the AIO reference release guard. Active is preferred; a missing,
 * malformed, or corrupt active release is replaced only by a fully verified previous release.
 * `--validate-only` performs the same reads without changing either pointer, while
 * `--require-active` fails when repair was needed.
 */
import { appendFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CloudflareKvClient, readReferenceNamespaceId } from "./lib/reference-kv.mts";
import {
  handleReferenceRelease,
  KV_ARCHIVE_READBACK_POLICY,
} from "./lib/reference-release-guard.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    "validate-only": { type: "boolean", default: false },
    "require-active": { type: "boolean", default: false },
    "github-output": { type: "boolean", default: false },
  },
});

const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!apiToken || !accountId) {
  throw new Error(
    "KV data-snapshot validation requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID",
  );
}
const namespaceId = await readReferenceNamespaceId(join(ROOT, "wrangler.jsonc"));
const kv = new CloudflareKvClient({ accountId, apiToken, namespaceId });
const result = await handleReferenceRelease(kv, {
  action: "ensure",
  validateOnly: values["validate-only"],
  verificationAttempts: 3,
  retryDelayMs: 1_000,
  archiveVerificationAttempts: KV_ARCHIVE_READBACK_POLICY.attempts,
  archiveRetryDelayMs: KV_ARCHIVE_READBACK_POLICY.retryDelayMs,
});

if (!result.release) {
  console.error("No complete, valid KV data snapshot could be verified.");
  for (const attempt of result.attempts) {
    console.error(`  ${attempt.origin} ${attempt.key}: ${attempt.error}`);
  }
  process.exit(1);
}

const { release } = result;
console.log(
  `KV data snapshot ${result.action}: origin=${release.origin} revision=${release.manifest.revision} ` +
    `datasets=${Object.keys(release.datasets).length} publishedAt=${release.manifest.publishedAt}`,
);
for (const attempt of result.attempts) {
  console.warn(`  verification note for ${attempt.origin} ${attempt.key}: ${attempt.error}`);
}

if (values["github-output"] && process.env.GITHUB_OUTPUT) {
  const outputs = {
    reference_action: result.action,
    reference_revision: release.manifest.revision,
    reference_origin: release.origin,
  };
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    Object.entries(outputs)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
}

if (values["require-active"] && result.action !== "active") {
  console.error(
    `KV data snapshot requires repair: active=${result.action}; ` +
      `fallback revision ${release.manifest.revision} was verified.`,
  );
  process.exit(1);
}
