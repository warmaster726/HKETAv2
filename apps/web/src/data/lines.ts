import {
  boardingFareStatus,
  resolveDeparture,
  entryKey,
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
  serviceKey,
  type Arrival,
  type FareBook,
  type LocalizedNames,
  type StopCluster,
  type SelectedStop,
  type StopRef,
  type RouteEntry,
  type FollowedDepartureContext,
} from "@hkbus/core";
import { buildLines, onePerTime, type JointTable, type LineRow, type ListedLine } from "@hkbus/domain";
import { getJson, relayBase } from "../api.js";
import { gmbResolver, nlbJourneysAt, type StopIndex } from "./stopIndex.js";

/**
 * One line at one stop, with every upcoming departure the operator publishes.
 *
 * The shape and the rules that fill it live in `@hkbus/domain`; this module only fetches the
 * feeds and hands the departures over. `LineGroup` is kept as the name the views already use.
 */
export type StopBoardArrival = Arrival & {
  arrivalOnly?: boolean;
  /** Synthetic no-time call left when GTFS resolves copied pattern predictions. */
  gtfsNoPrediction?: boolean;
  /**
   * Presentation-only: one announced pattern restored from an unresolved duplicate group.
   * The group's `resolution`/`alternatives` stay attached so following remains disabled; only
   * the label is read from this entry's own native pattern.
   */
  announcedPattern?: boolean;
};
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
  // The builder names each grouped row by its first upcoming departure at build time; the
  // stop screens re-read the terminus off that departure again as their clock advances.
  return withJointPartners(
    buildLines({ departures, listed, jointTable: JOINT_TABLE, now: Date.now() }),
  );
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
  read: typeof getJson = getJson,
): Promise<LineGroup[]> {
  switch (stop.operator) {
    case "KMB":
    case "LWB": {
      const payload = await read(kmbUrls.stopEta(stop.stopId), signal);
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
      const payload = await read(nlbUrls.stopEta(stop.stopId), signal);
      const arrivals = parseNlbStopEta(payload, stop.stopId, journeys, [...journeys.keys()], { includeArrivalOnly })
        .map(arrival => ({ ...arrival, arrivalOnly: includeArrivalOnly &&
          (arrival.alternatives ?? [arrival]).every(candidate => candidate.service.kind === "nlb" && journeys.get(candidate.service.routeId)?.endsHere === true) }));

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
      const payload = await read(gmbUrls.stopEta(stop.stopId), signal);
      return toLines(parseGmbStopEta(payload, stop.stopId, gmbResolver(index)));
    }

    case "CTB": {
      const pairs = index.ctbStopRoutes[stop.stopId] ?? [];
      if (pairs.length === 0) return [];

      // One request for every route at this stop, served by the Worker so we never
      // open a connection per route from the browser.
      const routes = [...new Set(pairs.map((p) => p.route))];
      const payload = await read<{ data?: unknown[] }>(
        `${relayBase()}/api/stop-eta?stop=${encodeURIComponent(stop.stopId)}&routes=${encodeURIComponent(routes.join(","))}`,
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
      return toLines(arrivals, listed);
    }
  }
}

/** Every own pole in the scoped group, with a compatibility fallback for older callers. */
export function clusterPoles(cluster: StopCluster): SelectedStop[] {
  return cluster.poles?.length ? cluster.poles : cluster.members;
}

/** Lines at one pole, never throwing — a dead pole must not blank the whole kerb. */
export async function fetchPoleLines(
  pole: StopRef,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<LineGroup[]> {
  return fetchStopLines(pole, index, signal, true).catch(() => [] as LineGroup[]);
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
  followedContext?: FollowedDepartureContext,
): LineGroup[] {
  const finalFor = (arrival: StopBoardArrival): StopBoardArrival => {
    const resolution = resolveDeparture(arrival, routes, followedContext);
    // Explicit drop-off fare evidence remains a fallback, but must not override an earlier
    // visit to a repeated terminal or an unresolved final/through pattern ambiguity.
    const repeatedVisit = resolution.candidates.some(entry => {
      const id = arrival.stop.stopId;
      const end = entry.endCall;
      const ids = entry.stops;
      return (end?.[0] === id && end[1] && (arrival.seq === null || end[2] === undefined || arrival.seq < end[2])) ||
        (ids?.at(-1) === id && ids.slice(0,-1).includes(id) && (arrival.seq === null || arrival.seq < ids.length));
    });
    const service = arrival.service;
    const fareOnly = !repeatedVisit && resolution.status !== "ambiguous" && service.kind !== "gmb" &&
      boardingFareStatus(book, service.operator, service.route, service.direction, arrival.stop.stopId,
        service.kind === "nlb" ? service.routeId : undefined) === "no-boarding";
    return { ...arrival, resolution, journeyAmbiguous: resolution.status === "ambiguous" || arrival.journeyAmbiguous,
      arrivalOnly: resolution.arrivalOnly || fareOnly || (routes.length === 0 && arrival.arrivalOnly === true) };
  };
  return lines.map(line => {
    const arrivals = line.arrivals.map(finalFor);
    const emptyCall: StopBoardArrival = {service:line.service,stop:line.stop,destination:line.destination ?? names(null,null,null),
      remark:null,state:"no-signal",etaIso:null,etaSeq:1,seq:null,dataTimestamp:null};
    return { ...line, arrivals, arrivalOnly: arrivals.length
      ? arrivals.every(arrival => arrival.arrivalOnly)
      : line.arrivalOnly === true || finalFor(emptyCall).arrivalOnly };
  });
}

/**
 * Link exact same-feed/same-time copies across native patterns as one unresolved observation.
 * This is deliberately a no-selection rule: schedule windows never suppress a row or choose
 * which live vehicle produced the shared ETA.
 */
export function groupDuplicateEtaAmbiguities(
  lines: readonly LineGroup[], routes: readonly RouteEntry[], followedContext?: FollowedDepartureContext,
): LineGroup[] {
  const groups = new Map<string, StopBoardArrival[]>();
  for (const line of lines) for (const parent of line.arrivals) {
    const observations = parent.alternatives?.length ? parent.alternatives as readonly StopBoardArrival[] : [parent];
    for (const observation of observations) {
      const service = observation.service;
      if (!observation.etaIso) continue;
      if (service.kind !== "kmb" && service.kind !== "ctb") continue;
      const lineKey = `${service.operator}:${service.route}:${service.direction}`;
      const key = JSON.stringify([lineKey, observation.stop.operator, observation.stop.stopId,
        observation.etaIso, observation.state, observation.dataTimestamp, observation.remark?.en ?? "",
        observation.remark?.tc ?? ""]);
      groups.set(key, [...(groups.get(key) ?? []), observation]);
    }
  }

  const replacements = new Map<StopBoardArrival, {
    alternatives: StopBoardArrival[];
    resolution: ReturnType<typeof resolveDeparture>;
  }>();
  for (const observations of groups.values()) {
    const identities = new Set(observations.map(observation => {
      const service = observation.service;
      if (service.kind === "kmb") return `${service.operator}:${service.route}:${service.direction}:${service.serviceType}`;
      if (service.kind !== "ctb") return "";
      const candidates = resolveDeparture({...observation, alternatives: undefined, resolution: undefined}, routes, followedContext)
        .candidates.map(entryKey).sort();
      return `${service.operator}:${service.route}:${service.direction}:${candidates.join("|")}`;
    }));
    if (identities.size < 2) continue;
    const alternatives = [...new Set(observations)];
    const first = alternatives[0];
    if (!first) continue;
    const resolution = resolveDeparture({...first, alternatives, journeyAmbiguous: true, resolution: undefined}, routes, followedContext);
    const group = {alternatives, resolution};
    for (const observation of alternatives) replacements.set(observation, group);
  }

  if (!replacements.size) return [...lines];
  return lines.map(line => ({...line, arrivals: line.arrivals.map(parent => {
    const observations = parent.alternatives?.length ? parent.alternatives as readonly StopBoardArrival[] : [parent];
    const group = observations.map(observation => replacements.get(observation)).find(Boolean);
    return group ? {...parent, alternatives: group.alternatives, resolution: group.resolution, journeyAmbiguous: true} : parent;
  })}));
}

/** Stable identity of one native ETA observation, for duplicate grouping and presentation. */
function observationKey(arrival: Arrival): string {
  return JSON.stringify([
    serviceKey(arrival.service),
    arrival.stop.operator,
    arrival.stop.stopId,
    arrival.seq,
    arrival.etaSeq,
    arrival.etaIso,
    arrival.state,
    arrival.destination.en,
    arrival.destination.tc,
    arrival.arrivalOnly === true,
    arrival.dataTimestamp,
    arrival.remark?.en ?? "",
    arrival.remark?.tc ?? "",
  ]);
}

function uniqueObservations(observations: readonly StopBoardArrival[]): StopBoardArrival[] {
  const seen = new Set<string>();
  const out: StopBoardArrival[] = [];
  for (const observation of observations) {
    const key = observationKey(observation);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(observation);
  }
  return out;
}

/**
 * Resolve the whole duplicate group, not just the representative that survived folding.
 * A local-follow resolution is session context and cannot be recomputed here.
 */
function duplicateGroupResolution(
  arrival: StopBoardArrival,
  alternatives: readonly StopBoardArrival[],
  catalogue: readonly RouteEntry[],
): ReturnType<typeof resolveDeparture> | undefined {
  if (arrival.resolution?.resolutionSource === "local-follow") return arrival.resolution;
  if (!catalogue.length) return arrival.resolution;
  const first = alternatives[0]!;
  return resolveDeparture(
    { ...first, alternatives, journeyAmbiguous: true, resolution: undefined },
    catalogue,
  );
}

/** The same physical feed record across native patterns, as grouped by the stop-board resolver. */
function duplicateEtaKey(arrival: Arrival): string {
  const service = arrival.service;
  const line = service.kind === "kmb" || service.kind === "ctb"
    ? `${service.operator}:${service.route}:${service.direction}`
    : "";
  return JSON.stringify([
    line,
    arrival.stop.operator,
    arrival.stop.stopId,
    arrival.etaIso,
    arrival.state,
    arrival.dataTimestamp,
    arrival.remark?.en ?? "",
    arrival.remark?.tc ?? "",
  ]);
}

/** KMB announces `service_type`; a Citybus pattern is identified by its native call candidates. */
function duplicateIdentity(arrival: Arrival, catalogue: readonly RouteEntry[]): string {
  const service = arrival.service;
  if (service.kind === "kmb") {
    return `${service.operator}:${service.route}:${service.direction}:${service.serviceType}`;
  }
  if (service.kind !== "ctb") return "";
  const candidates = catalogue.length
    ? resolveDeparture({ ...arrival, alternatives: undefined, resolution: undefined }, catalogue)
      .candidates.map(entryKey).sort()
    : [];
  return `${service.operator}:${service.route}:${service.direction}:${candidates.join("|")}`;
}

/**
 * One row per actual ETA when the pattern is resolved; otherwise every announced entry.
 *
 * `onePerTime` and `dropCopies` keep a duplicated ETA to one displayed row. That is right when
 * the shared resolution identifies one pattern: the row speaks for the resolved journey. When
 * the pattern stays ambiguous or unknown, one row would hide the only evidence the rider has —
 * which pattern each published record announced — so the native observations are restored and
 * flagged for announced-pattern labels. The group's resolution and alternatives stay attached,
 * so following and filtering keep treating the entries as one unresolved observation.
 *
 * The grouping is repeated here rather than assumed from `groupDuplicateEtaAmbiguities`, so
 * every caller (stop board, saved board, tests) gets the same answer even when it hands over
 * raw feed rows.
 */
export function presentArrivals(
  arrivals: readonly StopBoardArrival[],
  catalogue: readonly RouteEntry[] = [],
): StopBoardArrival[] {
  const collapsed = onePerTime(arrivals);
  const groups = new Map<string, StopBoardArrival[]>();
  for (const arrival of collapsed) {
    if (!arrival.etaIso) continue;
    if (arrival.service.kind !== "kmb" && arrival.service.kind !== "ctb") continue;
    const key = duplicateEtaKey(arrival);
    groups.set(key, [...(groups.get(key) ?? []), arrival]);
  }

  const out: StopBoardArrival[] = [];
  const emitted = new Set<string>();
  for (const arrival of collapsed) {
    const groupKey = arrival.etaIso && (arrival.service.kind === "kmb" || arrival.service.kind === "ctb")
      ? duplicateEtaKey(arrival)
      : null;
    const rows = groupKey ? groups.get(groupKey) ?? [arrival] : [arrival];
    const observations = uniqueObservations(rows.flatMap(row =>
      row.alternatives?.length ? [...row.alternatives] as StopBoardArrival[] : [row]));
    const duplicate = observations.length > 1 &&
      observations.every(observation => observation.service.kind === "kmb" || observation.service.kind === "ctb") &&
      new Set(observations.map(observation => duplicateIdentity(observation, catalogue))).size > 1;
    if (!duplicate || !groupKey) {
      out.push(arrival);
      continue;
    }
    const resolution = duplicateGroupResolution(arrival, observations, catalogue);
    if (resolution?.status === "resolved") {
      out.push(arrival);
      continue;
    }
    if (emitted.has(groupKey)) continue;
    emitted.add(groupKey);
    for (const observation of observations) {
      out.push({
        ...observation,
        alternatives: observations,
        resolution,
        journeyAmbiguous: true,
        arrivalOnly: arrival.arrivalOnly,
        gtfsNoPrediction: arrival.gtfsNoPrediction,
        announcedPattern: true,
      });
    }
  }
  return out;
}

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
  read: typeof getJson = getJson,
): Promise<LineGroup[]> {
  return fetchStopLines(stop, index, signal, false, read);
}

/** One scoped board: own poles plus only matching joint services from the partner's poles. */
export function scopedStopLines(
  plan: readonly StopPoleQuery[],
  answers: readonly (LineGroup[] | undefined)[],
  book?: FareBook,
  routes: readonly RouteEntry[] = [],
  followedContext?: FollowedDepartureContext,
): LineGroup[] {
  // LWB uses the KMB stop-ID namespace; keep its company label without rejecting its feed.
  const nativeOperator = (operator: string) => operator === "LWB" ? "KMB" : operator;
  const atPole = (query: StopPoleQuery, answer: LineGroup[] | undefined) => {
    const matching = (answer ?? []).filter(line =>
      nativeOperator(line.stop.operator) === nativeOperator(query.pole.operator) && line.stop.stopId === query.pole.stopId &&
      line.arrivals.every(a => nativeOperator(a.stop.operator) === nativeOperator(query.pole.operator) && a.stop.stopId === query.pole.stopId));
    return markArrivalOnly(groupDuplicateEtaAmbiguities(matching, routes, followedContext), book, routes, followedContext);
  };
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
