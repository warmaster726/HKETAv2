import {
  ctbUrls,
  gmbUrls,
  haversineMeters,
  kmbUrls,
  parseCtbRouteStop,
  parseGmbRouteStop,
  parseKmbRouteStop,
  type RouteEntry,
  type StopInfo,
} from "@hkbus/core";
import { getJson, getRelayedJson } from "../api.js";
import type { StopIndex } from "./stopIndex.js";

/** One stop on a route, in the order the bus calls there. */
export interface RouteStopRow {
  seq: number;
  stop: StopInfo;
  distanceM: number;
}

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

  let rows: Array<{ stopId: string; seq: number }>;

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
      rows = parseGmbRouteStop(payload).map((r) => ({ stopId: String(r.stopId), seq: r.seq }));
      break;
    }
  }

  const published = rows.length;
  const seen = new Set<string>();
  const out: RouteStopRow[] = [];
  for (const row of rows.sort((a, b) => a.seq - b.seq)) {
    const key = `${entry.operator}:${row.stopId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const stop = index.byKey.get(key);
    // A stop id the directory has never seen (new stop since the last index build)
    // is skipped rather than rendered as a blank row.
    if (!stop) continue;
    out.push({ seq: row.seq, stop, distanceM: haversineMeters(origin, stop) });
  }
  return { rows: out, published };
}
