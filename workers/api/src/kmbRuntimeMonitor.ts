import {
  expandRouteRow,
  names,
  parseKmbRouteEta,
  parseKmbRouteStop,
  kmbUrls,
} from "../../../packages/core/src/index.js";
import {
  findKmbRuntimeUnresolvedDuplicates,
  kmbGtfsOverlapTargets,
} from "../../../packages/core/src/kmbRuntimeDuplicates.js";
import type { Arrival, RawRouteRow, RouteEntry } from "../../../packages/core/src/index.js";

const REQUEST_INTERVAL_MS = 220;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 4;

export interface KmbRuntimeMonitorEnv {
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  /** Optional alert destination; must be an HTTPS webhook. */
  KMB_RUNTIME_MONITOR_WEBHOOK_URL?: string;
}

export interface KmbRuntimeMonitorReport {
  monitor: "KMB duplicate ETA events unresolved by runtime pattern resolution";
  status: "complete" | "partial";
  generatedAt: string;
  routeIndexGeneratedAt: string | null;
  upstreamGeneratedAt: { earliest: string | null; latest: string | null };
  targetRouteTypes: number;
  targetBounds: number;
  routeEtaQueries: { succeeded: number; failed: number };
  routeStopFallbackQueries: { succeeded: number; failed: number };
  returnedEtaRows: number;
  unmappedEtaRows: number;
  groupedArrivals: number;
  unresolvedDuplicateCount: number;
  gtfsOverlapCount: number;
  truncatedEvents: boolean;
  events: ReturnType<typeof findKmbRuntimeUnresolvedDuplicates>;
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
interface StopFallback {
  route: string;
  direction: "O" | "I";
  serviceType: number;
}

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
  const calls = new Map<number, string>();
  for (const sequence of sequences) {
    const stopIds = profiles
      .map((profile) => profile.calls?.find((call) => call.sequence === sequence)?.stopId)
      .filter((id): id is string => Boolean(id));
    if (stopIds.length === profiles.length && new Set(stopIds).size === 1)
      calls.set(sequence, stopIds[0]!);
  }
  return calls.size ? calls : null;
}

function serviceTypeKey(route: string, direction: string, serviceType: number): string {
  return `${route}:${direction}:${serviceType}`;
}

async function readRouteIndex(
  env: KmbRuntimeMonitorEnv,
): Promise<{ generatedAt: string | null; rawRoutes: RawRouteRow[] }> {
  if (!env.ASSETS) throw new Error("Worker ASSETS binding is required for the KMB runtime monitor");
  const url = new URL("/data/routes.index.json", "https://hketa-monitor-assets.invalid");
  const response = await env.ASSETS.fetch(new Request(url));
  if (!response.ok) throw new Error(`route index asset returned HTTP ${response.status}`);
  const payload = (await response.json()) as RouteIndexAsset;
  if (!Array.isArray(payload.routes) || payload.routes.length === 0)
    throw new Error("route index asset has no routes");
  return {
    generatedAt: typeof payload.generatedAt === "string" ? payload.generatedAt : null,
    rawRoutes: payload.routes,
  };
}

/** Runs the same runtime resolver over a complete live KMB duplicate-ETA scan. */
export async function runKmbRuntimeDuplicateMonitor(
  env: KmbRuntimeMonitorEnv,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<KmbRuntimeMonitorReport> {
  const { generatedAt: routeIndexGeneratedAt, rawRoutes } = await readRouteIndex(env);
  const catalogue = rawRoutes.map(expandRouteRow);
  const targets = kmbGtfsOverlapTargets(rawRoutes);
  const targetBoundSet = new Set(targets.multiPatternBounds);
  const targetTypes = new Set(
    targets.routeTypes.map((target) => `${target.route}:${target.serviceType}`),
  );
  const entries = catalogue.filter(
    (entry) =>
      entry.operator === "KMB" &&
      targetBoundSet.has(`${entry.code}:${entry.direction}`) &&
      targetTypes.has(`${entry.code}:${entry.serviceType ?? 1}`),
  );
  const entryByKey = new Map(
    entries.map((entry) => [
      serviceTypeKey(entry.code, entry.direction, entry.serviceType ?? 1),
      entry,
    ]),
  );
  const callMaps = new Map<string, Map<number, string>>();
  const fallbackPatterns: StopFallback[] = [];
  for (const entry of entries) {
    const key = serviceTypeKey(entry.code, entry.direction, entry.serviceType ?? 1);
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
      await rateLimit();
      try {
        const response = await fetcher(url, {
          headers: {
            accept: "application/json",
            "user-agent": "HKETAv2-KMB-runtime-duplicate-monitor/1.0",
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.status === 429 || response.status >= 500) {
          last = new Error(`HTTP ${response.status}`);
          await sleep(Math.min(8_000, 750 * 2 ** attempt));
          continue;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as ApiPayload;
        if (!Array.isArray(payload.data)) throw new Error("response has no data array");
        return payload;
      } catch (error) {
        last = error;
        if (attempt < MAX_ATTEMPTS - 1) await sleep(Math.min(8_000, 750 * 2 ** attempt));
      }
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

  const failures: string[] = [];
  const fallbackResults = await pool(fallbackPatterns, 6, async (pattern) => {
    const url = kmbUrls.routeStop(
      pattern.route,
      pattern.direction === "O" ? "outbound" : "inbound",
      pattern.serviceType,
    );
    const payload = await getJson(url);
    const calls = new Map<number, string>();
    for (const call of parseKmbRouteStop(payload)) {
      if (
        call.route === pattern.route &&
        call.direction === pattern.direction &&
        call.serviceType === pattern.serviceType
      )
        calls.set(call.seq, call.stopId);
    }
    return { pattern, calls };
  });
  for (let i = 0; i < fallbackResults.length; i++) {
    const result = fallbackResults[i]!;
    if (result.ok === false) {
      const pattern = fallbackPatterns[i]!;
      failures.push(
        `route-stop ${pattern.route}/${pattern.direction}/${pattern.serviceType}: ${result.error}`,
      );
      continue;
    }
    const { pattern, calls } = result.value;
    callMaps.set(serviceTypeKey(pattern.route, pattern.direction, pattern.serviceType), calls);
  }

  const etaResults = await pool(targets.routeTypes, 6, async (target) => ({
    target,
    payload: await getJson(kmbUrls.routeEta(target.route, target.serviceType)),
  }));
  const arrivals: Arrival[] = [];
  const generatedTimes: string[] = [];
  let returnedEtaRows = 0;
  let unmappedEtaRows = 0;
  for (let i = 0; i < etaResults.length; i++) {
    const result = etaResults[i]!;
    const target = targets.routeTypes[i]!;
    if (result.ok === false) {
      failures.push(`route-eta ${target.route}/${target.serviceType}: ${result.error}`);
      continue;
    }
    const { payload } = result.value;
    if (payload.generated_timestamp) generatedTimes.push(payload.generated_timestamp);
    const kmbOnly = {
      ...payload,
      data: (payload.data as Array<Record<string, unknown>>).filter(
        (row) =>
          row.co === "KMB" &&
          row.route === target.route &&
          Number(row.service_type) === target.serviceType,
      ),
    };
    let rows;
    try {
      rows = parseKmbRouteEta(kmbOnly);
    } catch (error) {
      failures.push(`route-eta ${target.route}/${target.serviceType} parse: ${String(error)}`);
      continue;
    }
    for (const row of rows) {
      if (
        row.serviceType !== target.serviceType ||
        !targetBoundSet.has(`${target.route}:${row.direction}`)
      )
        continue;
      returnedEtaRows++;
      const stopId = callMaps
        .get(serviceTypeKey(target.route, row.direction, row.serviceType))
        ?.get(row.seq);
      if (!stopId) {
        unmappedEtaRows++;
        continue;
      }
      const entry = entryByKey.get(serviceTypeKey(target.route, row.direction, row.serviceType));
      arrivals.push({
        service: {
          kind: "kmb",
          operator: "KMB",
          route: target.route,
          direction: row.direction,
          serviceType: row.serviceType,
        },
        stop: { operator: "KMB", stopId },
        etaSeq: 1,
        etaIso: row.etaIso,
        destination: entry?.destination ?? names("", "", null),
        remark: null,
        state: row.state,
        seq: row.seq,
        dataTimestamp: null,
      });
    }
  }

  const events = findKmbRuntimeUnresolvedDuplicates(arrivals, catalogue);
  const timestamps = generatedTimes.map((value) => Date.parse(value)).filter(Number.isFinite);
  return {
    monitor: "KMB duplicate ETA events unresolved by runtime pattern resolution",
    status: failures.length ? "partial" : "complete",
    generatedAt: new Date(now()).toISOString(),
    routeIndexGeneratedAt,
    upstreamGeneratedAt: {
      earliest: timestamps.length ? new Date(Math.min(...timestamps)).toISOString() : null,
      latest: timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null,
    },
    targetRouteTypes: targets.routeTypes.length,
    targetBounds: targets.multiPatternBounds.length,
    routeEtaQueries: {
      succeeded: etaResults.filter((result) => result.ok).length,
      failed: etaResults.filter((result) => !result.ok).length,
    },
    routeStopFallbackQueries: {
      succeeded: fallbackResults.filter((result) => result.ok).length,
      failed: fallbackResults.filter((result) => !result.ok).length,
    },
    returnedEtaRows,
    unmappedEtaRows,
    groupedArrivals: arrivals.length,
    unresolvedDuplicateCount: events.length,
    gtfsOverlapCount: events.filter((event) => event.gtfsOverlap).length,
    truncatedEvents: false,
    events,
    failures,
  };
}

export async function notifyKmbRuntimeMonitor(
  report: KmbRuntimeMonitorReport,
  webhookUrl: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!webhookUrl) return;
  const url = new URL(webhookUrl);
  if (url.protocol !== "https:") throw new Error("KMB monitor webhook URL must use HTTPS");
  if (report.unresolvedDuplicateCount === 0 && report.status === "complete") return;
  const response = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report),
  });
  if (!response.ok) throw new Error(`KMB monitor webhook returned HTTP ${response.status}`);
}
