#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCtbRuntimeDuplicateMonitor } from "../workers/api/src/ctbRuntimeMonitor.ts";
import type { CtbRuntimeMonitorEnv } from "../workers/api/src/ctbRuntimeMonitor.ts";
import { summarizeCtbUnresolvedPatterns } from "./lib/ctb-unresolved-summary.mts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
function option(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
function integerOption(name: string, fallback: number): number {
  const raw = option(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value)) throw new Error(`${name} requires an integer`);
  return value;
}

const output =
  option("--output") ??
  join(process.env.RUNNER_TEMP ?? "/tmp", "ctb-final-unresolved-patterns.json");
const shard = integerOption("--shard", 0);
const shards = integerOption("--shards", 6);

// Actions serves the same committed route-index asset through an in-memory binding. The live
// Citybus queries and production resolver are the same implementation used by the Worker module.
const routeIndex = readFileSync(join(ROOT, "data/routes.index.json"), "utf8");
const env: CtbRuntimeMonitorEnv = {
  ASSETS: {
    fetch: async (request) => {
      if (new URL(request.url).pathname !== "/data/routes.index.json") {
        return new Response("not found", { status: 404 });
      }
      return new Response(routeIndex, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  },
};

const report = await runCtbRuntimeDuplicateMonitor(env, fetch, Date.now, { shard, shards });
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
const summary = summarizeCtbUnresolvedPatterns(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(
  JSON.stringify(
    {
      monitor: report.monitor,
      status: report.status,
      shard: report.shard,
      shards: report.shards,
      availableBounds: report.availableBounds,
      targetBounds: report.targetBounds,
      targetStopRouteQueries: report.targetStopRouteQueries,
      etaQueries: report.etaQueries,
      returnedEtaRows: report.returnedEtaRows,
      unresolvedDuplicateCount: report.unresolvedDuplicateCount,
      gtfsOverlapCount: report.gtfsOverlapCount,
      failures: report.failures.length,
      output,
    },
    null,
    2,
  ),
);
// Findings are diagnostic evidence, not a failed scan. Incomplete coverage is actionable.
if (report.status !== "complete") process.exitCode = 1;
