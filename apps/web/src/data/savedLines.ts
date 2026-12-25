import {samePlace} from "@hkbus/domain";
import {useMemo} from "react";
import {useQueries, useQueryClient, type QueryClient, type UseQueryResult} from "@tanstack/react-query";
import {CTB_BATCH_CONCURRENCY, CTB_MAX_ROUTES, UPSTREAM_TIMEOUT_MS, serviceKey, type Pin, type RouteEntry, type ServiceRef, type StopRef} from "@hkbus/core";
import {getJson} from "../api.js";
import {fetchLineAtStop, groupDuplicateEtaAmbiguities, type LineGroup} from "./lines.js";
import type {StopIndex} from "./stopIndex.js";

export interface SavedFeed { lines: LineGroup[]; failedRoutes: string[] }
export class SavedFeedTimeout extends Error {
  constructor() { super("Saved arrival request timed out"); this.name = "SavedFeedTimeout"; }
}
export class SavedPartialError extends Error {
  constructor(readonly data: SavedFeed) { super("Saved arrival feed is incomplete"); this.name = "SavedPartialError"; }
}

/** Feed identity only; stored pins, service variants and their display identities stay intact. */
export function savedNativeStop(stop: StopRef): StopRef {
  return {operator: stop.operator === "LWB" ? "KMB" : stop.operator, stopId: stop.stopId};
}
export function savedStopKey(stop: StopRef) {
  const native = savedNativeStop(stop);
  return ["saved-stop-lines", native.operator, native.stopId] as const;
}
export function uniqueSavedStops(pins: readonly Pin[]): StopRef[] {
  return [...new Map(pins.map(pin => [JSON.stringify(savedStopKey(pin.stop)), savedNativeStop(pin.stop)])).values()];
}
export function savedFeedTimeoutMs(stop: StopRef, index: StopIndex): number {
  if (stop.operator !== "CTB") return 15_000;
  const routes = new Set((index.ctbStopRoutes[stop.stopId] ?? []).map(pair => pair.route));
  return Math.max(15_000, Math.ceil(Math.min(routes.size, CTB_MAX_ROUTES) / CTB_BATCH_CONCURRENCY) * UPSTREAM_TIMEOUT_MS + 5_000);
}

/** Saved-board-only deadline/partial detection. Other callers keep the original transport. */
export async function fetchSavedFeed(stop: StopRef, index: StopIndex, signal: AbortSignal, recovering = false): Promise<SavedFeed> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener("abort", cancel, {once: true});
  const timer = setTimeout(() => controller.abort(new SavedFeedTimeout()), savedFeedTimeoutMs(stop, index));
  const failedRoutes = new Set<string>();
  const read: typeof getJson = async <T>(url: string, abort?: AbortSignal): Promise<T> => {
    // A failed Citybus batch may be cached for 20 seconds. Recovery gets another batch
    // without changing the stop/routes or the Worker's behaviour for any other view.
    const target = recovering && stop.operator === "CTB" ? `${url}${url.includes("?") ? "&" : "?"}saved_retry=${Date.now()}` : url;
    const payload = await getJson<T>(target, abort);
    if (stop.operator === "CTB") {
      const batch = payload as {data?: unknown; failures?: unknown} | null;
      if (Array.isArray(batch?.failures)) for (const failure of batch.failures) {
        if (typeof failure === "string") failedRoutes.add(failure.split(":")[0]!);
      }
      if (!Array.isArray(batch?.data)) for (const pair of index.ctbStopRoutes[stop.stopId] ?? []) failedRoutes.add(pair.route);
    }
    return payload;
  };
  let onAbort!: () => void;
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener("abort", onAbort, {once: true});
  });
  try {
    const lines = await Promise.race([fetchLineAtStop(stop, index, controller.signal, read), interrupted]);
    signal.throwIfAborted();
    const data = {lines, failedRoutes: [...failedRoutes]};
    if (data.failedRoutes.length) throw new SavedPartialError(data);
    return data;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    controller.signal.removeEventListener("abort", onAbort);
  }
}

/** One bounded retry/poll lifecycle per unique native saved pole, not per saved row. */
export function savedStopOptions(client: QueryClient, stop: StopRef, index: StopIndex | undefined) {
  const key = savedStopKey(stop);
  return {
    queryKey: key,
    enabled: Boolean(index),
    queryFn: async ({signal}: {signal: AbortSignal}): Promise<SavedFeed> => {
      if (!index) throw new Error("Saved stop directory is not ready");
      const state = client.getQueryState<SavedFeed>(key);
      const recovering = Boolean(state?.fetchFailureCount || state?.error || state?.data?.failedRoutes.length);
      try { return await fetchSavedFeed(stop, index, signal, recovering); }
      catch (error) {
        signal.throwIfAborted();
        if (error instanceof SavedPartialError) client.setQueryData<SavedFeed>(key, error.data);
        throw error;
      }
    },
    retry: 2,
    retryDelay: (attempt: number) => Math.min(1000 * 2 ** attempt, 5000),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  };
}

function savedServiceKey(service: ServiceRef): string {
  return serviceKey(service.kind === "kmb" && service.operator === "LWB" ? {...service, operator: "KMB"} : service);
}

/*
 * `useSavedLines` maps every pin, and pins at one stop share the same feed array. Grouping is
 * pure but not free, so cache it per feed/catalogue pair instead of repeating it per pin.
 */
const groupedLinesCache = new WeakMap<readonly LineGroup[], {routes: readonly RouteEntry[]; lines: LineGroup[]}>();
function groupedLinesFor(lines: readonly LineGroup[] | undefined, routes: readonly RouteEntry[]): readonly LineGroup[] | undefined {
  if (!lines || !routes.length) return lines;
  const cached = groupedLinesCache.get(lines);
  if (cached?.routes === routes) return cached.lines;
  const grouped = groupDuplicateEtaAmbiguities(lines, routes);
  groupedLinesCache.set(lines, {routes, lines: grouped});
  return grouped;
}

export function savedLineState(pin: Pin, query: Pick<UseQueryResult<SavedFeed>, "data" | "isPending" | "isError" | "failureReason" | "error"> | undefined, directoryReady: boolean, directoryFailed = false, routes: readonly RouteEntry[] = []) {
  const partial = (query?.failureReason ?? query?.error) instanceof SavedPartialError;
  const route = pin.service.kind === "gmb" ? pin.service.routeCode : pin.service.route;
  const failedRoute = Boolean(route && query?.data?.failedRoutes.includes(route));
  /*
   * The saved board must see the same duplicate groups as the stop board. Without this, a
   * copied KMB/CTB ETA would look like one natively-resolved row here while the stop screen
   * correctly kept it ambiguous, and the two boards would disagree about the entries.
   */
  const lines = query?.data?.lines;
  const grouped = groupedLinesFor(lines, routes);
  /*
   * One row per line and direction now carries every pattern of that direction, so the row a
   * pin belongs to is found by its departures, not by the destination the row happens to print
   * (which is the next bus's, and may be another pattern's terminus). A pin's snapshot
   * destination therefore matches against any departure the row carries — its own or a
   * reconciled alternative's — never against the heading alone.
   */
  const pinService = savedServiceKey(pin.service);
  const observationsOf = (line: NonNullable<typeof grouped>[number]) =>
    (line.arrivals ?? []).flatMap(arrival => arrival.alternatives?.length ? [...arrival.alternatives] : [arrival]);
  return {
    line: grouped?.find(line => {
      const observations = observationsOf(line);
      const serviceMatches = savedServiceKey(line.service) === pinService ||
        observations.some(candidate => savedServiceKey(candidate.service) === pinService);
      if (!serviceMatches) return false;
      if (!pin.destination) return true;
      return samePlace(line.destination, pin.destination) ||
        observations.some(candidate => samePlace(candidate.destination, pin.destination));
    }) ?? null,
    loading: !directoryFailed && (!directoryReady || !query || query.isPending),
    error: directoryFailed || failedRoute || Boolean(!partial && (query?.isError || query?.failureReason)),
  };
}

export function useSavedLines(pins: readonly Pin[], index: StopIndex | undefined, directoryFailed = false, routes: readonly RouteEntry[] = []) {
  const client = useQueryClient();
  const stops = useMemo(() => uniqueSavedStops(pins), [pins]);
  const queries = useQueries({queries: stops.map(stop => savedStopOptions(client, stop, index))});
  const byStop = new Map(stops.map((stop, i) => [JSON.stringify(savedStopKey(stop)), queries[i]!]));
  return pins.map(pin => savedLineState(pin, byStop.get(JSON.stringify(savedStopKey(pin.stop))), Boolean(index), directoryFailed, routes));
}
