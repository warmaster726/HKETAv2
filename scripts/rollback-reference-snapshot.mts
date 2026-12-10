#!/usr/bin/env node
/**
 * Restore the active KV data-snapshot pointer to a retained, fully verified release.
 *
 * This is a thin CLI over the same AIO guard used by publication and fallback. The requested
 * archive is validated before any pointer write; recovery uses the same active/previous checks if
 * the switch fails. No source snapshot or upstream builder is involved.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CloudflareKvClient, readReferenceNamespaceId } from "./lib/reference-kv.mts";
import {
  handleReferenceRelease,
  KV_ARCHIVE_READBACK_POLICY,
} from "./lib/reference-release-guard.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const revision = process.argv[2] ?? "";
const validateOnly =
  process.argv.includes("--validate-only") ||
  process.env.REFERENCE_ROLLBACK_VALIDATE_ONLY === "true";
if (!/^[a-f0-9]{64}$/.test(revision)) {
  throw new Error(
    "Usage: npm run rollback:reference-snapshot -- <64-character retained reference revision>",
  );
}
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!apiToken || !accountId) {
  throw new Error(
    "Rollback requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the process environment",
  );
}
const namespaceId = await readReferenceNamespaceId(join(ROOT, "wrangler.jsonc"));
const kv = new CloudflareKvClient({ accountId, apiToken, namespaceId });

const result = await handleReferenceRelease(kv, {
  action: "rollback",
  revision,
  validateOnly,
  verificationAttempts: 3,
  retryDelayMs: 1_000,
  archiveVerificationAttempts: KV_ARCHIVE_READBACK_POLICY.attempts,
  archiveRetryDelayMs: KV_ARCHIVE_READBACK_POLICY.retryDelayMs,
});
for (const attempt of result.attempts) {
  console.warn(`Existing ${attempt.origin} release is unusable: ${attempt.error}`);
}
if (validateOnly) {
  console.log(
    `Validated archived KV data snapshot ${revision} and all five datasets; ` +
      "validation-only mode did not change any KV key.",
  );
} else {
  console.log(
    `KV data snapshot ${result.action}: revision=${result.release?.manifest.revision ?? revision} ` +
      `writes=${result.writes.length} pruned=${result.prunedKeys.length}. No app deployment was made.`,
  );
}
