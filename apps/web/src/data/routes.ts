import {
  assembleRouteRows,
  entryKey,
  runningServiceTypes,
  routeRowKey,
  resolveDeparture,
  patternKey,
  uniqueStopsOf,
  ctbUrls,
  gmbUrls,
  kmbUrls,
  nlbUrls,
  parseCtbRouteStop,
  parseCtbStopEta,
  parseGmbRouteStop,
  parseGmbStopEta,
  parseKmbRouteEta,
  parseKmbRouteStop,
  parseNlbRouteStops,
  parseNlbStopEta,
  type Arrival,
  type AssembledRouteRow,
  type PublishedRouteStop,
  type RouteEntry,
  type StopInfo,
} from "@hkbus/core";
import { getJson, getRelayedJson, relayBase } from "../api.js";
import { gmbResolver, nlbJourneysAt } from "./stopIndex.js";
import type { StopIndex } from "./stopIndex.js";

/** One stop on a route, in the order the bus calls there. */
type RouteStopRow = AssembledRouteRow;

/**
 * Resolve a route's stop sequence.
 *
 * Each operator has its own shape — KMB keys on (route, direction, service_type),
 * Citybus on (route, direction) and the minibuses on numeric (routeId, routeSeq) — so
 * this is where the catalogue entry meets the right adapter. Citybus must go through the
 * relay: its API sends no CORS header.
 */
interface RouteStopsResult {
  rows: RouteStopRow[];
  /** How many stops the operator published, before matching against the directory. */
  published: number;
}

/**
 * The cache key for one row's stop sequence.
 *
 * Every part of the identity is in it, because every part can change the answer: a Citybus
 * number with two stop lists was served the first one's cached sequence and the switch appeared
 * to do nothing. Exported so the joint line view — which asks for the same rows while building
 * one list out of two companies — shares this cache instead of doubling it.
 */
export function routeStopsKey(entry: RouteEntry): string {
  return `${entryKey(entry)}:${entry.stops?.join(",") ?? ""}`;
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

    case "NLB": {
      // NLB publishes a numbered stop list per journey, and the journey id is the only handle
      // its API accepts — a number with short-workings has several.
      if (entry.routeId == null) return { rows: [], published: 0 };
      const payload = await getJson(nlbUrls.stops(entry.routeId), signal);
      rows = parseNlbRouteStops(payload);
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

/** Predictions belong to a published call, not just to a physical pole visited twice. */
export interface RouteTimeline {
  /** `OPERATOR:stopId:seq` → predicted arrivals at this particular call. */
  byCall: Map<string, number[]>;
  /**
   * `OPERATOR:stopId:seq` → the times in `byCall` the operator published as a timetable rather
   * than a live prediction. Both are matched the same way; only the presentation differs.
   */
  scheduledByCall?: Map<string, number[]>;
  /** Calls whose pole request failed, not successful requests with no ETA. */
  failedCalls: Set<string>;
}

/**
 * Which patterns of a number have a bus on the road right now.
 *
 * This is a route-level question and the two operators answer it in different currencies. KMB
 * publishes `service_type` on every arrival, so one call per type settles it. Citybus publishes
 * no such thing — but it does serve a stop list per pattern, so a *stop only one pattern calls
 * at* answers just as firmly: a prediction there is a bus of that pattern, and no prediction
 * there is the closest thing to proof it is not running.
 *
 * `standard` is three-valued for that reason. `true` and `false` are answers; `null` means the
 * ordinary pattern shares all of its stops with the alternates, so nothing was asked on its
 * behalf and the screen must not claim either way.
 */
export interface RunningPatterns {
  /** Is the plain all-day service out? `null` when the feeds cannot say. */
  standard: boolean | null;
  /** The `variant` numbers of the alternates that are out, in catalogue order. */
  specials: number[];
}

export async function fetchRunningPatterns(
  entry: RouteEntry,
  siblings: readonly RouteEntry[],
  signal?: AbortSignal,
): Promise<RunningPatterns> {
  const ordinary = siblings.find((row) => row.variant === undefined);
  const alternates = siblings.filter((row) => row.variant !== undefined);
  if (entry.operator === "KMB" || entry.operator === "LWB") {
    const types = [...new Set(siblings.map((row) => row.serviceType ?? 1))];
    const answers = await Promise.all(
      types.map(async (type) => {
        try {
          const payload = await getJson(kmbUrls.routeEta(entry.code, type), signal);
          return parseKmbRouteEta(payload);
        } catch {
          return [];
        }
      }),
    );
    const running = runningServiceTypes(answers.flat(), entry.direction);
    return {
      standard: running.includes(1),
      specials: alternates
        .filter((row) => running.includes(row.serviceType ?? 1))
        .map((row) => patternKey(row))
        .filter((key): key is number => key !== null),
    };
  }

  if (entry.operator !== "CTB") return { standard: null, specials: [] };

  /*
   * The probe costs one request per stop, so it is asked only for patterns with stops of their
   * own, and only for the ends of that run (see `uniqueStopsOf`). A pattern with no stop of its
   * own gets no answer at all rather than a guess.
   */
  const answers = await Promise.all(
    siblings.map(async (row) => {
      const stops = uniqueStopsOf(row, siblings);
      if (stops.length === 0) return { row, answer: null as boolean | null };
      const seen = await Promise.all(
        stops.map(async (stopId) => {
          try {
            const payload = await getJson<{ data?: unknown[] }>(
              `${relayBase()}/api/stop-eta?stop=${encodeURIComponent(stopId)}&routes=${encodeURIComponent(row.code)}`,
              signal,
            );
            const arrivals = parseCtbStopEta(
              {
                type: "ETA",
                version: "2.0",
                generated_timestamp: new Date().toISOString(),
                data: payload.data ?? [],
              },
              stopId,
              row.code,
            );
            return arrivals.some((a) => a.service.kind === "ctb" && a.service.route === row.code && Boolean(a.etaIso));
          } catch {
            return null;
          }
        }),
      );
      // One stop without an answer is not a "no": any stop that says yes settles it, and only a
      // clean sweep of noes says the pattern is not out.
      const answer = seen.includes(true) ? true : seen.includes(null) ? null : false;
      return { row, answer };
    }),
  );

  const of = (row: RouteEntry | undefined) =>
    row ? (answers.find((found) => found.row === row)?.answer ?? null) : null;
  return {
    standard: of(ordinary),
    specials: alternates
      .filter((row) => of(row) === true)
      .map((row) => patternKey(row))
      .filter((key): key is number => key !== null),
  };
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
 *  - NLB uses its batch stop endpoint, resolves destinations against this pole's journeys,
 *    then keeps the selected journey (including its final arrival-only call).
 *  - Minibuses are per stop as well, but their stop endpoint returns every route at that
 *    stop, so the rows are filtered to this route id afterwards.
 *
 * A stop that fails is left out rather than failing the whole trace: the reachable stops are
 * still worth showing.
 */
export async function fetchRouteTimeline(
  entry: RouteEntry,
  rows: readonly RouteStopRow[],
  index: StopIndex,
  signal?: AbortSignal,
  variants: readonly RouteEntry[] = [],
): Promise<RouteTimeline> {
  const byCall = new Map<string, number[]>();
  const scheduledByCall = new Map<string, number[]>();
  const failedCalls = new Set<string>();
  const selectedKey = entryKey(entry);
  const competingCitybusPatterns = entry.operator === "CTB"
    ? variants.filter(variant => variant.operator === "CTB" && variant.code === entry.code &&
        variant.direction === entry.direction && entryKey(variant) !== selectedKey)
    : [];
  const citybusPatterns = [entry, ...competingCitybusPatterns];
  const keyOf = (stop: StopInfo) => `${stop.operator}:${stop.stopId}`;

  if (entry.operator === "KMB" || entry.operator === "LWB") {
    const payload = await getJson(kmbUrls.routeEta(entry.code, entry.serviceType ?? 1), signal);
    const times = new Map<number, number[]>();
    const timetable = new Map<number, number[]>();
    for (const row of parseKmbRouteEta(payload)) {
      if (row.direction !== entry.direction) continue;
      if (row.serviceType !== (entry.serviceType ?? 1)) continue;
      const at = Date.parse(row.etaIso);
      if (!Number.isFinite(at)) continue;
      const list = times.get(row.seq);
      if (list) list.push(at);
      else times.set(row.seq, [at]);
      // The route feed reports the same “Scheduled Bus” remark the stop feed does; a
      // timetable time is kept, and labelled, rather than dropped.
      if (row.state === "scheduled") {
        const marked = timetable.get(row.seq);
        if (marked) marked.push(at);
        else timetable.set(row.seq, [at]);
      }
    }
    for (const row of rows) {
      const list = times.get(row.seq);
      if (!list) continue;
      byCall.set(routeRowKey(row), list);
      const marked = timetable.get(row.seq);
      if (marked?.length) scheduledByCall.set(routeRowKey(row), marked);
    }
    return { byCall, scheduledByCall, failedCalls };
  }

  // A repeated call remains a distinct route row, but the feed is per pole: request it once.
  const queryRows = [...new Map(rows.map(row => [keyOf(row.stop), row])).values()];
  const chunk = 6;
  for (let start = 0; start < queryRows.length; start += chunk) {
    const batch = queryRows.slice(start, start + chunk);
    const answers = await Promise.all(
      batch.map(async (row) => {
        try {
          const arrivals = await stopPredictions(entry, row.stop, index, signal);
          return { row, arrivals };
        } catch {
          signal?.throwIfAborted();
          return { row, arrivals: null };
        }
      }),
    );
    for (const { row, arrivals } of answers) {
      const calls = rows.filter(call => keyOf(call.stop) === keyOf(row.stop));
      for (const call of calls) {
        if (arrivals === null) {
          failedCalls.add(routeRowKey(call));
          continue;
        }
        // A published position is native call evidence even at a pole visited only once by
        // the selected pattern: another pattern can visit it at a different position. Only
        // unnumbered feeds may use a sole pole; never smear them across repeated calls.
        const matched = arrivals.filter(a => a.seq !== null ? a.seq === call.seq : calls.length === 1);
        const times = matched.map(a => Date.parse(a.etaIso!)).filter(Number.isFinite);
        if (!times.length) continue;
        byCall.set(routeRowKey(call), times);
        // NLB's no-GPS row and the minibus “not yet departed” row are timetables too; they
        // are matched like any other time but must not be shown as a live arrival.
        const marked = matched
          .filter(a => a.state === "scheduled")
          .map(a => Date.parse(a.etaIso!))
          .filter(Number.isFinite);
        if (marked.length) scheduledByCall.set(routeRowKey(call), marked);
      }
    }
  }
  return { byCall, scheduledByCall, failedCalls };

  async function stopPredictions(
    route: RouteEntry,
    stop: StopInfo,
    index2: StopIndex,
    abort?: AbortSignal,
  ): Promise<Arrival[]> {
    if (route.operator === "CTB") {
      const payload = await getJson<{ data?: unknown[]; failures?: string[] }>(
        `${relayBase()}/api/stop-eta?stop=${encodeURIComponent(stop.stopId)}&routes=${encodeURIComponent(route.code)}`,
        abort,
      );
      // The relay can report an upstream failure in a successful HTTP response.
      if (payload.failures?.length || !Array.isArray(payload.data)) throw new Error("Citybus ETA lookup failed");
      const parsed = parseCtbStopEta(
        {
          type: "ETA",
          version: "2.0",
          generated_timestamp: new Date().toISOString(),
          data: payload.data,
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
            a.etaIso &&
            (!competingCitybusPatterns.length || resolveDeparture(a, citybusPatterns).entry === entry),
        );
    }

    if (route.operator === "NLB") {
      const payload = await getJson(nlbUrls.stopEta(stop.stopId), abort);
      const journeys = nlbJourneysAt(index2, stop.stopId);
      return parseNlbStopEta(payload, stop.stopId, journeys, [...journeys.keys()], {
        includeArrivalOnly: true,
      })
        .filter(a => (a.alternatives ?? [a]).some(candidate => candidate.service.kind === "nlb" &&
          candidate.service.routeId === route.routeId && candidate.service.direction === route.direction) && Boolean(a.etaIso));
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
      );
  }
}
