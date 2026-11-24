#!/usr/bin/env node
/** Collect complete, normalized daily findings from the KMB, CTB, and joint-ledger audits. */
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const outputIndex = args.indexOf("--output");
const outputPath = outputIndex >= 0 && args[outputIndex + 1] ? resolve(args[outputIndex + 1]) : null;
if (!outputPath) {
  console.error("usage: node scripts/collect-pattern-audit.mjs --output <snapshot.json>");
  process.exit(2);
}

const tempBase = process.env.RUNNER_TEMP || "/tmp";
const tempDir = join(tempBase, `hketa-pattern-audit-${process.pid}-${Date.now()}`);
mkdirSync(tempDir, { recursive: true });

function runScript(script, scriptArgs, timeout) {
  const result = spawnSync(process.execPath, ["--import", "tsx", script, ...scriptArgs], {
    cwd: ROOT,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: "0" },
  });
  return {
    status: result.status,
    signal: result.signal,
    error: result.error?.message,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

function normalExit(result, allowed = [0]) {
  return !result.error && result.signal === null && allowed.includes(result.status);
}

function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function shortError(result) {
  const text = result.error || result.stderr || result.stdout || `exit ${result.status ?? result.signal ?? "unknown"}`;
  return String(text).replace(/\s+/g, " ").slice(0, 500);
}

function sourceResult(source, complete, findings, note) {
  console.log(`${source}: ${complete ? "complete" : "incomplete"}; ${findings.length} actionable finding(s)${note ? ` — ${note}` : ""}`);
  return { source, complete, findings: complete ? findings : [] };
}

async function auditKmb() {
  const jsonPath = join(tempDir, "kmb-findings.json");
  const reportPath = join(tempDir, "variant-audit.md");
  const result = runScript("scripts/audit-variants.mts", ["--findings-json", jsonPath, "--report", reportPath], 3 * 60 * 1000);
  if (!existsSync(jsonPath) || !normalExit(result, [0, 1])) {
    return sourceResult("kmb-variants", false, [], `collector failed: ${shortError(result)}`);
  }

  let data;
  try {
    data = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    return sourceResult("kmb-variants", false, [], "could not parse KMB audit JSON");
  }
  const valid = Number.isInteger(data.livePublishedEntries) && data.livePublishedEntries > 0 &&
    Number.isInteger(data.kmbCatalogueEntries) && data.kmbCatalogueEntries > 0 &&
    Number.isInteger(data.missingPublishedServiceTypes) && data.missingPublishedServiceTypes >= 0 &&
    Number.isInteger(data.unreachableVariantChoices) && data.unreachableVariantChoices >= 0 &&
    Array.isArray(data.findings);
  const expectedFindings = data.missingPublishedServiceTypes + data.unreachableVariantChoices;
  const exitMatches = result.status === 0
    ? data.findings.length === 0
    : result.status === 1 && data.findings.length > 0;
  if (!valid || data.findings.length !== expectedFindings || !exitMatches) {
    return sourceResult("kmb-variants", false, [], !valid
      ? "invalid or empty KMB audit result"
      : "KMB audit exit status and structured finding counts disagree");
  }
  return sourceResult("kmb-variants", true, data.findings, `validated all ${data.livePublishedEntries} rows from the live route-list response`);
}

async function auditCtb() {
  const result = runScript("scripts/audit-ctb-patterns.mts", ["--json"], 25 * 60 * 1000);
  if (!normalExit(result, [0, 2])) {
    return sourceResult("ctb-patterns", false, [], `collector failed: ${shortError(result)}`);
  }

  let data;
  try {
    data = JSON.parse(result.stdout.trim());
  } catch {
    return sourceResult("ctb-patterns", false, [], "could not parse CTB audit JSON");
  }
  const validMissingPattern = (item) => item && typeof item.code === "string" &&
    typeof item.page === "string" && Number.isInteger(item.stops) && item.stops > 0 &&
    (item.dir === "O" || item.dir === "I") && Number.isFinite(item.best) && item.best >= 0 && item.best <= 1 &&
    typeof item.gate === "boolean" && item.gate === (item.best >= 0.5) && typeof item.signature === "string";
  const valid = Number.isInteger(data.totalPages) && data.totalPages > 0 &&
    Number.isInteger(data.read) && data.read >= 0 && Number.isInteger(data.unread) && data.unread >= 0 &&
    Number.isInteger(data.feedExpected) && data.feedExpected > 0 &&
    Number.isInteger(data.feedRead) && data.feedRead >= 0 &&
    Number.isInteger(data.feedUnread) && data.feedUnread >= 0 &&
    typeof data.throttled === "boolean" && Array.isArray(data.missing) && data.missing.every(validMissingPattern);
  const complete = valid && data.read === data.totalPages && data.unread === 0 &&
    data.read + data.unread === data.totalPages &&
    data.feedRead === data.feedExpected && data.feedRead + data.feedUnread === data.feedExpected &&
    data.feedUnread === 0 && data.throttled === false && result.status === 0;
  if (!complete) {
    const why = !valid ? "invalid CTB audit shape" :
      `pages ${data.read}/${data.totalPages}, unread ${data.unread}, feed ${data.feedRead}/${data.feedExpected} read (${data.feedUnread} failures), throttled ${Boolean(data.throttled)}`;
    return sourceResult("ctb-patterns", false, [], why);
  }

  const findings = data.missing.filter((item) => item?.gate === true).map((item) => ({
    fingerprint: fingerprint({
      source: "ctb-patterns",
      kind: "missing-published-pattern",
      code: item.code,
      direction: item.dir,
      signature: item.signature,
    }),
    title: `CTB ${item.code} ${item.dir} published pattern is missing from the catalogue`,
    summary: `A complete Citybus route-page audit found an additional stop-table pattern not represented in the catalogue. Page key: ${item.page}; stop count: ${item.stops}; best direction overlap: ${(item.best * 100).toFixed(0)}%.`,
  }));
  return sourceResult("ctb-patterns", true, findings, `read all ${data.totalPages} advertised pages; feed failures ${data.feedUnread}`);
}

async function auditJointLedger() {
  const jsonPath = join(tempDir, "joint-findings.json");
  const result = runScript("scripts/joint-audit.mts", ["--findings-json", jsonPath], 45 * 60 * 1000);
  if (!existsSync(jsonPath) || !normalExit(result, [0, 1])) {
    return sourceResult("joint-ledger", false, [], `collector failed: ${shortError(result)}`);
  }

  let data;
  try {
    data = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    return sourceResult("joint-ledger", false, [], "could not parse joint-ledger audit JSON");
  }
  const valid = Number.isInteger(data.measuredNumbers) && data.measuredNumbers >= 0 &&
    Number.isInteger(data.expectedNumbers) && data.expectedNumbers > 0 &&
    Array.isArray(data.failures) && data.failures.every((failure) => typeof failure === "string" && failure.length > 0);
  const exitMatches = result.status === 0
    ? data.failures.length === 0
    : result.status === 1 && data.failures.length > 0;
  const complete = valid && data.measuredNumbers === data.expectedNumbers && exitMatches;
  if (!complete) {
    const why = !valid ? "invalid joint-ledger audit shape" :
      `measured ${data.measuredNumbers}/${data.expectedNumbers} configured joint routes`;
    return sourceResult("joint-ledger", false, [], why);
  }

  const findings = data.failures.map((failure) => ({
    fingerprint: fingerprint({ source: "joint-ledger", invariant: failure }),
    title: `Joint-ledger invariant failed: ${String(failure).split(":")[0].slice(0, 180)}`,
    summary: String(failure).slice(0, 2_000),
  }));
  return sourceResult("joint-ledger", true, findings, `measured all ${data.expectedNumbers} configured routes`);
}

const sources = [await auditKmb(), await auditCtb(), await auditJointLedger()];
const snapshot = {
  runId: `audit-${new Date().toISOString().slice(0, 10)}-${randomUUID()}`,
  sources,
};
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`audit snapshot -> ${outputPath}`);
if (sources.every((source) => !source.complete)) {
  console.error("all three audit sources were incomplete; this run must not advance any streaks");
  process.exitCode = 1;
}
