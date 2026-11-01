import { ctbStopEta, ctbStop, ctbRouteStop } from "../schemas.js";
import { names } from "../normalize.js";
import type { Arrival, ServiceRef, StopInfo } from "../types.js";

export const CTB_BASE = "https://rt.data.gov.hk/v2/transport/citybus";

function stateFor(eta: string | null | undefined, rmkEn: string | null | undefined): Arrival["state"] {
  if (!eta) return "no-signal";
  if (rmkEn && /scheduled/i.test(rmkEn)) return "scheduled";
  return "live";
}

/**
 * Citybus ETA is per (stop, route) — there is no bulk "everything at this stop"
 * call, so a nearby board must fan out one request per (route, stop) pair.
 * Use the Worker relay to batch these, or keep the pin count small.
 */
export function parseCtbStopEta(payload: unknown, stopId: string, route: string): Arrival[] {
  const parsed = ctbStopEta.parse(payload);
  return parsed.data.map((row) => {
    const service: ServiceRef = {
      kind: "ctb",
      operator: "CTB",
      route: row.route || route,
      direction: row.dir,
    };
    return {
      service,
      stop: { operator: "CTB", stopId },
      etaSeq: row.eta_seq ?? 1,
      etaIso: row.eta ?? null,
      destination: names(row.dest_en, row.dest_tc, row.dest_sc),
      remark: row.rmk_en || row.rmk_tc ? names(row.rmk_en, row.rmk_tc, row.rmk_sc) : null,
      state: stateFor(row.eta, row.rmk_en),
      seq: row.seq ?? null,
      dataTimestamp: row.data_timestamp ?? null,
    };
  });
}

export function parseCtbStop(payload: unknown): StopInfo {
  const parsed = ctbStop.parse(payload);
  const d = parsed.data;
  return {
    operator: "CTB",
    stopId: d.stop,
    name: names(d.name_en, d.name_tc, d.name_sc),
    lat: d.lat,
    lng: d.long,
  };
}

/**
 * NOTE: Citybus direction is spelled `inbound`/`outbound` in the URL but comes
 * back as `I`/`O` in the payload — do not conflate the two spellings.
 */
export function parseCtbRouteStop(payload: unknown): Array<{ stopId: string; seq: number; direction: "O" | "I" }> {
  const parsed = ctbRouteStop.parse(payload);
  return parsed.data.map((r) => ({ stopId: r.stop, seq: r.seq, direction: r.dir }));
}

export const ctbUrls = {
  route: (route?: string) => `${CTB_BASE}/route/CTB${route ? `/${route}` : ""}`,
  stop: (id: string) => `${CTB_BASE}/stop/${id}`,
  routeStop: (route: string, dir: "inbound" | "outbound") => `${CTB_BASE}/route-stop/CTB/${route}/${dir}`,
  eta: (stop: string, route: string) => `${CTB_BASE}/eta/CTB/${stop}/${route}`,
};
