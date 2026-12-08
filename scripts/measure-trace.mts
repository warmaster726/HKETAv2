/**
 * How much of a route can actually be traced for one departure?
 *
 * The operators publish only the next two or three buses at each stop, so following one bus
 * down a long route runs out of data partway. This measures how far it gets, and how many
 * requests each operator needs to answer the question, so the README can say something true
 * about the limit instead of "sometimes there is no time".
 *
 *   node_modules/.bin/tsx scripts/measure-trace.mts
 */
import { traceDeparture } from "../packages/core/src/timeline.js";
import { ctbUrls, parseCtbRouteStop, parseCtbStopEta } from "../packages/core/src/adapters/ctb.js";
import { kmbUrls, parseKmbRouteStop, parseKmbRouteEta } from "../packages/core/src/adapters/kmb.js";

type Case = {
  label: string;
  operator: "KMB" | "CTB";
  route: string;
  direction: "inbound" | "outbound";
  serviceType?: number;
};

const CASES: Case[] = [
  {
    label: "KMB 102 outbound",
    operator: "KMB",
    route: "102",
    direction: "outbound",
    serviceType: 1,
  },
  {
    label: "KMB 968 outbound",
    operator: "KMB",
    route: "968",
    direction: "outbound",
    serviceType: 1,
  },
  { label: "CTB 11 outbound", operator: "CTB", route: "11", direction: "outbound" },
  { label: "CTB 5B outbound", operator: "CTB", route: "5B", direction: "outbound" },
];

let requests = 0;
async function get<T>(url: string): Promise<T> {
  requests += 1;
  const res = await fetch(url);
  const text = await res.text();
  return JSON.parse(text) as T;
}

async function stopIds(c: Case): Promise<string[]> {
  if (c.operator === "KMB") {
    const payload = await get<unknown>(kmbUrls.routeStop(c.route, c.direction, c.serviceType ?? 1));
    return parseKmbRouteStop(payload)
      .filter((r) => r.direction === (c.direction === "outbound" ? "O" : "I"))
      .sort((a, b) => a.seq - b.seq)
      .map((r) => r.stopId);
  }
  const payload = await get<unknown>(ctbUrls.routeStop(c.route, c.direction));
  return parseCtbRouteStop(payload)
    .sort((a, b) => a.seq - b.seq)
    .map((r) => r.stopId);
}

/** Predictions per stop, in the same shape the app's `fetchRouteTimeline` produces. */
async function predictions(c: Case, stops: string[]): Promise<Map<number, number[]>> {
  const bySeq = new Map<number, number[]>();
  if (c.operator === "KMB") {
    const rows = parseKmbRouteEta(
      await get<unknown>(kmbUrls.routeEta(c.route, c.serviceType ?? 1)),
    );
    for (const row of rows) {
      if (row.direction !== (c.direction === "outbound" ? "O" : "I")) continue;
      if (row.serviceType !== (c.serviceType ?? 1)) continue;
      bySeq.set(row.seq, [...(bySeq.get(row.seq) ?? []), Date.parse(row.etaIso)]);
    }
    return bySeq;
  }
  const chunk = 6;
  for (let i = 0; i < stops.length; i += chunk) {
    const group = stops.slice(i, i + chunk);
    const answers = await Promise.all(
      group.map(async (stopId) => ({
        stopId,
        arrivals: parseCtbStopEta(
          await get<unknown>(ctbUrls.eta(stopId, c.route)),
          stopId,
          c.route,
        ),
      })),
    );
    for (const { stopId, arrivals } of answers) {
      const seq = stops.indexOf(stopId) + 1;
      bySeq.set(
        seq,
        arrivals
          .filter(
            (a) =>
              a.etaIso != null &&
              a.service.kind === "ctb" &&
              a.service.route === c.route &&
              a.service.direction === (c.direction === "outbound" ? "O" : "I"),
          )
          .map((a) => Date.parse(a.etaIso!)),
      );
    }
  }
  return bySeq;
}

const percent = (part: number, whole: number) =>
  `${part}/${whole} (${Math.round((100 * part) / whole)}%)`;

for (const c of CASES) {
  const before = requests;
  try {
    const stops = await stopIds(c);
    const bySeq = await predictions(c, stops);
    const all = stops.map((_, i) => ({ seq: i + 1, times: bySeq.get(i + 1) ?? [] }));
    // The first departure at the first stop is what a rider taps at a terminus.
    const anchorTimes = all[0]?.times ?? [];
    const anchor = anchorTimes[0];
    const used = requests - before;
    if (anchor == null) {
      console.log(`${c.label}: no predictions at the first stop right now (${used} requests)`);
      continue;
    }
    const traced = traceDeparture(all, 1, anchor);
    const resolved = traced.filter((t) => t.atMs != null).length;
    const reach = traced.filter((t) => t.atMs != null).length;
    const lastTraced = Math.max(...traced.filter((t) => t.atMs != null).map((t) => t.seq));
    const spanMin = Math.round(
      (Math.max(...traced.filter((t) => t.atMs != null).map((t) => t.atMs!)) - anchor) / 60_000,
    );
    console.log(
      `${c.label}: ${stops.length} stops · traced ${percent(resolved, stops.length)} · ` +
        `reaches stop ${lastTraced} · first ${spanMin} min of the run · ${used} request(s)` +
        (reach === 0 ? " · nothing matched" : ""),
    );
  } catch (error) {
    console.log(`${c.label}: failed — ${(error as Error).message}`);
  }
}
