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
import { isMtrLink, mtrCodeOf, mtrFareHkd } from "./mtr.js";
import type {
  FareShare,
  JourneyLeg,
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

function footpath(a: PlanNode, b: PlanNode): Footpath | null {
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
  const metres = streetMetres(a, b);
  if (metres > TRANSFER_WALK_M) return null;
  return { metres, minutes: walkMinutes(metres), bufferMin: BUS_TRANSFER_BUFFER_MIN };
}

function waitFor(pattern: PlanPattern, node: string): number {
  return pattern.liveWaitMin?.[node] ?? pattern.waitMin;
}

/** The fare one ride contributes on its own (bus) or a placeholder for grouped MTR rides. */
function rideFare(pattern: PlanPattern): number | null {
  return pattern.mode === "mtr" ? null : pattern.fareHkd;
}

export function planJourneys(request: PlanRequest): PlannedJourney[] {
  const maxRides = Math.max(1, Math.min(MAX_RIDES, request.maxRides ?? MAX_RIDES));
  const maxJourneys = request.maxJourneys ?? 60;

  const nodeById = new Map(request.nodes.map((node) => [node.id, node]));
  const patterns = request.patterns.filter((pattern) =>
    pattern.stops.every((stop) => nodeById.has(stop)),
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
    for (const other of request.nodes) {
      const walk = footpath(from, other);
      if (walk) out.push({ node: other.id, walk });
    }
    footpathCache.set(nodeId, out);
    return out;
  };

  const accessFor = (point: PlanPoint) =>
    request.nodes.flatMap((node) => {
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
      t: minutes,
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
      for (let i = startIndex; i < pattern.stops.length - 1; i++) {
        const candidate = labels[k - 1]!.get(pattern.stops[i]!);
        if (candidate) {
          boardIndex = i;
          base = candidate;
          break;
        }
      }
      if (boardIndex < 0 || !base) continue;

      const boardNode = pattern.stops[boardIndex]!;
      const wait = waitFor(pattern, boardNode);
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
          waitMin: waitFor(candidate.pattern, leg.boardNode),
          rideMin,
          segments: alightIndex - candidate.index,
        };
        const legs = journey.legs.map((item, index) => (index === legIndex ? swapped : item));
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
  const fareParts = fareSharesOf(legs);
  const fareHkd = fareParts.some((part) => part.fareHkd === null)
    ? null
    : Math.round(fareParts.reduce((sum, part) => sum + (part.fareHkd ?? 0), 0) * 100) / 100;
  return {
    id: "",
    legs,
    rides,
    transfers: Math.max(0, rides - 1),
    totalMin: walkMin + waitMin + rideMin + bufferMin,
    walkMin,
    waitMin,
    rideMin,
    bufferMin,
    fareParts,
    fareHkd,
  };
}

/**
 * Bus rides are paid one by one. Consecutive MTR rides that change inside the system (the same
 * station, or a linked pair) are one paid trip from the first boarding to the last alighting,
 * so they share one matrix fare rather than being charged per line.
 */
interface MtrGroup {
  from: string;
  to: string;
}

function fareSharesOf(legs: JourneyLeg[]): FareShare[] {
  const parts: FareShare[] = [];
  const state: { group: MtrGroup | null; previousAlight: string | null } = {
    group: null,
    previousAlight: null,
  };

  const closeGroup = () => {
    if (state.group) {
      parts.push({
        label: `MTR ${state.group.from}→${state.group.to}`,
        fareHkd: mtrFareHkd(state.group.from, state.group.to),
      });
    }
    state.group = null;
    state.previousAlight = null;
  };

  for (const leg of legs) {
    if (leg.kind === "walk") {
      // An in-station change (same node) or a linked-station walk stays inside the paid trip.
      const inSystem =
        leg.purpose === "transfer" &&
        leg.from !== null &&
        leg.to !== null &&
        (leg.from === leg.to || isMtrLink(leg.from, leg.to));
      if (!inSystem) closeGroup();
      continue;
    }

    if (leg.pattern.mode === "mtr") {
      const previous = state.previousAlight;
      const continues =
        state.group !== null &&
        previous !== null &&
        (previous === leg.boardNode || isMtrLink(previous, leg.boardNode));
      if (continues && state.group) {
        state.group = { from: state.group.from, to: mtrCodeOf(leg.alightNode) };
      } else {
        closeGroup();
        state.group = { from: mtrCodeOf(leg.boardNode), to: mtrCodeOf(leg.alightNode) };
      }
      state.previousAlight = leg.alightNode;
      continue;
    }

    closeGroup();
    parts.push({
      label: `${leg.pattern.operator} ${leg.pattern.label}`,
      fareHkd: rideFare(leg.pattern),
    });
  }
  closeGroup();
  return parts;
}
