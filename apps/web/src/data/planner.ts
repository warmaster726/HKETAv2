/**
 * The trip planner's data layer: which routes to look at, how to load their stop order, and how
 * to attach live waits. The search itself is `planJourneys` in `@hkbus/core`; this file only
 * gathers its inputs, so the rules about what is known and what is estimated stay in one place.
 *
 * Discovery is deliberately bounded. Every bus stop knows its routes, so routes through the two
 * ends are found from the stop directory. Minibus stops carry no route links, so minibus routes
 * are found from their published termini near each end; a minibus that only passes by is not
 * found. The UI says so.
 */
import {
  ALL_TRANSPORT,
  serviceDeparturesOn,
  boardingFare,
  busPattern,
  entryKey,
  gmbFlatFare,
  gmbStopFare,
  haversineMeters,
  mtrNodes,
  mtrPatterns,
  planJourneys,
  planJourneysArriveBy,
  rankJourneys,
  TRANSFER_WALK_M,
  transportKeyOf,
  type TransportFilter,
  type PlanNode,
  type PlanPattern,
  type PlanPoint,
  type PlanRanking,
  type PlannedJourney,
  type RouteEntry,
} from "@hkbus/core";
import type { Operator, ServiceRef } from "@hkbus/core";
import { gmbFareBook, stopFareBook } from "./stopIndex.js";
import { fetchRouteStops } from "./routes.js";
import { hongKongClockMin, hongKongDay, hongKongMinutesOfDay } from "./planner-time.js";
import { fetchLineAtStop, type LineGroup } from "./lines.js";
import type { RailStationIndex } from "./railTypes.js";
import type { StopIndex } from "./stopIndex.js";

/** How far from each end a route's stop or terminus may be. */
export const PLAN_ENDPOINT_RADIUS_M = 600;
/** Routes fetched per end: enough for a busy interchange, few enough to stay responsive. */
const MAX_ROUTES_PER_END = 40;
const FETCH_CONCURRENCY = 6;
/** Live waits are only checked for the journeys a rider is most likely to take. */
const LIVE_CHECK_JOURNEYS = 15;
const LIVE_CHECK_STOPS = 12;

/**
 * Walking-transfer radii tried in order when the normal radius cannot connect the two ends.
 * The first step is the default; later steps are only used if no vehicle journey exists at all,
 * so ordinary searches never offer needlessly long walks. The last steps reach beyond the
 * densest urban blocks, so a genuine gap between networks still yields a route.
 */
export const TRANSFER_WALK_STEPS_M = [TRANSFER_WALK_M, 800, 1200, 1600, 2400, 3200] as const;

/**
 * When the rider travels. `now` uses live predictions where the feeds have them. A chosen
 * departure or arrival deadline is a Hong Kong clock time, including one that has already passed
 * today (which means the next occurrence of that time). The clock is used for the displayed
 * times and for checking published weekday timetables; waits themselves stay estimates, because
 * a live prediction for now says nothing about a later vehicle.
 *
 * `offsetMin` is minutes from planning time. When it rolls past midnight, the search, the
 * published timetable and the displayed departure/arrival times all follow that next Hong Kong
 * day (`plan.baseMs` + journey offsets).
 */
export type PlanTiming =
  { kind: "now" } | { kind: "depart"; offsetMin: number } | { kind: "arrive"; offsetMin: number };

/** Whether a route entry's operator is switched on in the filter. */
export function entryAllowed(entry: RouteEntry, transport: TransportFilter): boolean {
  const key = transportKeyOf(entry.operator);
  return key !== null && transport.has(key);
}

export interface PlanProgress {
  done: number;
  total: number;
}

export interface TripPlan {
  /** Hong Kong millisecond timestamp that `journey.departMin` / `arriveMin` are measured from. */
  baseMs: number;
  journeys: PlannedJourney[];
  /** Display name for every node a journey touches, by node id. */
  nodeNames: Map<string, PlanNode["name"]>;
  /** Route entry behind each bus/minibus pattern, so the UI can show the operator's own names. */
  entryByPattern: Map<string, RouteEntry>;
  routesChecked: number;
  routesFailed: number;
  minibusRoutesChecked: number;
  /** True when at least one boarding wait came from a live prediction. */
  liveWaits: boolean;
  /** Walking-transfer radius (estimated street metres) that produced these journeys. */
  transferWalkM: number;
  /** Boarding stops whose live ETA was requested. */
  liveChecked: number;
  /** Of those, stops whose request failed, so their waits stay estimates rather than live. */
  liveFailed: number;
}

interface LoadedRoute {
  calls: PlanNode[];
}

/**
 * The boarding fare at each call of a route, by the rule the route and stop screens already
 * print (RouteView's `fareAt`). A minibus takes its own stop fare, then its flat fare. A
 * franchised bus takes its operator's fare table. A kerb the table does not price is unknown,
 * never the route's full fare, which would overcharge a rider who boards part-way.
 *
 * Read at plan time, not when the route is cached, so a route loaded before the fare books
 * arrived is still priced correctly.
 */
export function boardingFaresFor(
  entry: RouteEntry,
  stopIds: readonly string[],
): Record<string, number | null> {
  const book = stopFareBook();
  const gmb = gmbFareBook();
  const flat =
    entry.operator === "GMB" ? gmbFlatFare(gmb.flat, entry.routeId, entry.routeSeq) : null;
  const fares: Record<string, number | null> = {};
  for (const stopId of stopIds) {
    if (entry.operator === "GMB") {
      const mapped = gmbStopFare(gmb.byStop, entry.routeId, entry.routeSeq, stopId);
      fares[stopId] = mapped !== undefined ? mapped : flat;
    } else {
      fares[stopId] = boardingFare(
        book,
        entry.operator,
        entry.code,
        entry.direction,
        stopId,
        entry.routeId,
      );
    }
  }
  return fares;
}

const routeCache = new Map<string, Promise<LoadedRoute>>();

/** Route entries by `operator:code`, rebuilt once per catalogue. */
const byCodeCache = new WeakMap<readonly RouteEntry[], Map<string, RouteEntry[]>>();

function routesByCode(routes: readonly RouteEntry[]): Map<string, RouteEntry[]> {
  const cached = byCodeCache.get(routes);
  if (cached) return cached;
  const map = new Map<string, RouteEntry[]>();
  for (const entry of routes) {
    const key = `${entry.operator}:${entry.code}`;
    const list = map.get(key) ?? [];
    list.push(entry);
    map.set(key, list);
  }
  byCodeCache.set(routes, map);
  return map;
}

/** Routes with a stop or terminus near `point`, nearest first. */
export function candidateRoutes(
  point: PlanPoint,
  index: StopIndex,
  routes: readonly RouteEntry[],
  radiusM = PLAN_ENDPOINT_RADIUS_M,
  transport: TransportFilter = ALL_TRANSPORT,
): RouteEntry[] {
  const byCode = routesByCode(routes);
  const nearest = new Map<RouteEntry, number>();
  const note = (entry: RouteEntry, distanceM: number) => {
    const previous = nearest.get(entry);
    if (previous === undefined || distanceM < previous) nearest.set(entry, distanceM);
  };

  for (const stop of index.stops) {
    const distanceM = haversineMeters(point, stop);
    if (distanceM > radiusM) continue;
    const served = stop.pole?.routes;
    if (!served) continue;
    for (const key of Object.keys(served)) {
      for (const entry of byCode.get(key) ?? []) note(entry, distanceM);
    }
  }

  // Minibus stops carry no route links, but every route names its terminus stop.
  for (const entry of routes) {
    if (!entry.endCall) continue;
    const terminus = index.byKey.get(`${entry.operator}:${entry.endCall[0]}`);
    if (!terminus) continue;
    const distanceM = haversineMeters(point, terminus);
    if (distanceM <= radiusM) note(entry, distanceM);
  }

  // The filter applies before the per-end cap, so a switched-off operator cannot use up the cap.
  return [...nearest.entries()]
    .filter(([entry]) => entryAllowed(entry, transport))
    .sort((a, b) => a[1] - b[1])
    .slice(0, MAX_ROUTES_PER_END)
    .map(([entry]) => entry);
}

function loadRoute(
  entry: RouteEntry,
  index: StopIndex,
  origin: PlanPoint,
  signal?: AbortSignal,
): Promise<LoadedRoute> {
  const key = entryKey(entry);
  const cached = routeCache.get(key);
  if (cached) return cached;
  const promise = (async (): Promise<LoadedRoute> => {
    const { rows } = await fetchRouteStops(entry, index, origin, signal);
    const calls: PlanNode[] = rows.map((row) => ({
      id: `${row.stop.operator}:${row.stop.stopId}`,
      kind: "bus",
      lat: row.stop.lat,
      lng: row.stop.lng,
      name: { en: row.stop.name.en, tc: row.stop.name.tc || row.stop.name.en },
    }));
    return { calls };
  })();
  // A failed load must not be cached: the next search should try again.
  promise.catch(() => routeCache.delete(key));
  routeCache.set(key, promise);
  return promise;
}

/**
 * The published origin departures of a route on one Hong Kong day, in minutes after midnight.
 * Undefined when the route has no published timing, which is not the same as no service.
 */
export function departuresFor(
  entry: RouteEntry,
  day: { date: string; weekday: number },
): number[] | undefined {
  const schedules = entry.gtfsSchedules?.length
    ? entry.gtfsSchedules
    : entry.gtfsSchedule
      ? [entry.gtfsSchedule]
      : null;
  if (!schedules) return undefined;
  return serviceDeparturesOn(schedules, day.date, day.weekday);
}

/** The planner pattern for a loaded route, priced at each kerb. */
function patternFor(
  entry: RouteEntry,
  calls: PlanNode[],
  departuresMin: number[] | undefined,
): PlanPattern | null {
  const stopIds = calls.map((call) => call.id.slice(call.id.indexOf(":") + 1));
  const fares = boardingFaresFor(entry, stopIds);
  const fareAtStopHkd: Record<string, number | null> = {};
  calls.forEach((call, i) => {
    fareAtStopHkd[call.id] = fares[stopIds[i]!] ?? null;
  });
  const pattern = busPattern({
    id: entryKey(entry),
    mode: entry.operator === "GMB" ? "minibus" : "bus",
    operator: entry.operator,
    label: entry.code,
    destination: {
      en: entry.destination.en,
      tc: entry.destination.tc || entry.destination.en,
    },
    calls,
    fareHkd: entry.fare ?? null,
    fareAtStopHkd,
  });
  if (!pattern || departuresMin === undefined) return pattern;
  return { ...pattern, departuresMin };
}

async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  task: (item: T) => Promise<R>,
  onDone?: () => void,
): Promise<Array<PromiseSettledResult<R>>> {
  const results: Array<PromiseSettledResult<R>> = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const current = next++;
      try {
        results[current] = { status: "fulfilled", value: await task(items[current]!) };
      } catch (reason) {
        results[current] = { status: "rejected", reason };
      }
      onDone?.();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

export interface PlanTripInput {
  origin: PlanPoint;
  destination: PlanPoint;
  index: StopIndex;
  routes: readonly RouteEntry[];
  rail: RailStationIndex;
  ranking?: PlanRanking;
  timing?: PlanTiming;
  transport?: TransportFilter;
  signal?: AbortSignal;
  onProgress?: (progress: PlanProgress) => void;
}

/** Plan one trip: load the routes near both ends, add the MTR network, search, then check waits. */
export async function planTrip(input: PlanTripInput): Promise<TripPlan> {
  const { origin, destination, index, routes, rail, signal } = input;
  const transport = input.transport ?? ALL_TRANSPORT;
  const timing: PlanTiming = input.timing ?? { kind: "now" };

  const endpoint = [
    ...candidateRoutes(origin, index, routes, undefined, transport),
    ...candidateRoutes(destination, index, routes, undefined, transport),
  ];
  const unique = [...new Map(endpoint.map((entry) => [entryKey(entry), entry])).values()];

  // The chosen clock time may roll past midnight into the next Hong Kong day. Service hours,
  // published timetables and displayed times all follow that day's clock.
  const nowMs = Date.now();
  const targetClockMin =
    timing.kind === "now" ? hongKongClockMin(nowMs) : hongKongMinutesOfDay(nowMs) + timing.offsetMin;
  const dayShift = Math.floor(targetClockMin / 1440);
  const baseMs = nowMs + dayShift * 1440 * 60_000;
  const day = hongKongDay(baseMs);
  const clockBaseMin = hongKongClockMin(baseMs);

  let done = 0;
  const total = unique.length;
  input.onProgress?.({ done, total });
  const settled = await mapPool(
    unique,
    FETCH_CONCURRENCY,
    (entry) => loadRoute(entry, index, origin, signal),
    () => input.onProgress?.({ done: ++done, total }),
  );

  const nodes = new Map<string, PlanNode>();
  const patterns: PlanPattern[] = [];
  const entryByPattern = new Map<string, RouteEntry>();
  let routesFailed = 0;
  settled.forEach((result, i) => {
    if (result.status === "rejected") {
      routesFailed += 1;
      return;
    }
    const { calls } = result.value;
    for (const call of calls) nodes.set(call.id, call);
    const pattern = patternFor(unique[i]!, calls, departuresFor(unique[i]!, day));
    if (pattern) {
      patterns.push(pattern);
      entryByPattern.set(pattern.id, unique[i]!);
    }
  });

  // The MTR network is static and complete; only the station coordinates come from the index.
  const stations = new Map(
    rail.mtrStations.map((station) => [
      station.stationCode,
      { lat: station.lat, lng: station.lng, name: station.name },
    ]),
  );
  if (transport.has("mtr")) {
    for (const node of mtrNodes(stations)) nodes.set(node.id, node);
    patterns.push(...mtrPatterns(stations));
  }

  const nodeList = [...nodes.values()];
  // A past clock time is the next day's occurrence, so a chosen-time search must not start at
  // `now` (which would still offer today's last buses on a timetable for tomorrow).
  const startMin =
    timing.kind === "now" ? 0 : Math.max(0, dayShift * 1440 - hongKongMinutesOfDay(nowMs));
  const search = (current: PlanPattern[], transferWalkM: number) => {
    const common = {
      origin,
      destination,
      nodes: nodeList,
      patterns: current,
      transport,
      transferWalkM,
      clockBaseMin,
    };
    if (timing.kind === "arrive") {
      return planJourneysArriveBy({
        ...common,
        // With a past clock time rolled to tomorrow, the whole search runs from tomorrow's
        // midnight, not from now: today's last buses must not be offered.
        startMin,
        arriveByMin: timing.offsetMin,
      });
    }
    return planJourneys({
      ...common,
      maxJourneys: 80,
      startMin,
    });
  };

  // If no vehicle journey connects within the normal walking radius, retry with wider radii
  // before telling the rider there is no route. This is pure in-memory search: no extra fetches.
  let transferWalkM: number = TRANSFER_WALK_STEPS_M[0]!;
  let journeys = search(patterns, transferWalkM);
  for (const radius of TRANSFER_WALK_STEPS_M.slice(1)) {
    if (journeys.some((journey) => journey.rides > 0)) break;
    transferWalkM = radius;
    journeys = search(patterns, radius);
  }
  // Live predictions describe the next vehicle now. They are not used for a later departure.
  if (timing.kind !== "now") {
    return {
      baseMs,
      transferWalkM,
      journeys,
      nodeNames: new Map([...nodes].map(([id, node]) => [id, node.name])),
      entryByPattern,
      routesChecked: total,
      routesFailed,
      minibusRoutesChecked: unique.filter((entry) => entry.operator === "GMB").length,
      liveWaits: false,
      liveChecked: 0,
      liveFailed: 0,
    };
  }
  const ranked = rankJourneys(journeys, input.ranking ?? "balanced", LIVE_CHECK_JOURNEYS);

  // Live waits, for the first bus boarding of the journeys most likely to be taken.
  const boardingStops = [
    ...new Set(
      ranked.flatMap((journey) =>
        journey.legs.flatMap((leg) =>
          leg.kind === "ride" && leg.pattern.mode !== "mtr" ? [leg.boardNode] : [],
        ),
      ),
    ),
  ].slice(0, LIVE_CHECK_STOPS);

  const liveByPattern = new Map<string, Record<string, number>>();
  const now = Date.now();
  let liveFailed = 0;
  await mapPool(boardingStops, FETCH_CONCURRENCY, async (nodeId) => {
    const [operator, ...rest] = nodeId.split(":");
    const stopId = rest.join(":");
    if (!operator || !stopId) return;
    let groups: LineGroup[];
    try {
      groups = await fetchLineAtStop({ operator: operator as Operator, stopId }, index, signal);
    } catch (error) {
      // A failed request leaves that stop's waits as estimates; it must not read as "no bus".
      if (signal?.aborted) throw error;
      liveFailed += 1;
      return;
    }
    for (const group of groups) {
      for (const [patternId, entry] of entryByPattern) {
        if (!patternMatches(entry, group)) continue;
        const minutes = liveMinutes(group, now);
        if (minutes === null) continue;
        const current = liveByPattern.get(patternId) ?? {};
        current[nodeId] = minutes;
        liveByPattern.set(patternId, current);
      }
    }
  });

  let liveWaits = false;
  if (liveByPattern.size > 0) {
    liveWaits = true;
    const updated = patterns.map((pattern) => {
      const live = liveByPattern.get(pattern.id);
      return live ? { ...pattern, liveWaitMin: live } : pattern;
    });
    journeys = search(updated, transferWalkM);
  }

  const nodeNames = new Map([...nodes].map(([id, node]) => [id, node.name]));
  return {
    baseMs,
    transferWalkM,
    journeys,
    nodeNames,
    entryByPattern,
    routesChecked: total,
    routesFailed,
    minibusRoutesChecked: unique.filter((entry) => entry.operator === "GMB").length,
    liveWaits,
    liveChecked: boardingStops.length,
    liveFailed,
  };
}

/**
 * Whether a live ETA group is for this catalogue route entry.
 *
 * Identity is matched on the operator's own pattern key wherever the feed publishes one: KMB/LWB
 * by `serviceType`, NLB by its `routeId`, GMB by `routeId` + `routeSeq`. Route number and
 * direction alone are not enough to claim a pattern, so a KMB entry without a `serviceType`
 * never takes a live wait. Citybus publishes no finer key, so it matches on route and direction.
 */
export function patternMatches(entry: RouteEntry, group: LineGroup): boolean {
  const service: ServiceRef = group.service;
  if (service.operator !== entry.operator) return false;
  switch (service.kind) {
    case "gmb":
      return entry.routeId === service.routeId && entry.routeSeq === service.routeSeq;
    case "kmb":
      return (
        entry.serviceType !== undefined &&
        service.route === entry.code &&
        service.direction === entry.direction &&
        service.serviceType === entry.serviceType
      );
    case "nlb":
      return entry.routeId !== undefined && service.routeId === entry.routeId;
    case "ctb":
      return service.route === entry.code && service.direction === entry.direction;
    default:
      return false;
  }
}

/**
 * Minutes until the next live vehicle in this group, or null when none is predicted.
 * Scheduled, no-signal and suspended arrivals are not live, so they never supply a wait.
 */
export function liveMinutes(group: LineGroup, now: number): number | null {
  for (const arrival of group.arrivals) {
    if (arrival.state !== "live" || !arrival.etaIso) continue;
    const at = Date.parse(arrival.etaIso);
    if (!Number.isFinite(at)) continue;
    return Math.max(0, Math.round((at - now) / 60_000));
  }
  return null;
}

/** Re-rank an existing plan without searching again. */
export function rankPlan(plan: TripPlan, ranking: PlanRanking): PlannedJourney[] {
  return rankJourneys(plan.journeys, ranking, 20);
}
