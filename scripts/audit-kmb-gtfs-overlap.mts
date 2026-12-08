#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expandRouteRow,
  names,
  type Arrival,
  type RawRouteRow,
  type RouteEntry,
} from "@hkbus/core";
import {
  findKmbGtfsOverlaps,
  kmbGtfsOverlapTargets,
  shardKmbGtfsOverlapTargets,
} from "./lib/kmb-gtfs-overlap.mts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const base = "https://data.etabus.gov.hk/v1/transport/kmb";
const args = process.argv.slice(2);
function option(name: string, fallback?: string): string | undefined {
  const index = args.indexOf(name);
  if (index >= 0) return args[index + 1];
  const inline = args.find((value) => value.startsWith(`${name}=`));
  return inline?.slice(name.length + 1) ?? fallback;
}
const allTargetsMode = args.includes("--all-targets");
const shardCount = Number(option("--shards", "6"));
const defaultShard = Math.floor(Date.now() / 3_600_000) % shardCount;
const shardIndex = Number(option("--shard", String(defaultShard)));
const output = option(
  "--output",
  join(process.env.RUNNER_TEMP ?? "/tmp", "kmb-gtfs-overlaps.json"),
)!;
if (
  !allTargetsMode &&
  (!Number.isInteger(shardCount) ||
    shardCount < 1 ||
    !Number.isInteger(shardIndex) ||
    shardIndex < 0 ||
    shardIndex >= shardCount)
) {
  throw new Error("Use --shard N --shards N, with 0 <= N < shards, or --all-targets.");
}

const rawRoutes = (
  JSON.parse(readFileSync(join(ROOT, "data/routes.index.json"), "utf8")) as {
    routes: RawRouteRow[];
  }
).routes;
const catalogue: RouteEntry[] = rawRoutes.map(expandRouteRow);
const gtfsMeta = JSON.parse(readFileSync(join(ROOT, "data/kmb-gtfs-schedules.json"), "utf8")) as {
  revisionDate: string;
};
const targets = kmbGtfsOverlapTargets(rawRoutes);
const shard = allTargetsMode
  ? { routeTypes: targets.routeTypes, multiPatternBounds: targets.multiPatternBounds }
  : shardKmbGtfsOverlapTargets(targets, shardIndex, shardCount);
const targetBoundSet = new Set(shard.multiPatternBounds);
const codeTypeSet = new Set(
  shard.routeTypes.map((target) => `${target.route}:${target.serviceType}`),
);
const entries = catalogue.filter(
  (entry) => entry.operator === "KMB" && codeTypeSet.has(`${entry.code}:${entry.serviceType ?? 1}`),
);
const entryByKey = new Map(
  entries.map((entry) => [`${entry.code}:${entry.direction}:${entry.serviceType ?? 1}`, entry]),
);
const callMaps = new Map<string, Map<number, string>>();
const fallbackPatterns: Array<{ route: string; direction: "O" | "I"; serviceType: number }> = [];
function profileCalls(entry: RouteEntry): Map<number, string> | null {
  const profiles = entry.gtfsSchedules?.length
    ? entry.gtfsSchedules
    : entry.gtfsSchedule
      ? [entry.gtfsSchedule]
      : [];
  if (!profiles.length) return null;
  const sequences = new Set(
    profiles.flatMap((profile) => (profile.calls ?? []).map((call) => call.sequence)),
  );
  const result = new Map<number, string>();
  for (const sequence of sequences) {
    const stopIds = profiles
      .map((profile) => profile.calls?.find((call) => call.sequence === sequence)?.stopId)
      .filter(Boolean);
    if (stopIds.length === profiles.length && new Set(stopIds).size === 1)
      result.set(sequence, stopIds[0]!);
  }
  return result.size ? result : null;
}
for (const entry of entries) {
  if (!targetBoundSet.has(`${entry.code}:${entry.direction}`)) continue;
  const key = `${entry.code}:${entry.direction}:${entry.serviceType ?? 1}`;
  const calls = profileCalls(entry);
  if (calls) callMaps.set(key, calls);
  else
    fallbackPatterns.push({
      route: entry.code,
      direction: entry.direction,
      serviceType: entry.serviceType ?? 1,
    });
}

let nextRequestAt = 0;
let throttleQueue = Promise.resolve();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function rateLimit() {
  let release!: () => void;
  const previous = throttleQueue;
  throttleQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  const now = Date.now();
  if (nextRequestAt > now) await sleep(nextRequestAt - now);
  nextRequestAt = Date.now() + 220;
  release();
}
async function getJson(url: string): Promise<any> {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    await rateLimit();
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "HKETAv2-KMB-GTFS-overlap-monitor/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 429 || response.status >= 500) {
        last = new Error(`HTTP ${response.status}`);
        await sleep(Math.min(8_000, 750 * 2 ** attempt));
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as { data?: unknown };
      if (!Array.isArray(payload.data)) throw new Error("response has no data array");
      return payload;
    } catch (error) {
      last = error;
      if (attempt < 3) await sleep(Math.min(8_000, 750 * 2 ** attempt));
    }
  }
  throw last;
}
async function pool<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>) {
  const results = new Array<{ ok: boolean; value?: R; error?: string }>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        try {
          results[index] = { ok: true, value: await task(items[index]!) };
        } catch (error) {
          results[index] = { ok: false, error: String(error) };
        }
      }
    }),
  );
  return results;
}
const failures: string[] = [];
const stopResults = await pool(fallbackPatterns, 6, async (pattern) => {
  const bound = pattern.direction === "O" ? "outbound" : "inbound";
  const url = `${base}/route-stop/${encodeURIComponent(pattern.route)}/${bound}/${pattern.serviceType}`;
  const payload = await getJson(url);
  const calls = new Map<number, string>();
  for (const row of payload.data as Array<{
    route: string;
    bound: string;
    service_type: string | number;
    seq: string | number;
    stop: string;
  }>) {
    if (
      row.route === pattern.route &&
      row.bound === pattern.direction &&
      Number(row.service_type) === pattern.serviceType
    )
      calls.set(Number(row.seq), row.stop);
  }
  return { pattern, calls };
});
for (const result of stopResults) {
  if (!result?.ok) {
    failures.push(
      `route-stop ${JSON.stringify(fallbackPatterns[stopResults.indexOf(result)])}: ${result?.error}`,
    );
    continue;
  }
  const { pattern, calls } = result.value!;
  callMaps.set(`${pattern.route}:${pattern.direction}:${pattern.serviceType}`, calls);
}

const rawArrivals: Arrival[] = [];
const fetchTimes: string[] = [];
let unmappedEtaRows = 0;
let returnedEtaRows = 0;
const etaResults = await pool(shard.routeTypes, 6, async (target) => {
  const payload = await getJson(
    `${base}/route-eta/${encodeURIComponent(target.route)}/${target.serviceType}`,
  );
  return {
    target,
    rows: payload.data as Array<Record<string, unknown>>,
    generatedAt: String(payload.generated_timestamp ?? ""),
  };
});
for (let i = 0; i < etaResults.length; i++) {
  const result = etaResults[i]!;
  const target = shard.routeTypes[i]!;
  if (!result.ok) {
    failures.push(`route-eta ${target.route}/${target.serviceType}: ${result.error}`);
    continue;
  }
  const { rows, generatedAt } = result.value!;
  if (generatedAt) fetchTimes.push(generatedAt);
  for (const row of rows) {
    if (
      row.co !== "KMB" ||
      row.route !== target.route ||
      Number(row.service_type) !== target.serviceType ||
      !row.eta
    )
      continue;
    const direction = row.dir;
    if (direction !== "O" && direction !== "I") continue;
    if (!targetBoundSet.has(`${target.route}:${direction}`)) continue;
    returnedEtaRows++;
    const serviceType = target.serviceType;
    const seq = Number(row.seq);
    const stopId = callMaps.get(`${target.route}:${direction}:${serviceType}`)?.get(seq);
    if (!stopId) {
      unmappedEtaRows++;
      continue;
    }
    const state = /scheduled/i.test(String(row.rmk_en ?? "")) ? "scheduled" : "live";
    rawArrivals.push({
      service: { kind: "kmb", operator: "KMB", route: target.route, direction, serviceType },
      stop: { operator: "KMB", stopId },
      etaSeq: Number(row.eta_seq) || 1,
      etaIso: String(row.eta),
      destination: names(
        String(row.dest_en ?? ""),
        String(row.dest_tc ?? ""),
        row.dest_sc ? String(row.dest_sc) : null,
      ),
      remark: row.rmk_en
        ? names(
            String(row.rmk_en),
            String(row.rmk_tc ?? ""),
            row.rmk_sc ? String(row.rmk_sc) : null,
          )
        : null,
      state,
      seq: Number.isInteger(seq) && seq > 0 ? seq : null,
      dataTimestamp: row.data_timestamp ? String(row.data_timestamp) : null,
    });
  }
}
const overlaps = findKmbGtfsOverlaps(rawArrivals, catalogue);
const byState = {
  scheduled: overlaps.filter((row) => row.state === "scheduled").length,
  live: overlaps.filter((row) => row.state === "live").length,
};
const countByBasis = Object.fromEntries(
  ["origin-window", "terminal-window", "stop-window", "route-envelope"].map((basis) => [
    basis,
    overlaps.filter((row) => row.basis === basis).length,
  ]),
);
const timeValues = fetchTimes.map((value) => Date.parse(value)).filter(Number.isFinite);
const report = {
  monitor: "KMB ETA events with at least two GTFS-supported service_type candidates",
  generatedAt: new Date().toISOString(),
  upstreamGeneratedAt: {
    earliest: timeValues.length ? new Date(Math.min(...timeValues)).toISOString() : null,
    latest: timeValues.length ? new Date(Math.max(...timeValues)).toISOString() : null,
  },
  gtfsRevision: gtfsMeta.revisionDate,
  scan: {
    mode: allTargetsMode ? "complete" : "shard",
    shardIndex: allTargetsMode ? null : shardIndex,
    shardCount: allTargetsMode ? 1 : shardCount,
    routeTypes: shard.routeTypes.length,
    routeCodes: [...new Set(shard.routeTypes.map((row) => row.route))].length,
    fullCatalogueRouteTypes: targets.routeTypes.length,
    fullCoverageEveryHours: allTargetsMode ? 1 : shardCount,
  },
  coverage: {
    routeEtaQueriesSucceeded: etaResults.filter((result) => result.ok).length,
    routeEtaQueriesFailed: etaResults.filter((result) => !result.ok).length,
    routeStopFallbackQueriesSucceeded: stopResults.filter((result) => result?.ok).length,
    routeStopFallbackQueriesFailed: stopResults.filter((result) => !result?.ok).length,
    returnedEtaRows,
    unmappedEtaRows,
    groupedArrivals: rawArrivals.length,
  },
  overlaps: { total: overlaps.length, byState, byBasis: countByBasis, events: overlaps },
  failures,
};
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    allTargetsMode
      ? "## KMB GTFS overlap monitor — complete target set"
      : "## KMB GTFS overlap monitor — shard " + (shardIndex + 1) + "/" + shardCount,
    "",
    `- Coverage: ${shard.routeTypes.length}/${targets.routeTypes.length} route/service-type targets in this run.`,

    `- Route ETA queries: ${report.coverage.routeEtaQueriesSucceeded}/${shard.routeTypes.length}; fallback route-stop queries: ${report.coverage.routeStopFallbackQueriesSucceeded}/${fallbackPatterns.length}.`,
    `- Mapped ETA rows: ${rawArrivals.length}; unmapped rows: ${unmappedEtaRows}.`,
    `- GTFS-supported overlap events: **${overlaps.length}** (${byState.live} live, ${byState.scheduled} scheduled).`,
    `- Evidence basis counts: ${Object.entries(countByBasis)
      .map(([basis, count]) => `${basis} ${count}`)
      .join("; ")}.`,
    "- This is a diagnostic only: an overlap is not proof of one physical bus and does not alter KMB resolution.",
  ];
  if (overlaps.length) {
    lines.push(
      "",
      "| Route | Bound | Stop | ETA | State | Supported service types | Basis |",
      "|---|---|---|---|---|---|---|",
    );
    for (const event of overlaps.slice(0, 30))
      lines.push(
        `| ${event.route} | ${event.direction} | ${event.stopId} | ${event.etaIso} | ${event.state} | ${event.gtfsSupportedServiceTypes.join(", ")} | ${event.basis} |`,
      );
    if (overlaps.length > 30)
      lines.push(
        "",
        `Showing 30 of ${overlaps.length}; see the uploaded JSON artifact for all events.`,
      );
  }
  if (failures.length)
    lines.push("", "**Endpoint failures**", ...failures.map((failure) => `- ${failure}`));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
}
console.log(
  JSON.stringify(
    {
      scan: report.scan,
      coverage: report.coverage,
      overlaps: { total: overlaps.length, byState, byBasis: countByBasis },
      failures: failures.length,
      output,
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
