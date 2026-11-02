import { gmbStopEta, gmbRouteStop, gmbStop } from "../schemas.js";
import { names } from "../normalize.js";
import type { Arrival, GmbRegion, ServiceRef, StopInfo } from "../types.js";

export const GMB_BASE = "https://data.etagmb.gov.hk";

export interface GmbRouteIdentity {
  routeCode: string | null;
  destination: ReturnType<typeof names> | null;
  /** The operator's own word for this variant, e.g. "Busy Hour". */
  description?: ReturnType<typeof names> | null;
  region: GmbRegion | null;
}

/**
 * `eta/stop/{stop_id}` is the friendliest GMB endpoint: one call, every route at
 * that stop. But it identifies routes only by numeric (route_id, route_seq) — the
 * printed route code and destination must come from the route catalogue. Pass a
 * resolver here (the app wires it to its cached catalogue) or render "—".
 */
export function parseGmbStopEta(
  payload: unknown,
  stopId: string,
  resolve?: (routeId: number, routeSeq: number) => GmbRouteIdentity | undefined,
): Arrival[] {
  const parsed = gmbStopEta.parse(payload);
  const out: Arrival[] = [];

  for (const row of parsed.data) {
    const identity = resolve?.(row.route_id, row.route_seq);
    const service: ServiceRef = {
      kind: "gmb",
      operator: "GMB",
      region: identity?.region ?? null,
      routeId: row.route_id,
      routeSeq: row.route_seq,
      routeCode: identity?.routeCode ?? null,
    };

    // Service explicitly disabled — surface it instead of silently dropping it.
    if (row.enabled === false) {
      out.push({
        service,
        stop: { operator: "GMB", stopId },
        etaSeq: 1,
        etaIso: null,
        destination: identity?.destination ?? names(null, null, null),
        routeDescription: identity?.description ?? null,
        remark: null,
        state: "suspended",
        seq: row.stop_seq ?? null,
        dataTimestamp: null,
      });
      continue;
    }

    const etas = row.eta ?? [];

    // Enabled but empty: normal outside service hours. NOT the same as suspended.
    if (etas.length === 0) {
      out.push({
        service,
        stop: { operator: "GMB", stopId },
        etaSeq: 1,
        etaIso: null,
        destination: identity?.destination ?? names(null, null, null),
        routeDescription: identity?.description ?? null,
        remark: null,
        state: "no-signal",
        seq: row.stop_seq ?? null,
        dataTimestamp: null,
      });
      continue;
    }

    for (const e of etas) {
      // GMB remark "未開出" / "Scheduled" = has not departed yet => timetable based.
      const scheduled = !!e.remarks_en && /scheduled/i.test(e.remarks_en);
      out.push({
        service,
        stop: { operator: "GMB", stopId },
        etaSeq: e.eta_seq,
        etaIso: e.timestamp ?? null,
        destination: identity?.destination ?? names(null, null, null),
        routeDescription: identity?.description ?? null,
        remark:
          e.remarks_en || e.remarks_tc
            ? names(e.remarks_en, e.remarks_tc, e.remarks_sc)
            : null,
        state: e.timestamp ? (scheduled ? "scheduled" : "live") : "no-signal",
        seq: row.stop_seq ?? null,
        dataTimestamp: null,
      });
    }
  }

  return out;
}

/** Stop names in route order — but NO coordinates, hence the per-stop lookups. */
export function parseGmbRouteStop(payload: unknown): Array<{ stopId: string; seq: number; name: ReturnType<typeof names> }> {
  const parsed = gmbRouteStop.parse(payload);
  return parsed.data.route_stops.map((s) => ({
    stopId: s.stop_id,
    seq: s.stop_seq,
    name: names(s.name_en, s.name_tc, s.name_sc),
  }));
}

/**
 * Coordinates live here — and only the `wgs84` block is usable as lat/lng.
 * The name is not returned by this endpoint, so callers merge it from the
 * route-stop payload (this is why the build-time index exists).
 */
export function parseGmbStop(payload: unknown, stopId: string): StopInfo {
  const parsed = gmbStop.parse(payload);
  const wgs = parsed.data.coordinates.wgs84;
  return {
    operator: "GMB",
    stopId,
    name: names(null, null, null),
    lat: wgs.latitude,
    lng: wgs.longitude,
  };
}

export const gmbUrls = {
  route: (region: GmbRegion, routeCode: string) => `${GMB_BASE}/route/${region}/${encodeURIComponent(routeCode)}`,
  routeStop: (routeId: number, routeSeq: number) => `${GMB_BASE}/route-stop/${routeId}/${routeSeq}`,
  stop: (stopId: string) => `${GMB_BASE}/stop/${stopId}`,
  stopEta: (stopId: string) => `${GMB_BASE}/eta/stop/${stopId}`,
};
