import {
  assembleRouteRows,
  runningServiceTypes,
  ctbUrls,
  gmbUrls,
  kmbUrls,
  parseCtbRouteStop,
  parseCtbStopEta,
  parseGmbRouteStop,
  parseGmbStopEta,
  parseKmbRouteEta,
  parseKmbRouteStop,
  type AssembledRouteRow,
  type PublishedRouteStop,
  type RouteEntry,
  type StopInfo,
} from "@hkbus/core";
import { getJson, getRelayedJson, relayBase } from "../api.js";
import { gmbResolver } from "./stopIndex.js";
import type { StopIndex } from "./stopIndex.js";

/** One stop on a route, in the order the bus calls there. */
export type RouteStopRow = AssembledRouteRow;

/**
 * Resolve a route's stop sequence.
 *
 * Each operator has its own shape — KMB keys on (route, direction, service_type),
 * Citybus on (route, direction) and the minibuses on numeric (routeId, routeSeq) — so
 * this is where the catalogue entry meets the right adapter. Citybus must go through the
 * relay: its API sends no CORS header.
 */
export interface RouteStopsResult {
  rows: RouteStopRow[];
  /** How many stops the operator published, before matching against the directory. */
  published: number;
}

export async function fetchRouteStops(
  entry: RouteEntry,
  index: StopIndex,
  origin: { lat: number; lng: number },
  signal?: AbortSignal,
): Promise<RouteStopsResult> {
  const dir = entry.direction === "O" ? "outbound" : "inbound";

  let rows: PublishedRouteStop[];

  switch (entry.operator) {
    case "KMB":
    case "LWB": {
      const payload = await getJson(
        kmbUrls.routeStop(entry.code, dir, entry.serviceType ?? 1),
        signal,
      );
      rows = parseKmbRouteStop(payload)
        .filter((r) => r.direction === entry.direction)
        .map((r) => ({ stopId: r.stopId, seq: r.seq }));
      break;
    }

    case "CTB": {
      // A number that runs two different journeys has one stop list in the feed — the
      // ordinary one. The second is baked into the catalogue from the operator's own route
      // page, so it is read from there instead of asking an API that has no answer.
      if (entry.stops && entry.stops.length > 0) {
        rows = entry.stops.map((stopId, i) => ({ stopId, seq: i + 1 }));
        break;
      }
      const payload = await getRelayedJson(ctbUrls.routeStop(entry.code, dir), signal);
      rows = parseCtbRouteStop(payload)
        .filter((r) => r.direction === entry.direction)
        .map((r) => ({ stopId: r.stopId, seq: r.seq }));
      break;
    }

    case "GMB": {
      // Some variants are published in the catalogue with no numeric id, and the ETA
      // feed cannot be queried for them at all — that is a "no data", not an error.
      if (entry.routeId == null || entry.routeSeq == null) return { rows: [], published: 0 };
      const payload = await getJson(gmbUrls.routeStop(entry.routeId, entry.routeSeq), signal);
      // The minibus feed names every call, which is the only handle on a stop the local
      // directory does not know about.
      rows = parseGmbRouteStop(payload).map((r) => ({
        stopId: String(r.stopId),
        seq: r.seq,
        name: r.name,
      }));
      break;
    }
  }

  const published = rows.length;
  const out = assembleRouteRows(entry.operator, rows, (key) => index.byKey.get(key), origin);
  return { rows: out, published };
}

/* ------------------------------------------------------- following one departure -- */

/** Every prediction the operator publishes for a route, keyed by the stop it belongs to. */
export interface RouteTimeline {
  /** `OPERATOR:stopId` → predicted arrivals at that stop, in epoch milliseconds. */
  byStop: Map<string, number[]>;
}

/**
 * The prediction lists for every stop on a route — the raw material for following one bus.
 *
 * Cost differs by operator and it drives the whole design:
 *
 *  - KMB answers the entire route in one call (`route-eta/{route}/{service_type}`, both
 *    directions, three buses per stop), so a forty-stop route is one request.
 *  - Citybus has no route-level endpoint, only per (stop, route). Those go through the
 *    Worker's batch relay, so the browser still opens one connection per stop but never
 *    more than six at a time.
 *  - Minibuses are per stop as well, but their stop endpoint returns every route at that
 *    stop, so the rows are filtered to this route id afterwards.
 *
 * A stop that fails is left out rather than failing the whole trace: the reachable stops are
 * still worth showing.
 */
/**
 * Which of a number's service variants actually have a bus on the road right now.
 *
 * A stop can only answer for its own kerb, and only for the next twenty minutes; whether the
 * special variant is running at all is a route-level question, and KMB answers it in one
 * call per service type. Answers come back empty rather than throwing: a variant with no
 * buses and a variant the operator did not answer for are both "nothing to report", and the
 * screen says nothing rather than guessing which it was.
 */
export async function fetchRunningVariants(
  entry: RouteEntry,
  serviceTypes: readonly number[],
  signal?: AbortSignal,
): Promise<number[]> {
  if (entry.operator !== "KMB" && entry.operator !== "LWB") return [];
  const answers = await Promise.all(
    serviceTypes.map(async (type) => {
      try {
        const payload = await getJson(kmbUrls.routeEta(entry.code, type), signal);
        return parseKmbRouteEta(payload);
      } catch {
        return [];
      }
    }),
  );
  return runningServiceTypes(answers.flat(), entry.direction);
}

export async function fetchRouteTimeline(
  entry: RouteEntry,
  rows: readonly RouteStopRow[],
  index: StopIndex,
  signal?: AbortSignal,
): Promise<RouteTimeline> {
  const byStop = new Map<string, number[]>();
  const keyOf = (stop: StopInfo) => `${stop.operator}:${stop.stopId}`;

  if (entry.operator === "KMB" || entry.operator === "LWB") {
    const payload = await getJson(kmbUrls.routeEta(entry.code, entry.serviceType ?? 1), signal);
    const times = new Map<number, number[]>();
    for (const row of parseKmbRouteEta(payload)) {
      if (row.direction !== entry.direction) continue;
      if (row.serviceType !== (entry.serviceType ?? 1)) continue;
      const at = Date.parse(row.etaIso);
      if (!Number.isFinite(at)) continue;
      const list = times.get(row.seq);
      if (list) list.push(at);
      else times.set(row.seq, [at]);
    }
    for (const row of rows) {
      const list = times.get(row.seq);
      if (list) byStop.set(keyOf(row.stop), list);
    }
    return { byStop };
  }

  const chunk = 6;
  for (let start = 0; start < rows.length; start += chunk) {
    const batch = rows.slice(start, start + chunk);
    const answers = await Promise.all(
      batch.map(async (row) => {
        try {
          const arrivals = await stopPredictions(entry, row.stop, index, signal);
          return { row, arrivals };
        } catch {
          return { row, arrivals: [] as number[] };
        }
      }),
    );
    for (const { row, arrivals } of answers) {
      if (arrivals.length > 0) byStop.set(keyOf(row.stop), arrivals);
    }
  }
  return { byStop };

  async function stopPredictions(
    route: RouteEntry,
    stop: StopInfo,
    index2: StopIndex,
    abort?: AbortSignal,
  ): Promise<number[]> {
    if (route.operator === "CTB") {
      const payload = await getJson<{ data?: unknown[] }>(
        `${relayBase()}/api/stop-eta?stop=${stop.stopId}&routes=${encodeURIComponent(route.code)}`,
        abort,
      );
      const parsed = parseCtbStopEta(
        {
          type: "ETA",
          version: "2.0",
          generated_timestamp: new Date().toISOString(),
          data: payload.data ?? [],
        },
        stop.stopId,
        route.code,
      );
      return parsed
        .filter(
          (a) =>
            a.service.kind === "ctb" &&
            a.service.route === route.code &&
            a.service.direction === route.direction &&
            a.etaIso,
        )
        .map((a) => Date.parse(a.etaIso!))
        .filter((t) => Number.isFinite(t));
    }

    // Minibus: the stop endpoint answers every route at that stop.
    const payload = await getJson(gmbUrls.stopEta(stop.stopId), abort);
    return parseGmbStopEta(payload, stop.stopId, gmbResolver(index2))
      .filter(
        (a) =>
          a.service.kind === "gmb" &&
          a.service.routeId === route.routeId &&
          a.service.routeSeq === route.routeSeq &&
          a.etaIso,
      )
      .map((a) => Date.parse(a.etaIso!))
      .filter((t) => Number.isFinite(t));
  }
}
