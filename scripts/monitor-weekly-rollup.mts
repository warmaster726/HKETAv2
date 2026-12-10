#!/usr/bin/env node
/** Merge one monitor result into a rolling seven-day JSON and Markdown report. */
import { appendFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { KmbRuntimeMonitorReport } from "../workers/api/src/kmbRuntimeMonitor.ts";
import {
  buildCitybusWeeklyReport,
  buildKmbWeeklyReport,
  buildKmbWeeklyRun,
  renderCitybusWeeklySummary,
  renderKmbWeeklySummary,
  type CitybusRunResult,
  type CitybusWeeklyReport,
  type KmbWeeklyReport,
} from "./lib/monitor-weekly.mts";

const args = process.argv.slice(2);
function option(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
function required(name: string): string {
  const value = option(name);
  if (!value) throw new Error(`${name} requires a value`);
  return value;
}
async function readJson<T>(path: string | undefined): Promise<T | null> {
  if (!path) return null;
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`Cannot read ${path}: ${error instanceof Error ? error.message : error}`);
  }
}
function isKmbWeeklyReport(value: KmbWeeklyReport | null): value is KmbWeeklyReport {
  return Boolean(
    value &&
    value.schemaVersion === 1 &&
    value.kind === "kmb-final-unresolved-weekly" &&
    Array.isArray(value.runs) &&
    value.runs.every(
      (run) =>
        typeof run.runId === "string" &&
        typeof run.unresolvedObservations === "number" &&
        Array.isArray(run.patterns),
    ),
  );
}

const kind = required("--kind");
const currentPath = required("--current");
const previousPath = option("--previous");
const output = required("--output");
const markdownPath = required("--markdown");
const runId = required("--run-id");
const runUrl = required("--run-url");
const outcome = option("--outcome") ?? "unknown";
const now = new Date();

let json: KmbWeeklyReport | CitybusWeeklyReport;
let markdown: string;
if (kind === "kmb") {
  const currentReport = await readJson<KmbRuntimeMonitorReport>(currentPath);
  if (
    currentReport &&
    currentReport.monitor !== "KMB duplicate ETA events unresolved by runtime pattern resolution"
  ) {
    throw new Error("Current KMB report has an unexpected monitor identity");
  }
  const identity = {
    runId,
    runUrl,
    generatedAt: currentReport?.generatedAt ?? now.toISOString(),
  };
  const current = buildKmbWeeklyRun(currentReport, identity, outcome);
  const stored = await readJson<KmbWeeklyReport>(previousPath);
  const previous = isKmbWeeklyReport(stored) ? stored : null;
  json = buildKmbWeeklyReport(previous, current, now);
  markdown = renderKmbWeeklySummary(json);
} else if (kind === "citybus") {
  const current = await readJson<CitybusRunResult>(currentPath);
  if (!current) throw new Error(`Current Citybus run result is missing at ${currentPath}`);
  if (current.schemaVersion !== 1 || current.kind !== "citybus-pattern-monitor") {
    throw new Error("Current Citybus run result has an unsupported shape");
  }
  const stored = await readJson<CitybusWeeklyReport>(previousPath);
  const previous =
    stored?.schemaVersion === 1 && stored.kind === "citybus-pattern-monitor-weekly" ? stored : null;
  json = buildCitybusWeeklyReport(previous, current, now);
  markdown = renderCitybusWeeklySummary(json);
} else {
  throw new Error(`Unknown weekly report kind: ${kind}`);
}

await mkdir(dirname(output), { recursive: true });
await Promise.all([
  writeFile(output, `${JSON.stringify(json)}\n`),
  writeFile(markdownPath, markdown),
]);
console.log(markdown);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}
