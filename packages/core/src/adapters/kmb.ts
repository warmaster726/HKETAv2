import { kmbStopEta, kmbStopList, kmbRouteStop } from "../schemas.js";
import { names } from "../normalize.js";
import type { Arrival, ServiceRef, StopInfo } from "../types.js";

export const KMB_BASE = "https://data.etabus.gov.hk/v1/transport/kmb";

/** A KMB remark of "Scheduled Bus" / "原定班次" means timetable, not live GPS. */
function stateFor(eta: string | null | undefined, rmkEn: string | null | undefined): Arrival["state"] {
  if (!eta) return "no-signal";
  if (rmkEn && /scheduled/i.test(rmkEn)) return "scheduled";
  return "live";
}

/**
 * `stop-eta/{stopId}` returns EVERY route serving that stop — this is the single
 * most useful KMB endpoint for a "nearby stops" board, because it needs no route
 * selection up front.
 */
export function parseKmbStopEta(payload: unknown, stopId: string): Arrival[] {
  const parsed = kmbStopEta.parse(payload);
  return parsed.data.map((row) => {
    const service: ServiceRef = {
      kind: "kmb",
      operator: row.co,
      route: row.route,
      direction: row.dir,
      serviceType: row.service_type,
    };
    return {
      service,
      stop: { operator: row.co, stopId },
      etaSeq: row.eta_seq ?? 1,
      etaIso: row.eta ?? null,
      destination: names(row.dest_en, row.dest_tc, row.dest_sc),
      remark:
        row.rmk_en || row.rmk_tc
          ? names(row.rmk_en, row.rmk_tc, row.rmk_sc)
          : null,
      state: stateFor(row.eta, row.rmk_en),
      seq: row.seq ?? null,
      dataTimestamp: row.data_timestamp ?? null,
    };
  });
}

/** Bulk stop directory (~6.8k stops, ~1.2 MB, CORS-enabled). */
export function parseKmbStops(payload: unknown): StopInfo[] {
  const parsed = kmbStopList.parse(payload);
  return parsed.data.map((s) => ({
    operator: "KMB",
    stopId: s.stop,
    name: names(s.name_en, s.name_tc, s.name_sc),
    lat: s.lat,
    lng: s.long,
  }));
}

/** Ordered stop ids for one route/direction/service_type. */
export function parseKmbRouteStop(payload: unknown): Array<{ stopId: string; seq: number; direction: "O" | "I"; route: string; serviceType: number }> {
  const parsed = kmbRouteStop.parse(payload);
  return parsed.data.map((r) => ({
    stopId: r.stop,
    seq: r.seq,
    direction: r.bound,
    route: r.route,
    serviceType: r.service_type,
  }));
}

export const kmbUrls = {
  stops: `${KMB_BASE}/stop`,
  stop: (id: string) => `${KMB_BASE}/stop/${id}`,
  stopEta: (id: string) => `${KMB_BASE}/stop-eta/${id}`,
  routeStop: (route: string, dir: "inbound" | "outbound", serviceType: number) =>
    `${KMB_BASE}/route-stop/${route}/${dir}/${serviceType}`,
  eta: (stop: string, route: string, serviceType: number) =>
    `${KMB_BASE}/eta/${stop}/${route}/${serviceType}`,
};
