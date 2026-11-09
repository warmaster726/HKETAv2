import {
  boardingFareStatus,
  jointBoardingKey,
  type StopPoleQuery,
  gmbUrls,
  nlbUrls,
  jointOperatorsForRoute,
  jointOperatorsOf,
  jointPartnerBound,
  kmbUrls,
  names,
  parseCtbStopEta,
  parseGmbStopEta,
  parseNlbStopEta,
  parseKmbStopEta,
  type Arrival,
  type FareBook,
  type LocalizedNames,
  type StopCluster,
  type SelectedStop,
  type StopRef,
  type RouteEntry,
  type ServiceRef,
} from "@hkbus/core";
import { buildLines, samePlace, type JointTable, type LineRow, type ListedLine } from "@hkbus/domain";
import { PartialArrivalError } from "./arrivalQuery.js";
import { getJson, relayBase } from "../api.js";
import { gmbResolver, nlbJourneysAt, type StopIndex } from "./stopIndex.js";

/**
 * One line at one stop, with every upcoming departure the operator publishes.
 *
 * The shape and the rules that fill it live in `@hkbus/domain`; this module only fetches the
 * feeds and hands the departures over. `LineGroup` is kept as the name the views already use.
 */
export type StopBoardArrival = Arrival & { arrivalOnly?: boolean };
export type LineGroup = LineRow<StopBoardArrival>;

/**
 * Numbers run by more than one company — the domain asks, the app answers.
 *
 * `bound` is the part that is easy to leave out and expensive to get wrong: the two companies
 * letter a joint number's directions independently, so a stop screen that compares the letters
 * shows one line twice at every kerb the two companies share. The answer is the correspondence
 * measured from the stop lists, the same one the search list pairs rows by.
 */
const JOINT_TABLE: JointTable = {
  has: (code) => jointOperatorsForRoute(code).length > 0,
  bound: (code, operator, direction) => jointPartnerBound(code, operator, direction),
};

/**
 * Name both companies on a jointly operated line.
 *
 * A cross-harbour number is joint even where only one company's pole is within reach, so the
 * row says who runs it as well as who is coming. The answer is the route table's
 * (`jointOperatorsOf`), because a plate, an operator label and the line page must not disagree
 * about who runs the same number.
 */
function withJointPartners(lines: readonly LineGroup[]): LineGroup[] {
  return lines.map((line) => {
    const route = line.service.kind === "gmb" ? null : line.service.route;
    const operators = jointOperatorsOf(line.operator, route);
    return operators.length > 1 ? { ...line, operators } : line;
  });
}

/** The one builder every path uses: departures in, rows out. */
function toLines(
  departures: readonly StopBoardArrival[],
  listed: readonly ListedLine<StopRef, LocalizedNames>[] = [],
): LineGroup[] {
  return withJointPartners(buildLines({ departures, listed, jointTable: JOINT_TABLE }));
}

/* ------------------------------------------------------------------ per stop -- */

/**
 * Every line serving one operator's stop.
 *
 * KMB and GMB publish "all routes at this stop" in a single call. Citybus does not,
 * and previously we capped it at 8 routes — which silently hid 7-9 real lines per
 * stop in Central. Now every route in the reverse index is requested (batched
 * server-side by the Worker), so the list is complete.
 */
async function fetchStopLines(
  stop: StopRef,
  index: StopIndex,
  signal?: AbortSignal,
  includeArrivalOnly = false,
): Promise<LineGroup[]> {
  switch (stop.operator) {
    case "KMB":
    case "LWB": {
      const payload = await getJson(kmbUrls.stopEta(stop.stopId), signal);
      return toLines(parseKmbStopEta(payload, stop.stopId));
    }

    case "NLB": {
      /*
       * One call for the whole pole, like KMB.
       *
       * The batch service in front of NLB answers every route at a stop, so nothing here fans
       * out. The response carries no direction — NLB's directions are separate routeIds — so
       * the pole's journeys come from the stop index and each row is matched to one by its
       * destination (see `parseNlbStopEta`).
       */
      // Resolve against all journeys first, including final arrival-only calls. Otherwise an
      // incoming bus can be incorrectly assigned to the only remaining (opposing) departure.
      const journeys = nlbJourneysAt(index, stop.stopId);
      const boarding = [...journeys.entries()].filter(([, journey]) => includeArrivalOnly || !journey.endsHere);
      if (boarding.length === 0) return [];
      const payload = await getJson(nlbUrls.stopEta(stop.stopId), signal);
      const arrivals = parseNlbStopEta(payload, stop.stopId, journeys, [...journeys.keys()], { includeArrivalOnly })
        .map(arrival => ({ ...arrival, arrivalOnly: includeArrivalOnly &&
          arrival.service.kind === "nlb" && journeys.get(arrival.service.routeId)?.endsHere === true }));

      // A journey calling here with nothing predicted still gets a row: the pole must not look
      // like it is missing lines just because no bus is close.
      const listed: ListedLine<StopRef, LocalizedNames>[] = boarding.map(
        ([routeId, journey]) => ({
          service: {
            kind: "nlb" as const,
            operator: "NLB" as const,
            route: journey.code,
            direction: journey.direction,
            routeId,
          },
          stop: { operator: "NLB" as const, stopId: stop.stopId },
          destination: journey.dest,
          arrivalOnly: includeArrivalOnly && journey.endsHere === true,
        }),
      );

      return toLines(arrivals, listed);
    }

    case "GMB": {
      const payload = await getJson(gmbUrls.stopEta(stop.stopId), signal);
      return toLines(parseGmbStopEta(payload, stop.stopId, gmbResolver(index)));
    }

    case "CTB": {
      const pairs = index.ctbStopRoutes[stop.stopId] ?? [];
      if (pairs.length === 0) return [];

      // One request for every route at this stop, served by the Worker so we never
      // open a connection per route from the browser.
      const routes = [...new Set(pairs.map((p) => p.route))];
      const payload = await getJson<{ data?: unknown[]; failures?: string[] }>(
        `${relayBase()}/api/stop-eta?stop=${stop.stopId}&routes=${encodeURIComponent(routes.join(","))}`,
        signal,
      );

      // The batch response flattens every route's rows into one array.
      const rows = parseCtbStopEta(
        {
          type: "ETA",
          version: "2.0",
          generated_timestamp: new Date().toISOString(),
          data: payload.data ?? [],
        },
        stop.stopId,
        "",
      );

      const allowed = new Set(pairs.map((p) => `${p.route}:${p.dir}`));
      const arrivals = rows.filter((a) => {
        if (a.service.kind !== "ctb") return false;
        return allowed.has(`${a.service.route}:${a.service.direction}`);
      });

      // A line published at this kerb with nothing coming still gets a row, so the stop does
      // not look like it is missing lines. Its terminus comes from the route catalogue: "I"
      // runs towards the route's origin, "O" towards its destination.
      const seen = new Set<string>();
      const listed: ListedLine<StopRef, LocalizedNames>[] = [];
      for (const pair of pairs) {
        const lineKey = `CTB:${pair.route}:${pair.dir}`;
        if (seen.has(lineKey)) continue;
        seen.add(lineKey);
        const catalogue = index.ctbByRoute.get(pair.route);
        const end = pair.dir === "I" ? catalogue?.orig : catalogue?.dest;
        listed.push({
          service: { kind: "ctb", operator: "CTB", route: pair.route, direction: pair.dir },
          stop: { operator: "CTB", stopId: stop.stopId },
          destination: end ? names(end[0], end[1], end[2] || null) : null,
        });
      }

      // Anything already covered by a departure is dropped by the builder.
      const lines = toLines(arrivals, listed);
      if (payload.failures?.length) throw new PartialArrivalError(lines, payload.failures);
      return lines;
    }
  }
}

/** Every own pole in the scoped group, with a compatibility fallback for older callers. */
export function clusterPoles(cluster: StopCluster): SelectedStop[] {
  return cluster.poles?.length ? cluster.poles : cluster.members;
}

/** One pole fails independently: its observer retries while other poles remain visible. */
export async function fetchPoleLines(
  pole: StopRef,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<LineGroup[]> {
  return fetchStopLines(pole, index, signal, true);
}

/** Native identity, not a printed number, destination name, fare or compass direction. */
function boardingServiceKey(service: ServiceRef): string {
  switch (service.kind) {
    case "kmb": return `KMB:${service.route}:${service.direction}:${service.serviceType}`;
    case "ctb": return `CTB:${service.route}:${service.direction}`;
    case "gmb": return `GMB:${service.routeId}:${service.routeSeq}`;
    case "nlb": return `NLB:${service.routeId}`;
  }
}

/**
 * Retain every native call and annotate arrival-only services independently of fare.
 * Unknown order/price stays unlabelled; repeated final IDs retain their boarding visit.
 * This is used only by opened stop boards, before scoped/joint merging.
 */
export function markArrivalOnly(
  lines: readonly LineGroup[],
  book: FareBook | undefined,
  routes: readonly RouteEntry[] = [],
): LineGroup[] {
  const patterns = new Map<string, RouteEntry[]>();
  for (const route of routes) {
    const key = route.operator === "GMB" ? `GMB:${route.routeId}:${route.routeSeq}`
      : route.operator === "NLB" ? `NLB:${route.routeId}`
      : route.operator === "CTB" ? `CTB:${route.code}:${route.direction}`
      : `KMB:${route.code}:${route.direction}:${route.serviceType ?? 1}`;
    const list = patterns.get(key) ?? [];
    list.push(route);
    patterns.set(key, list);
  }
  const arrivalOnly = (service: ServiceRef, stop: StopRef, destination: LocalizedNames | null, seq: number | null = null): boolean => {
    let candidates = (patterns.get(boardingServiceKey(service)) ?? []).filter(route =>
      !route.stops?.length || route.stops.includes(stop.stopId));
    // A Citybus number/bound can terminate here on one pattern and continue on another.
    // Use the feed's published call position and destination to narrow the native patterns,
    // not the stop's name or the existence of a fare. Contradictory/unknown order fails open.
    const callSeq = service.kind === "ctb" && seq !== null && Number.isInteger(seq) && seq > 0 ? seq : null;
    if (service.kind === "ctb") {
      if (callSeq !== null) candidates = candidates.filter(route => !route.stops?.length || route.stops[callSeq - 1] === stop.stopId);
      const named = candidates.filter(route => samePlace(route.destination, destination));
      if (named.length > 0) candidates = named;
    }
    const finalOnly = candidates.length > 0 && candidates.every(route => {
      const ids = route.stops;
      if (ids?.length) {
        if (callSeq !== null) return ids.length === callSeq && ids.at(-1) === stop.stopId;
        return ids.at(-1) === stop.stopId && !ids.slice(0, -1).includes(stop.stopId);
      }
      return route.endCall?.[0] === stop.stopId && route.endCall[1] === false;
    });
    if (finalOnly) return true;
    if (service.kind === "gmb") return false;
    return boardingFareStatus(book, service.operator, service.route, service.direction,
      stop.stopId, service.kind === "nlb" ? service.routeId : undefined) === "no-boarding";
  };
  return lines.map(line => {
    const arrivals = line.arrivals.map(arrival => ({ ...arrival,
      arrivalOnly: arrival.arrivalOnly === true || arrivalOnly(arrival.service, arrival.stop, arrival.destination, arrival.seq) }));
    return { ...line, arrivals, arrivalOnly: arrivals.length
      ? arrivals.every(arrival => arrival.arrivalOnly)
      : line.arrivalOnly === true || arrivalOnly(line.service, line.stop, line.destination) };
  });
}

/** Fold per-pole line lists into one list for the kerb. */
export function mergePoleLines(perMember: LineGroup[][]): LineGroup[] {
  const departures: StopBoardArrival[] = [];
  const listed: ListedLine<StopRef, LocalizedNames>[] = [];
  for (const line of perMember.flat()) {
    // The same route can serve two members of one cluster; the builder keeps the feed's own
    // departures and folds the duplicate rows, so nothing is counted twice.
    if (line.arrivals.length) departures.push(...line.arrivals);
    else
      listed.push({
        service: line.service,
        stop: line.stop,
        destination: line.destination,
        description: line.description,
        arrivalOnly: line.arrivalOnly,
      });
  }
  return toLines(departures, listed);
}

/** A single pinned line at its own stop (used by the Saved section). */
export async function fetchLineAtStop(
  stop: StopRef,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<LineGroup[]> {
  return fetchStopLines(stop, index, signal);
}

/** One scoped board: own poles plus only matching joint services from the partner's poles. */
export function scopedStopLines(
  plan: readonly StopPoleQuery[],
  answers: readonly (LineGroup[] | undefined)[],
  book?: FareBook,
  routes: readonly RouteEntry[] = [],
): LineGroup[] {
  // LWB uses the KMB stop-ID namespace; keep its company label without rejecting its feed.
  const nativeOperator = (operator: string) => operator === "LWB" ? "KMB" : operator;
  const atPole = (query: StopPoleQuery, answer: LineGroup[] | undefined) => markArrivalOnly((answer ?? []).filter(line =>
    nativeOperator(line.stop.operator) === nativeOperator(query.pole.operator) && line.stop.stopId === query.pole.stopId &&
    line.arrivals.every(a => nativeOperator(a.stop.operator) === nativeOperator(query.pole.operator) && a.stop.stopId === query.pole.stopId)), book, routes);
  const own = plan.flatMap((query, index) => query.own ? atPole(query, answers[index]) : []);
  // The planner already proves the published boarding-call match. A live own feed may
  // omit this route during the partner's operating cycle, or fail independently; neither
  // invalidates the verified partner. Still allow only that partner's exact route/bound.
  const partners = plan.flatMap((query, index) => query.own ? [] : atPole(query, answers[index]).filter(line => {
    const key = jointBoardingKey(line.service);
    return key !== null && query.jointKeys.includes(key);
  }));
  return mergePoleLines([own, partners]);
}
