#!/usr/bin/env node
/** Convert the Citybus monitor's step outcomes into one structured per-run result. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  buildCitybusRuntimeRun,
  type CitybusCheckResult,
  type CitybusRunResult,
} from "./lib/monitor-weekly.mts";
import type { CtbRuntimeMonitorReport } from "../workers/api/src/ctbRuntimeMonitor.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const checksPath = required("CHECKS_FILE");
const checks: CitybusCheckResult[] = [];
if (existsSync(checksPath)) {
  const lines = readFileSync(checksPath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  for (const line of lines) {
    const value = JSON.parse(line) as Partial<CitybusCheckResult>;
    if (
      typeof value.label !== "string" ||
      typeof value.outcome !== "string" ||
      !Number.isInteger(value.exitCode)
    ) {
      throw new Error(`Invalid Citybus check result: ${line}`);
    }
    checks.push({ label: value.label, outcome: value.outcome, exitCode: value.exitCode! });
  }
}

let runtimeReport: CtbRuntimeMonitorReport | null = null;
const runtimePath = process.env.RUNTIME_REPORT;
if (runtimePath && existsSync(runtimePath)) {
  runtimeReport = JSON.parse(readFileSync(runtimePath, "utf8")) as CtbRuntimeMonitorReport;
  if (
    runtimeReport.monitor !==
      "Citybus duplicate ETA events unresolved by runtime pattern resolution" ||
    !Array.isArray(runtimeReport.events) ||
    !Array.isArray(runtimeReport.failures)
  ) {
    throw new Error("Citybus runtime report has an unexpected shape");
  }
}

const outcome = process.env.MONITOR_OUTCOME ?? "unknown";
const evaluated = outcome === "success" || outcome === "failure";
const failed =
  process.env.FAILED === "true" || process.env.JOB_STATUS === "failure" || outcome === "failure";
const result: CitybusRunResult = {
  schemaVersion: 1,
  kind: "citybus-pattern-monitor",
  runId: required("RUN_ID"),
  runUrl: required("RUN_URL"),
  generatedAt: new Date().toISOString(),
  revision: process.env.REVISION ?? "",
  evaluated,
  failed,
  outcome,
  simulatedFailure: process.env.SIMULATE_FAILURE === "true",
  checks,
  runtime: buildCitybusRuntimeRun(runtimeReport, process.env.RUNTIME_OUTCOME ?? "unknown"),
};
writeFileSync(required("RESULT_OUTPUT"), `${JSON.stringify(result, null, 2)}\n`);
