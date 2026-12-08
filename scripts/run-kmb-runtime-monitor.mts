#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runKmbRuntimeDuplicateMonitor } from "../workers/api/src/kmbRuntimeMonitor.ts";
import type { KmbRuntimeMonitorEnv } from "../workers/api/src/kmbRuntimeMonitor.ts";
import { summarizeKmbUnresolvedPatterns } from "./lib/kmb-unresolved-summary.mts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const outputOption = args.indexOf("--output");
const output =
  outputOption >= 0
    ? args[outputOption + 1]
    : join(process.env.RUNNER_TEMP ?? "/tmp", "kmb-final-unresolved-patterns.json");
if (!output) throw new Error("--output requires a file path");

// In Workers, the monitor reads this same built asset through ASSETS. In Actions, serve the
// committed source snapshot through a tiny in-memory binding; the resolver and live KMB scan
// remain exactly the same implementation.
const routeIndex = readFileSync(join(ROOT, "data/routes.index.json"), "utf8");
const env: KmbRuntimeMonitorEnv = {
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

const report = await runKmbRuntimeDuplicateMonitor(env);
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
const summary = summarizeKmbUnresolvedPatterns(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(
  JSON.stringify(
    {
      monitor: report.monitor,
      status: report.status,
      targetRouteTypes: report.targetRouteTypes,
      targetBounds: report.targetBounds,
      unresolvedDuplicateCount: report.unresolvedDuplicateCount,
      gtfsOverlapCount: report.gtfsOverlapCount,
      eventsWithoutGtfsOverlap: report.events.filter((event) => !event.gtfsOverlap).length,
      failures: report.failures.length,
      output,
    },
    null,
    2,
  ),
);
if (report.status !== "complete") process.exitCode = 1;
