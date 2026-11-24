#!/usr/bin/env node
/** Submit daily snapshots through the workflow-scoped GitHub OIDC exception and save eligible findings. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const reportPath = process.env.PATTERN_AUDIT_REPORT;
const eligiblePath = process.env.PATTERN_AUDIT_ELIGIBLE;
if (!reportPath || !eligiblePath) throw new Error("PATTERN_AUDIT_REPORT and PATTERN_AUDIT_ELIGIBLE are required");

const snapshot = JSON.parse(readFileSync(resolve(reportPath), "utf8"));
if (!snapshot || typeof snapshot.runId !== "string" || !Array.isArray(snapshot.sources)) {
  throw new Error("invalid pattern audit snapshot");
}
const dryRun = process.env.DRY_RUN === "true";

if (dryRun) {
  console.log("DRY RUN: did not submit audit state or create issues.");
  for (const source of snapshot.sources) {
    console.log(`${source.source}: ${source.complete ? "complete" : "incomplete"}; no streak was changed`);
  }
  mkdirSync(dirname(resolve(eligiblePath)), { recursive: true });
  writeFileSync(resolve(eligiblePath), `${JSON.stringify({
    runId: snapshot.runId,
    observedDay: null,
    sources: snapshot.sources.map(({ source, complete }) => ({ source, complete, duplicate: false, eligible: [] })),
    eligible: [],
  }, null, 2)}\n`);
  process.exit(0);
}

const token = process.env.AMBIGUITY_REPORT_ADMIN_TOKEN;
if (!token || token.length < 32) {
  throw new Error("Missing AMBIGUITY_REPORT_ADMIN_TOKEN environment secret (32+ characters).");
}
const oidcRequestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const oidcRequestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
if (!oidcRequestUrl || !oidcRequestToken) {
  throw new Error("GitHub Actions OIDC is unavailable; grant id-token: write to this submission job.");
}
const oidcUrl = new URL(oidcRequestUrl);
oidcUrl.searchParams.set("audience", "hketa-pattern-alerts");
const oidcResponse = await fetch(oidcUrl, {
  headers: { authorization: `Bearer ${oidcRequestToken}`, accept: "application/json" },
  cache: "no-store",
  signal: AbortSignal.timeout(30_000),
});
const oidcData = await oidcResponse.json().catch(() => null);
if (!oidcResponse.ok || typeof oidcData?.value !== "string" || oidcData.value.length < 100) {
  throw new Error(`Could not obtain a GitHub Actions OIDC token: HTTP ${oidcResponse.status}`);
}
const oidcToken = oidcData.value;

const base = (process.env.AMBIGUITY_REPORT_URL || "https://hketa.warmaster726.workers.dev").replace(/\/$/, "");
const response = await fetch(`${base}/api/pattern-audit-runs`, {
  method: "POST",
  headers: {
    authorization: `Bearer ${token}`,
    "x-github-oidc-token": oidcToken,
    accept: "application/json",
    "content-type": "application/json",
  },
  body: JSON.stringify(snapshot),
  cache: "no-store",
  signal: AbortSignal.timeout(60_000),
});
const data = await response.json().catch(() => null);
if (!response.ok || !data || !Array.isArray(data.eligible) || !Array.isArray(data.sources)) {
  const reason = data?.error || `HTTP ${response.status}`;
  if (response.status === 451) {
    throw new Error("Worker rejected this request's region or GitHub Actions OIDC identity; check the workflow/ref allowlist, audience, Worker vars, and deployment.");
  }
  throw new Error(`Could not record the pattern audit run: ${reason}`);
}

mkdirSync(dirname(resolve(eligiblePath)), { recursive: true });
writeFileSync(resolve(eligiblePath), `${JSON.stringify(data, null, 2)}\n`);
for (const source of data.sources) {
  console.log(`${source.source}: ${source.complete ? "complete" : "incomplete"}; ${source.eligible?.length ?? 0} issue-eligible finding(s)${source.duplicate ? " (same UTC day already recorded)" : ""}`);
}
console.log(`eligible findings -> ${resolve(eligiblePath)}`);
