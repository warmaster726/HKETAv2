import { ctbUrls, expandRouteRow, parseCtbStopEta } from "../../../packages/core/src/index.js";
import {
  ctbRuntimeDuplicateTargets,
  findCtbRuntimeUnresolvedDuplicates,
} from "../../../packages/core/src/ctbRuntimeDuplicates.js";
import type { Arrival, RawRouteRow } from "../../../packages/core/src/index.js";
import type { CtbRuntimeCoverageLimit } from "../../../packages/core/src/ctbRuntimeDuplicates.js";

const REQUEST_INTERVAL_MS = 250;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 4;
export const CTB_RUNTIME_SCAN_TIMEOUT_MS = 10 * 60_000;
const SCAN_DEADLINE_ERROR = "Citybus runtime scan deadline exceeded";

export interface CtbRuntimeMonitorEnv {
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
}

export interface CtbRuntimeMonitorOptions {
  shard?: number;
  shards?: number;
}

export interface CtbRuntimeMonitorReport {
  monitor: "Citybus duplicate ETA events unresolved by runtime pattern resolution";
  /** Complete means every query in this shard succeeded, not that every Citybus bound was scanned. */
  status: "complete" | "partial";
  generatedAt: string;
  routeIndexGeneratedAt: string | null;
  upstreamGeneratedAt: { earliest: string | null; latest: string | null };
  shard: number;
  shards: number;
  availableBounds: number;
  targetBounds: number;
  targetStopRouteQueries: number;
  /** Failed includes skipped; skipped is the subset not attempted before the scan deadline. */
  etaQueries: { succeeded: number; failed: number; empty: number; skipped: number };
  returnedEtaRows: number;
  timedEtaRows: number;
  etaRowsWithoutSeq: number;
  groupedArrivals: number;
  unresolvedDuplicateCount: number;
  gtfsOverlapCount: number;
  truncatedEvents: boolean;
  coverageLimits: CtbRuntimeCoverageLimit[];
  events: ReturnType<typeof findCtbRuntimeUnresolvedDuplicates>;
  failures: string[];
}

interface RouteIndexAsset {
  generatedAt?: string;
  routes?: RawRouteRow[];
}

interface ApiPayload {
  data?: unknown;
  generated_timestamp?: string;
}

async function readRouteIndex(
  env: CtbRuntimeMonitorEnv,
): Promise<{ generatedAt: string | null; rawRoutes: RawRouteRow[] }> {
  if (!env.ASSETS)
    throw new Error("Worker ASSETS binding is required for the Citybus runtime monitor");
  const response = await env.ASSETS.fetch(
    new Request(new URL("/data/routes.index.json", "https://hketa-monitor-assets.invalid")),
  );
  if (!response.ok) throw new Error(`route index asset returned HTTP ${response.status}`);
  const payload = (await response.json()) as RouteIndexAsset;
  if (!Array.isArray(payload.routes) || payload.routes.length === 0) {
    throw new Error("route index asset has no routes");
  }
  return {
    generatedAt: typeof payload.generatedAt === "string" ? payload.generatedAt : null,
    rawRoutes: payload.routes,
  };
}

/** Run the production resolver over actual live Citybus stop/route ETA observations. */
export async function runCtbRuntimeDuplicateMonitor(
  env: CtbRuntimeMonitorEnv,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
  options: CtbRuntimeMonitorOptions = {},
): Promise<CtbRuntimeMonitorReport> {
  const { generatedAt: routeIndexGeneratedAt, rawRoutes } = await readRouteIndex(env);
  const catalogue = rawRoutes.map(expandRouteRow);
  const targets = ctbRuntimeDuplicateTargets(rawRoutes, options.shard ?? 0, options.shards ?? 1);
  const failures: string[] = targets.coverageLimits
    .filter((limit) => limit.status === "partial")
    .map((limit) => `${limit.bound}: ${limit.reason}`);
  const scanDeadline = now() + CTB_RUNTIME_SCAN_TIMEOUT_MS;

  let nextRequestAt = 0;
  let queue = Promise.resolve();
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  async function rateLimit(): Promise<void> {
    let release!: () => void;
    const previous = queue;
    queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    const current = now();
    if (nextRequestAt > current) await sleep(nextRequestAt - current);
    nextRequestAt = now() + REQUEST_INTERVAL_MS;
    release();
  }

  async function getJson(url: string): Promise<ApiPayload> {
    let last: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (now() >= scanDeadline) throw new Error(SCAN_DEADLINE_ERROR);
      await rateLimit();
      if (now() >= scanDeadline) throw new Error(SCAN_DEADLINE_ERROR);
      let response: Response;
      try {
        response = await fetcher(url, {
          headers: {
            accept: "application/json",
            "user-agent": "HKETAv2-CTB-runtime-duplicate-monitor/1.0",
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        last = error;
        if (attempt < MAX_ATTEMPTS - 1) {
          await sleep(Math.min(8_000, 750 * 2 ** attempt));
          continue;
        }
        break;
      }
      if (response.status === 429 || response.status >= 500) {
        last = new Error(`HTTP ${response.status}`);
        if (attempt < MAX_ATTEMPTS - 1) {
          await sleep(Math.min(8_000, 750 * 2 ** attempt));
          continue;
        }
        break;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as ApiPayload;
      if (!Array.isArray(payload.data)) throw new Error("response has no data array");
      return payload;
    }
    throw last;
  }

  async function pool<T, R>(
    items: T[],
    concurrency: number,
    task: (item: T) => Promise<R>,
  ): Promise<Array<{ ok: true; value: R } | { ok: false; error: string }>> {
    const result = new Array<{ ok: true; value: R } | { ok: false; error: string }>(items.length);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (true) {
          const index = next++;
          if (index >= items.length) return;
          try {
            result[index] = { ok: true, value: await task(items[index]!) };
          } catch (error) {
            result[index] = { ok: false, error: String(error) };
          }
        }
      }),
    );
    return result;
  }

  const etaResults = await pool(targets.queries, 4, async (target) => {
    const payload = await getJson(ctbUrls.eta(target.stopId, target.route));
    const rows = parseCtbStopEta(payload, target.stopId, target.route).filter(
      (arrival) =>
        arrival.service.kind === "ctb" &&
        arrival.service.route === target.route &&
        target.directions.includes(arrival.service.direction),
    );
    return { target, payload, rows };
  });

  const arrivals: Arrival[] = [];
  const generatedTimes: string[] = [];
  let returnedEtaRows = 0;
  let timedEtaRows = 0;
  let etaRowsWithoutSeq = 0;
  let emptyEtaQueries = 0;
  let skippedEtaQueries = 0;
  for (let index = 0; index < etaResults.length; index++) {
    const result = etaResults[index]!;
    const target = targets.queries[index]!;
    if (result.ok === false) {
      if (result.error.includes(SCAN_DEADLINE_ERROR)) skippedEtaQueries++;
      failures.push(
        `eta ${target.route}/${target.stopId}/${target.directions.join("+")}: ${result.error}`,
      );
      continue;
    }
    const { payload, rows } = result.value;
    if (payload.generated_timestamp) generatedTimes.push(payload.generated_timestamp);
    if (!rows.length) emptyEtaQueries++;
    returnedEtaRows += rows.length;
    for (const row of rows) {
      if (row.etaIso) timedEtaRows++;
      if (row.seq === null) etaRowsWithoutSeq++;
      arrivals.push(row);
    }
  }

  const events = findCtbRuntimeUnresolvedDuplicates(arrivals, catalogue);
  const timestamps = generatedTimes.map((value) => Date.parse(value)).filter(Number.isFinite);
  return {
    monitor: "Citybus duplicate ETA events unresolved by runtime pattern resolution",
    status: failures.length ? "partial" : "complete",
    generatedAt: new Date(now()).toISOString(),
    routeIndexGeneratedAt,
    upstreamGeneratedAt: {
      earliest: timestamps.length ? new Date(Math.min(...timestamps)).toISOString() : null,
      latest: timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null,
    },
    shard: targets.shard,
    shards: targets.shards,
    availableBounds: targets.availableBounds,
    targetBounds: targets.targetBounds.length,
    targetStopRouteQueries: targets.queries.length,
    etaQueries: {
      succeeded: etaResults.filter((result) => result.ok).length,
      failed: etaResults.filter((result) => !result.ok).length,
      empty: emptyEtaQueries,
      skipped: skippedEtaQueries,
    },
    returnedEtaRows,
    timedEtaRows,
    etaRowsWithoutSeq,
    groupedArrivals: arrivals.length,
    unresolvedDuplicateCount: events.length,
    gtfsOverlapCount: events.filter((event) => event.gtfsOverlap).length,
    truncatedEvents: false,
    coverageLimits: targets.coverageLimits,
    events,
    failures,
  };
}
