/**
 * Journey search: round-based, in the style of RAPTOR (each round allows one more vehicle
 * ride). Every reachable arrival is kept per round, so the result holds the fewest-ride answer
 * and the fastest answer for each ride count, not just one winner.
 *
 * Times are minutes from "now". Nothing here talks to the network: the caller supplies the
 * nodes and patterns it has already loaded, which keeps the search deterministic and testable.
 */
import {
  BUS_ACCESS_M,
  BUS_DWELL_MIN,
  BUS_M_PER_MIN,
  BUS_TRANSFER_BUFFER_MIN,
  MAX_RIDES,
  MTR_ACCESS_M,
  MTR_INTERCHANGE_BUFFER_MIN,
  MTR_LINK_WALK_MIN,
  TRANSFER_WALK_M,
  WALK_ONLY_MAX_M,
  streetMetres,
  walkMinutes,
} from "./model.js";
import { isMtrLink } from "./mtr.js";
import { nextDeparture } from "./service.js";
import { journeyFare } from "./fare.js";
import { ALL_TRANSPORT, nodeAllowed, patternAllowed, type TransportFilter } from "./filter.js";
import type {
  JourneyLeg,
  PlanMode,
  PlanNode,
  PlanPattern,
  PlanPoint,
  PlannedJourney,
} from "./types.js";

export interface PlanRequest {
  origin: PlanPoint;
  destination: PlanPoint;
  nodes: readonly PlanNode[];
  patterns: readonly PlanPattern[];
  /** Search depth, 1–3 rides. */
  maxRides?: number;
  /** Cap on returned journeys before ranking. */
  maxJourneys?: number;
  /** Minutes from now at which the journey starts. Default 0 (leave now). */
  startMin?: number;
  /** Means of transport allowed. Default: all of them. */
  transport?: TransportFilter;
  /** Longest walk between two different stops on a transfer, in street metres. */
  transferWalkM?: number;
  /** Minutes after midnight (Hong Kong) at which "now" falls; needed for published timings. */
  clockBaseMin?: number;
}

export interface ArriveByRequest extends PlanRequest {
  /** Minutes from now by which the rider must arrive. */
  arriveByMin: number;
  /** How far before the deadline departures are tried, in minutes. Default 120. */
  searchWindowMin?: number;
  /** Spacing of the departure times tried, in minutes. Default 10. */
  stepMin?: number;
}

interface Label {
  node: string;
  t: number;
  prev: Label | null;
  leg: JourneyLeg;
}

interface Footpath {
  metres: number;
  minutes: number;
  bufferMin: number;
}

/** Search-time travel estimate for one bus pattern segment. */
export function busSegmentMinutes(a: PlanPoint, b: PlanPoint): number {
  return streetMetres(a, b) / BUS_M_PER_MIN + BUS_DWELL_MIN;
}

/**
 * Cumulative in-vehicle minutes along a bus pattern, from its published stop order and the
 * coordinates of each call. This is an estimate: HK buses have no published running times.
 */
export function busCumulativeMinutes(points: readonly PlanPoint[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) {
    out.push(out[i - 1]! + busSegmentMinutes(points[i - 1]!, points[i]!));
  }
  return out;
}

function footpath(a: PlanNode, b: PlanNode, maxWalkM: number): Footpath | null {
  if (a.id === b.id) {
    // The same kerb or station for a different vehicle: no walk, only the change itself.
    return {
      metres: 0,
      minutes: 0,
      bufferMin: a.kind === "mtr" ? MTR_INTERCHANGE_BUFFER_MIN : BUS_TRANSFER_BUFFER_MIN,
    };
  }
  if (a.kind === "mtr" && b.kind === "mtr" && isMtrLink(a.id, b.id)) {
    return { metres: streetMetres(a, b), minutes: MTR_LINK_WALK_MIN, bufferMin: 0 };
  }
  // Different stops or stations: walking between nearby poles is a valid transfer, provided
  // the walk stays within the transfer radius. MTR linked stations take the fixed link time
  // above; anything farther is not offered as a walking change.
  const metres = streetMetres(a, b);
  if (metres > maxWalkM) return null;
  return { metres, minutes: walkMinutes(metres), bufferMin: BUS_TRANSFER_BUFFER_MIN };
}

/**
 * How long a rider waits at `node` when they arrive at clock time `atClock` (minutes after
 * midnight). A live prediction wins; otherwise the next published departure past this call; a
 * pattern with published timing but no departure left today returns null, which is no boarding.
 */
function waitFor(pattern: PlanPattern, node: string, atClock: number): number | null {
  const live = pattern.liveWaitMin?.[node];
  if (live !== undefined) return live;
  if (!pattern.departuresMin) return pattern.waitMin;
  const index = pattern.stops.indexOf(node);
  if (index < 0) return null;
  // A departure leaves the origin at d and reaches this call at d + offset.
  const offset = pattern.cumMin[index]!;
  const next = nextDeparture(pattern.departuresMin, atClock - offset);
  return next === null ? null : next + offset - atClock;
}

/**
 * The same legs with every ride's wait recomputed from when the rider actually reaches it, so a
 * changed route still waits for the real next vehicle. Null when a scheduled ride is no longer
 * running at that time.
 */
function retime(
  legs: readonly JourneyLeg[],
  start: number,
  clockBase: number,
): JourneyLeg[] | null {
  let t = start;
  const out: JourneyLeg[] = [];
  for (const leg of legs) {
    if (leg.kind === "walk") {
      t += leg.minutes + leg.bufferMin;
      out.push(leg);
      continue;
    }
    const wait = waitFor(leg.pattern, leg.boardNode, clockBase + t);
    if (wait === null) return null;
    out.push({ ...leg, waitMin: wait });
    t += wait + leg.rideMin;
  }
  return out;
}

export function planJourneys(request: PlanRequest): PlannedJourney[] {
  const maxRides = Math.max(1, Math.min(MAX_RIDES, request.maxRides ?? MAX_RIDES));
  const maxJourneys = request.maxJourneys ?? 60;
  const start = Math.max(0, request.startMin ?? 0);
  const clockBase = request.clockBaseMin ?? 0;
  const filter = request.transport ?? ALL_TRANSPORT;
  const maxWalkM = request.transferWalkM ?? TRANSFER_WALK_M;

  // Switched-off operators are removed up front, so they cannot be boarded, alighted at, or used
  // as a walking transfer.
  const nodes = request.nodes.filter((node) => nodeAllowed(node.id, filter));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const patterns = request.patterns.filter(
    (pattern) =>
      patternAllowed(pattern, filter) && pattern.stops.every((stop) => nodeById.has(stop)),
  );

  // Which (pattern, call index) pairs a rider can board at a node.
  const boardable = new Map<string, Array<{ pattern: PlanPattern; index: number }>>();
  for (const pattern of patterns) {
    for (let index = 0; index < pattern.stops.length - 1; index++) {
      const node = pattern.stops[index]!;
      const list = boardable.get(node) ?? [];
      list.push({ pattern, index });
      boardable.set(node, list);
    }
  }

  const footpathCache = new Map<string, Array<{ node: string; walk: Footpath }>>();
  const footpaths = (nodeId: string): Array<{ node: string; walk: Footpath }> => {
    const cached = footpathCache.get(nodeId);
    if (cached) return cached;
    const from = nodeById.get(nodeId)!;
    const out: Array<{ node: string; walk: Footpath }> = [];
    for (const other of nodes) {
      const walk = footpath(from, other, maxWalkM);
      if (walk) out.push({ node: other.id, walk });
    }
    footpathCache.set(nodeId, out);
    return out;
  };

  const accessFor = (point: PlanPoint) =>
    nodes.flatMap((node) => {
      const metres = streetMetres(point, node);
      const limit = node.kind === "mtr" ? MTR_ACCESS_M : BUS_ACCESS_M;
      return metres <= limit ? [{ node, metres, minutes: walkMinutes(metres) }] : [];
    });

  const access = accessFor(request.origin);
  const egress = accessFor(request.destination);

  // labels[k]: the best arrival at each node using exactly k rides (or fewer via transfers).
  const labels: Array<Map<string, Label>> = [];
  const bestT = new Map<string, number>();
  const round0 = new Map<string, Label>();
  labels.push(round0);
  for (const { node, metres, minutes } of access) {
    const label: Label = {
      node: node.id,
      t: start + minutes,
      prev: null,
      leg: {
        kind: "walk",
        purpose: "access",
        from: null,
        to: node.id,
        metres,
        minutes,
        bufferMin: 0,
      },
    };
    const known = round0.get(node.id);
    if (!known || label.t < known.t) round0.set(node.id, label);
  }
  for (const [node, label] of round0) bestT.set(node, label.t);

  for (let k = 1; k <= maxRides; k++) {
    const current = new Map<string, Label>();
    labels.push(current);
    const marked = [...labels[k - 1]!.keys()];

    // Patterns to scan this round: each one from its earliest marked call.
    const scan = new Map<PlanPattern, number>();
    for (const node of marked) {
      for (const { pattern, index } of boardable.get(node) ?? []) {
        const earliest = scan.get(pattern);
        if (earliest === undefined || index < earliest) scan.set(pattern, index);
      }
    }

    const ridden: string[] = [];
    for (const [pattern, startIndex] of scan) {
      // Board at the earliest call of this pattern that has a label from the previous round.
      let boardIndex = -1;
      let base: Label | undefined;
      let wait = 0;
      for (let i = startIndex; i < pattern.stops.length - 1; i++) {
        const candidate = labels[k - 1]!.get(pattern.stops[i]!);
        if (!candidate) continue;
        const next = waitFor(pattern, pattern.stops[i]!, clockBase + candidate.t);
        // No departure left at this call: a later call of the same pattern may still be served.
        if (next === null) continue;
        boardIndex = i;
        base = candidate;
        wait = next;
        break;
      }
      if (boardIndex < 0 || !base) continue;

      const boardNode = pattern.stops[boardIndex]!;
      const departs = base.t + wait;
      for (let j = boardIndex + 1; j < pattern.stops.length; j++) {
        const node = pattern.stops[j]!;
        const arrives = departs + (pattern.cumMin[j]! - pattern.cumMin[boardIndex]!);
        const prior = bestT.get(node);
        if (prior !== undefined && prior <= arrives) continue;
        const here = current.get(node);
        if (here && here.t <= arrives) continue;
        const rideMin = pattern.cumMin[j]! - pattern.cumMin[boardIndex]!;
        current.set(node, {
          node,
          t: arrives,
          prev: base,
          leg: {
            kind: "ride",
            pattern,
            boardNode,
            alightNode: node,
            boardIndex,
            alightIndex: j,
            waitMin: wait,
            rideMin,
            segments: j - boardIndex,
          },
        });
        ridden.push(node);
      }
    }

    // One footpath step from every node reached by a ride this round.
    for (const node of ridden) {
      const arrived = current.get(node);
      if (!arrived) continue;
      for (const { node: next, walk } of footpaths(node)) {
        const t = arrived.t + walk.minutes + walk.bufferMin;
        const prior = bestT.get(next);
        if (prior !== undefined && prior <= t) continue;
        const here = current.get(next);
        if (here && here.t <= t) continue;
        current.set(next, {
          node: next,
          t,
          prev: arrived,
          leg: {
            kind: "walk",
            purpose: "transfer",
            from: node,
            to: next,
            metres: walk.metres,
            minutes: walk.minutes,
            bufferMin: walk.bufferMin,
          },
        });
      }
    }

    for (const [node, label] of current) {
      const prior = bestT.get(node);
      if (prior === undefined || label.t < prior) bestT.set(node, label.t);
    }
  }

  const journeys: PlannedJourney[] = [];
  const seen = new Set<string>();

  for (let k = 0; k <= maxRides; k++) {
    for (const { node, metres, minutes } of egress) {
      const label = labels[k]!.get(node.id);
      if (!label) continue;
      const legs = chainLegs(label);
      legs.push({
        kind: "walk",
        purpose: "egress",
        from: node.id,
        to: null,
        metres,
        minutes,
        bufferMin: 0,
      });
      const journey = summarise(legs);
      if (journey.rides === 0) continue;
      const signature = legSignature(legs);
      if (seen.has(signature)) continue;
      seen.add(signature);
      journeys.push(journey);
    }
  }

  // The search keeps one route per arrival, so two routes that serve the same calls at the same
  // time would hide each other. Offer each ride's alternatives over the same calls as well: the
  // rider can then compare fares and services, not just the first route the search happened on.
  const base = [...journeys];
  for (const journey of base) {
    for (let legIndex = 0; legIndex < journey.legs.length; legIndex++) {
      const leg = journey.legs[legIndex]!;
      if (leg.kind !== "ride") continue;
      let added = 0;
      for (const candidate of boardable.get(leg.boardNode) ?? []) {
        if (candidate.pattern === leg.pattern || added >= MAX_ALTERNATIVES_PER_RIDE) continue;
        const alightIndex = candidate.pattern.stops.indexOf(leg.alightNode, candidate.index + 1);
        if (alightIndex < 0) continue;
        const rideMin =
          candidate.pattern.cumMin[alightIndex]! - candidate.pattern.cumMin[candidate.index]!;
        const swapped: JourneyLeg = {
          kind: "ride",
          pattern: candidate.pattern,
          boardNode: leg.boardNode,
          alightNode: leg.alightNode,
          boardIndex: candidate.index,
          alightIndex,
          waitMin: 0,
          rideMin,
          segments: alightIndex - candidate.index,
        };
        const swappedLegs = journey.legs.map((item, index) =>
          index === legIndex ? swapped : item,
        );
        // Every wait after the swap is recomputed, so the variant's times are its own.
        const legs = retime(swappedLegs, start, clockBase);
        if (!legs) continue;
        const variant = summarise(legs);
        const signature = legSignature(legs);
        if (seen.has(signature)) continue;
        seen.add(signature);
        journeys.push(variant);
        added += 1;
      }
    }
  }

  // Walking on its own, when the two points are close enough to be a sensible answer.
  const direct = streetMetres(request.origin, request.destination);
  if (direct <= WALK_ONLY_MAX_M) {
    journeys.push(
      summarise([
        {
          kind: "walk",
          purpose: "access",
          from: null,
          to: null,
          metres: direct,
          minutes: walkMinutes(direct),
          bufferMin: 0,
        },
      ]),
    );
  }

  return journeys
    .sort((a, b) => a.totalMin - b.totalMin || a.transfers - b.transfers)
    .slice(0, maxJourneys)
    .map((journey, index) => ({
      ...journey,
      id: `j${index}`,
      departMin: start,
      arriveMin: start + journey.totalMin,
    }));
}

/**
 * Journeys that reach the destination by a deadline. The search is forward in time, so this
 * tries departures from the deadline backwards, every `stepMin`, and keeps each route at its
 * latest departure that still arrives in time. A route is never kept if it arrives late.
 */
export function planJourneysArriveBy(request: ArriveByRequest): PlannedJourney[] {
  const window = Math.max(0, request.searchWindowMin ?? 120);
  const step = Math.max(1, request.stepMin ?? 10);
  const deadline = request.arriveByMin;
  const earliest = Math.max(0, deadline - window);

  const best = new Map<string, PlannedJourney>();
  for (let depart = deadline; depart >= earliest - 1e-9; depart -= step) {
    const startMin = Math.max(earliest, depart);
    const found = planJourneys({ ...request, startMin, maxJourneys: 80 });
    for (const journey of found) {
      if (journey.arriveMin > deadline + 1e-9) continue;
      const key = legSignature(journey.legs);
      const prior = best.get(key);
      // The latest departure wins; for the same departure, the earliest arrival.
      if (
        !prior ||
        journey.departMin > prior.departMin ||
        (journey.departMin === prior.departMin && journey.arriveMin < prior.arriveMin)
      ) {
        best.set(key, journey);
      }
    }
    if (startMin === earliest) break;
  }

  return [...best.values()]
    .sort((a, b) => a.arriveMin - b.arriveMin || b.departMin - a.departMin)
    .slice(0, 60)
    .map((journey, index) => ({ ...journey, id: `j${index}` }));
}

/** A key for one journey's ordered legs, used to drop repeats. */
function legSignature(legs: readonly JourneyLeg[]): string {
  return legs
    .map((leg) =>
      leg.kind === "ride"
        ? `r:${leg.pattern.id}:${leg.boardNode}>${leg.alightNode}`
        : `w:${leg.purpose}:${leg.from ?? "o"}>${leg.to ?? "d"}`,
    )
    .join("|");
}

/** Alternatives offered per ride, so one busy corridor cannot crowd out the rest. */
const MAX_ALTERNATIVES_PER_RIDE = 4;

/** Legs from the origin to a label, in travel order. */
function chainLegs(label: Label): JourneyLeg[] {
  const legs: JourneyLeg[] = [];
  for (let cur: Label | null = label; cur; cur = cur.prev) legs.push(cur.leg);
  return legs.reverse();
}

function summarise(legs: JourneyLeg[]): PlannedJourney {
  const serviceUnchecked: PlanMode[] = [];
  for (const leg of legs) {
    if (leg.kind !== "ride") continue;
    const mode = leg.pattern.mode;
    const unchecked = mode === "mtr" || !leg.pattern.departuresMin;
    if (unchecked && !serviceUnchecked.includes(mode)) serviceUnchecked.push(mode);
  }
  let walkMin = 0;
  let waitMin = 0;
  let rideMin = 0;
  let bufferMin = 0;
  let rides = 0;
  for (const leg of legs) {
    if (leg.kind === "walk") {
      walkMin += leg.minutes;
      bufferMin += leg.bufferMin;
    } else {
      rides += 1;
      waitMin += leg.waitMin;
      rideMin += leg.rideMin;
    }
  }
  const fare = journeyFare(legs);
  return {
    id: "",
    departMin: 0,
    arriveMin: 0,
    legs,
    rides,
    transfers: Math.max(0, rides - 1),
    totalMin: walkMin + waitMin + rideMin + bufferMin,
    walkMin,
    waitMin,
    rideMin,
    bufferMin,
    fareParts: fare.parts,
    fareHkd: fare.fareHkd,
    discountHkd: fare.discountHkd,
    fareCaveats: fare.caveats,
    serviceUnchecked,
  };
}

/**
 * Bus rides are paid one by one. Consecutive MTR rides that change inside the system (the same
 * station, or a linked pair) are one paid trip from the first boarding to the last alighting,
 * so they share one matrix fare rather than being charged per line.
 */
