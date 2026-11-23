import {
  boardingFareStatus,
  evaluateGtfsScheduleEvidence,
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
  type Arrival,
  type FareBook,
  type LocalizedNames,
  type StopCluster,
  type SelectedStop,
  type StopRef,
  type RouteEntry,
} from "@hkbus/core";
import { buildLines, type JointTable, type LineRow, type ListedLine } from "@hkbus/domain";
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
): LineGroup[] {
  const finalFor = (arrival: StopBoardArrival): StopBoardArrival => {
    const recalculated = resolveDeparture(arrival, routes);
    const priorGtfs = arrival.resolution?.resolutionSource === "td-gtfs" && arrival.resolution.entry &&
      recalculated.candidates.some(candidate => entryKey(candidate) === entryKey(arrival.resolution!.entry!))
      ? arrival.resolution
      : null;
    const resolution = priorGtfs ?? recalculated;
    const gtfsResolved = resolution.resolutionSource === "td-gtfs" && Boolean(resolution.entry);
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
    return { ...arrival, resolution, journeyAmbiguous: gtfsResolved ? false : resolution.status === "ambiguous" || arrival.journeyAmbiguous,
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

interface PatternDuplicateObservation {
  lineIndex: number;
  parent: StopBoardArrival;
  observation: StopBoardArrival;
  arrivalOnly: boolean;
}

function duplicateLineKey(arrival: Arrival): string | null {
  const service = arrival.service;
  return service.kind === "kmb" || service.kind === "ctb"
    ? `${service.operator}:${service.route}:${service.direction}`
    : null;
}

function operatorPatternKey(arrival: Arrival, routes: readonly RouteEntry[]): string | null {
  const service = arrival.service;
  if (service.kind === "kmb") {
    return `${service.operator}:${service.route}:${service.direction}:${service.serviceType}`;
  }
  if (service.kind !== "ctb") return null;
  const native = resolveDeparture({...arrival, alternatives: undefined, resolution: undefined}, routes);
  const candidates = native.candidates.map(entryKey).sort();
  return candidates.length
    ? `CTB:${service.route}:${service.direction}:${candidates.join("|")}`
    : null;
}

function destinationKey(destination: LocalizedNames | null | undefined): string {
  return (destination?.en || destination?.tc || "").trim().toUpperCase();
}

function duplicateEtaKey(arrival: Arrival): string | null {
  const line = duplicateLineKey(arrival);
  if (!line || !arrival.etaIso) return null;
  /*
   * Pattern-local sequence, ETA rank and destination may differ across copies. Group only the
   * same operator feed's exact physical pole/time/source record; KMB/LWB or CTB in one joint
   * row stay independent because those can be separate vehicles.
   */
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

/**
 * Resolve only exact same-line, same-feed duplicate ETA records across native patterns. Operator
 * route/sequence evidence is evaluated first; GTFS is consulted only where it cannot establish
 * one pattern. A precise origin/terminal window is stronger evidence; an intermediate route
 * envelope is only a best fit and does not prove which vehicle generated the copy. KMB/LWB and
 * CTB pattern-local sequences need not match, so each observation is checked against its own
 * reviewed stop list. A lone ETA is never suppressed; an unsupported duplicate becomes a no-time
 * placeholder so its pattern still reads as "No prediction". Joint partners remain separate feeds.
 */
function resolveGtfsDuplicatePatterns(
  lines: readonly LineGroup[],
  routes: readonly RouteEntry[],
): LineGroup[] {
  if (!routes.some(route => route.gtfsSchedule) || !lines.length) return [...lines];
  const groups = new Map<string, PatternDuplicateObservation[]>();
  for (const [lineIndex, line] of lines.entries()) {
    for (const parent of line.arrivals) {
      if (parent.service.kind !== "kmb" && parent.service.kind !== "ctb") continue;
      const observations = parent.alternatives?.length
        ? parent.alternatives as readonly StopBoardArrival[]
        : [parent];
      for (const observation of observations) {
        const ref: PatternDuplicateObservation = {
          lineIndex,
          parent,
          observation,
          arrivalOnly: observation.arrivalOnly ?? parent.arrivalOnly ?? false,
        };
        const key = duplicateEtaKey(observation);
        if (key) groups.set(key, [...(groups.get(key) ?? []), ref]);
      }
    }
  }

  const suppressed = new Set<StopBoardArrival>();
  const gtfsResolution = new Map<StopBoardArrival, ReturnType<typeof resolveDeparture>>();
  const ambiguousResolution = new Map<StopBoardArrival, {
    alternatives: StopBoardArrival[];
    resolution: ReturnType<typeof resolveDeparture>;
  }>();
  const suppressedRefs: PatternDuplicateObservation[] = [];
  for (const refs of groups.values()) {
    const byPattern = new Map<string, PatternDuplicateObservation[]>();
    let missingPattern = false;
    for (const ref of refs) {
      const key = operatorPatternKey(ref.observation, routes);
      if (!key) {
        missingPattern = true;
        break;
      }
      byPattern.set(key, [...(byPattern.get(key) ?? []), ref]);
    }
    // A pattern that contributed more than one identical-looking row is not safe to collapse;
    // neither is a duplicate set whose native pattern identity is missing.
    if (missingPattern || byPattern.size < 2 || [...byPattern.values()].some(rows => rows.length !== 1)) continue;
    const uniqueRefs = [...byPattern.values()].flatMap(rows => rows[0] ? [rows[0]] : []);
    if (uniqueRefs.length !== byPattern.size) continue;

    const scored = uniqueRefs.map(ref => {
      const native = resolveDeparture({
        ...ref.observation,
        alternatives: undefined,
        journeyAmbiguous: false,
        resolution: undefined,
      }, routes);
      const candidate = native.candidates.length === 1 ? native.candidates[0] : null;
      const evaluation = candidate
        ? evaluateGtfsScheduleEvidence(candidate.gtfsSchedule, ref.observation)
        : null;
      const fit = evaluation?.fit === "supported" ? "supported"
        : evaluation?.fit === "outside-window" ? "outside-window" : null;
      return {ref, fit};
    });
    const alternatives = scored.map(row => row.ref.observation);
    const representative = scored[0]?.ref.observation;
    if (!representative) continue;
    const groupResolution = resolveDeparture({
      ...representative,
      alternatives,
      journeyAmbiguous: true,
      resolution: undefined,
    }, routes);

    // Keep copied native rows linked as one unresolved observation unless precise evidence can
    // actually select a pattern. Without this annotation the individual service_type rows would
    // each look natively unique and accidentally become followable on their own.
    if (groupResolution.resolutionSource !== "td-gtfs" || !groupResolution.entry) {
      const group = {alternatives, resolution: groupResolution};
      for (const row of scored) ambiguousResolution.set(row.ref.observation, group);
    }

    if (scored.some(row => row.fit === null)) continue;
    const supported = scored.filter(row => row.fit === "supported");
    const unsupported = scored.filter(row => row.fit === "outside-window");
    if (supported.length !== 1 || unsupported.length === 0) continue;

    const winner = supported[0]?.ref;
    if (!winner || groupResolution.resolutionSource !== "td-gtfs" || !groupResolution.entry) continue;

    gtfsResolution.set(winner.observation, groupResolution);
    for (const row of unsupported) {
      suppressed.add(row.ref.observation);
      suppressedRefs.push(row.ref);
    }
  }

  if (!suppressed.size && !ambiguousResolution.size) return [...lines];
  const output = lines.map(line => {
    const arrivals: StopBoardArrival[] = [];
    for (const parent of line.arrivals) {
      if (parent.service.kind !== "kmb" && parent.service.kind !== "ctb") {
        arrivals.push(parent);
        continue;
      }
      const observations = parent.alternatives?.length
        ? parent.alternatives as readonly StopBoardArrival[]
        : [parent];
      const remaining = observations.filter(observation => !suppressed.has(observation));
      if (remaining.length === observations.length) {
        const ambiguous = observations.map(observation => ambiguousResolution.get(observation)).find(Boolean);
        if (ambiguous) {
          arrivals.push({...parent, alternatives: ambiguous.alternatives, resolution: ambiguous.resolution, journeyAmbiguous: true});
          continue;
        }
        const preserved = observations.length === 1 ? gtfsResolution.get(observations[0]!) : undefined;
        arrivals.push(preserved
          ? {...parent, resolution: preserved, journeyAmbiguous: false}
          : parent);
      } else if (remaining.length === 1) {
        const observation = remaining[0]!;
        const resolution = gtfsResolution.get(observation);
        arrivals.push({
          ...observation,
          alternatives: undefined,
          resolution,
          journeyAmbiguous: resolution?.resolutionSource === "td-gtfs" ? false : observation.journeyAmbiguous,
        });
      } else if (remaining.length > 1) {
        const ambiguous = remaining.map(observation => ambiguousResolution.get(observation)).find(Boolean);
        arrivals.push({
          ...parent,
          alternatives: ambiguous?.alternatives ?? remaining,
          resolution: ambiguous?.resolution,
          journeyAmbiguous: true,
        });
      }
    }
    return {...line, arrivals, state: arrivals.length ? line.state : "no-signal" as const};
  });

  const hasPrediction = new Set<string>();
  for (const line of output) for (const arrival of line.arrivals) {
    const observations = arrival.alternatives?.length ? arrival.alternatives : [arrival];
    for (const observation of observations) {
      const pattern = operatorPatternKey(observation, routes);
      if (pattern && observation.etaIso) {
        hasPrediction.add(JSON.stringify([
          pattern,
          observation.stop.operator,
          observation.stop.stopId,
          observation.seq,
          destinationKey(observation.destination),
        ]));
      }
    }
  }
  const placeholders = new Map<string, {lineIndex: number; arrival: StopBoardArrival}>();
  for (const ref of suppressedRefs) {
    const observation = ref.observation;
    const pattern = operatorPatternKey(observation, routes);
    if (!pattern) continue;
    const key = JSON.stringify([
      pattern,
      observation.stop.operator,
      observation.stop.stopId,
      observation.seq,
      destinationKey(observation.destination),
    ]);
    if (hasPrediction.has(key) || placeholders.has(key)) continue;
    placeholders.set(key, {
      lineIndex: ref.lineIndex,
      arrival: {
        ...observation,
        etaSeq: 1,
        etaIso: null,
        remark: null,
        state: "no-signal",
        dataTimestamp: null,
        alternatives: undefined,
        resolution: undefined,
        journeyAmbiguous: false,
        arrivalOnly: ref.arrivalOnly,
        gtfsNoPrediction: true,
      },
    });
  }
  for (const {lineIndex, arrival} of placeholders.values()) {
    const line = output[lineIndex];
    if (line) output[lineIndex] = {...line, arrivals: [...line.arrivals, arrival]};
  }
  return output;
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
): LineGroup[] {
  // LWB uses the KMB stop-ID namespace; keep its company label without rejecting its feed.
  const nativeOperator = (operator: string) => operator === "LWB" ? "KMB" : operator;
  const atPole = (query: StopPoleQuery, answer: LineGroup[] | undefined) => {
    const matching = (answer ?? []).filter(line =>
      nativeOperator(line.stop.operator) === nativeOperator(query.pole.operator) && line.stop.stopId === query.pole.stopId &&
      line.arrivals.every(a => nativeOperator(a.stop.operator) === nativeOperator(query.pole.operator) && a.stop.stopId === query.pole.stopId));
    return markArrivalOnly(resolveGtfsDuplicatePatterns(matching, routes), book, routes);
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
