import {samePlace} from '@hkbus/domain';
import {jointBoardingKey} from './poleEvidence.js';
import {evaluateGtfsScheduleEvidence} from './gtfsSchedule.js';
import type {Arrival, RouteEntry, ServiceRef} from './types.js';

/** Resolve a native call against published order, including every occurrence of a stop ID. */
export function entriesAtCall(entries: readonly RouteEntry[], stopId: string, seq: number | null): RouteEntry[] {
  return entries.filter(entry => {
    if (entry.stops?.length) return seq !== null
      ? entry.stops[seq - 1] === stopId : entry.stops.includes(stopId);
    if (entry.endCall?.[2] && seq !== null) {
      if (seq > entry.endCall[2]) return false;
      if (seq === entry.endCall[2]) return entry.endCall[0] === stopId;
      if (entry.endCall[0] === stopId && !entry.endCall[1]) return false;
    }
    return true; // Missing call order cannot disprove a pattern.
  });
}

export interface GtfsDepartureEvidence {
  source: 'td-gtfs';
  status: 'unique-fit' | 'supported' | 'outside-window' | 'mixed';
  /** How precise the published time evidence is at this call. */
  basis: 'origin-window' | 'terminal-window' | 'stop-window' | 'route-envelope';
  /** Candidate patterns inside an applicable origin, terminal, stop-time window or route envelope. */
  supported: RouteEntry[];
  /** Candidate patterns outside the applicable published window/envelope. */
  outsideWindow: RouteEntry[];
  /**
   * Candidate favored by the schedule; native observations remain in `candidates`. A unique
   * route-envelope fit may enable best-fit following, but it is weaker than a precise window and
   * does not prove which vehicle generated a copied ETA.
   */
  recommended: RouteEntry | null;
  candidateCount: number;
  evaluatedCount: number;
}

export interface DepartureResolution {
  status: 'resolved' | 'ambiguous' | 'unknown';
  candidates: RouteEntry[];
  /** Same-number native journeys, for consistent pattern labels. */
  siblings: RouteEntry[];
  /**
   * The selected journey: native identity, a precise schedule-window match, or a unique best-fit
   * route envelope. The last case is weaker schedule evidence, not proof of vehicle identity;
   * `gtfsEvidence.basis` and the complete native `candidates` preserve that distinction.
   */
  entry: RouteEntry | null;
  /** Distinguishes the feed's own unique match from a schedule-based disambiguation. */
  resolutionSource?: 'native' | 'td-gtfs';
  arrivalOnly: boolean;
  /** Supporting timetable evidence; it never erases the original native candidates. */
  gtfsEvidence?: GtfsDepartureEvidence;
}

interface CatalogueIndex {
  native: Map<string, RouteEntry[]>;
  siblings: Map<string, RouteEntry[]>;
}
const indexes = new WeakMap<readonly RouteEntry[], CatalogueIndex>();
function nativeKey(service: ServiceRef): string {
  switch (service.kind) {
    case 'kmb': return `KMB:${service.route}:${service.direction}:${service.serviceType}`;
    case 'ctb': return `CTB:${service.route}:${service.direction}`;
    case 'nlb': return `NLB:${service.routeId}`;
    case 'gmb': return `GMB:${service.routeId}:${service.routeSeq}`;
  }
}
function siblingKey(service: ServiceRef): string {
  return service.kind === 'gmb' ? `GMB:${service.routeId}`
    : `${service.operator === 'LWB' ? 'KMB' : service.operator}:${service.route}:${service.direction}`;
}

/** Canonical line identity for deciding whether observations may share a pattern resolution. */
function resolutionLineKey(service: ServiceRef): string {
  const joint = jointBoardingKey(service);
  if (joint) return `joint:${joint}`;
  switch (service.kind) {
    case 'kmb': return `${service.operator}:${service.route}:${service.direction}`;
    case 'ctb': return `CTB:${service.route}:${service.direction}`;
    case 'nlb': return `NLB:${service.routeId}`;
    case 'gmb': return `GMB:${service.routeId}:${service.routeSeq}`;
  }
}

function indexFor(catalogue: readonly RouteEntry[]): CatalogueIndex {
  const cached = indexes.get(catalogue);
  if (cached) return cached;
  const index: CatalogueIndex = {native:new Map(),siblings:new Map()};
  for (const entry of catalogue) {
    const op = entry.operator === 'LWB' ? 'KMB' : entry.operator;
    const base = `${op}:${entry.code}:${entry.direction}`;
    const key = op === 'GMB' ? `GMB:${entry.routeId}:${entry.routeSeq}`
      : op === 'NLB' ? `NLB:${entry.routeId}` : op === 'KMB' ? `${base}:${entry.serviceType ?? 1}` : base;
    const siblings = op === 'GMB' ? `GMB:${entry.routeId}` : base;
    index.native.set(key,[...(index.native.get(key) ?? []),entry]);
    index.siblings.set(siblings,[...(index.siblings.get(siblings) ?? []),entry]);
  }
  indexes.set(catalogue,index);
  return index;
}

function nativeMatch(entry: RouteEntry, service: ServiceRef): boolean {
  const operator = service.operator === 'LWB' ? 'KMB' : service.operator;
  if ((entry.operator === 'LWB' ? 'KMB' : entry.operator) !== operator) return false;
  switch (service.kind) {
    case 'kmb': return entry.code === service.route && entry.direction === service.direction && (entry.serviceType ?? 1) === service.serviceType;
    case 'ctb': return entry.code === service.route && entry.direction === service.direction;
    case 'nlb': return entry.code === service.route && entry.direction === service.direction && entry.routeId === service.routeId;
    case 'gmb': return entry.routeId === service.routeId && entry.routeSeq === service.routeSeq;
  }
}
/** Published native advertisements, before resolving any particular stop occurrence. */
export function nativeJourneyEntries(service:ServiceRef,catalogue:readonly RouteEntry[]):RouteEntry[] {
  return (indexFor(catalogue).native.get(nativeKey(service)) ?? []).filter(entry=>nativeMatch(entry,service));
}

function finalCall(entry: RouteEntry, arrival: Arrival): boolean {
  const id = arrival.stop.stopId;
  const seq = arrival.seq;
  if (entry.stops?.length) return seq !== null
    ? seq === entry.stops.length && entry.stops[seq - 1] === id
    : entry.stops.at(-1) === id && !entry.stops.slice(0,-1).includes(id);
  const end = entry.endCall;
  return Boolean(end && end[0] === id && (seq !== null && end[2] !== undefined
    ? seq === end[2] : !end[1]));
}

/** A stop-key fallback is safe only when the sequence is plausible and the route proves one call. */
function hasUniqueCall(entry: RouteEntry, stopId: string, seq: number): boolean {
  if (entry.stops?.length) return seq <= entry.stops.length && entry.stops.filter(id => id === stopId).length === 1;
  // Compact entries expose only the terminal and whether its ID repeats at the origin.
  const end = entry.endCall;
  return Boolean(end && end[0] === stopId && !end[1] && end[2] !== undefined && seq <= end[2]);
}

function gtfsEvidenceOf(
  candidates: readonly RouteEntry[],
  observations: ReadonlyMap<RouteEntry, readonly Arrival[]>,
): GtfsDepartureEvidence | undefined {
  const scored = candidates.map((entry) => {
    const rows = observations.get(entry) ?? [];
    const evaluations = rows.map((observation) => evaluateGtfsScheduleEvidence(entry.gtfsSchedule, observation));
    const fits = evaluations.map((evaluation) => evaluation.fit);
    const fit = fits.length > 0 && fits.every((value) => value === 'supported') ? 'supported'
      : fits.length > 0 && fits.every((value) => value === 'outside-window') ? 'outside-window'
      : 'not-applicable';
    return {entry, fit, evaluations};
  });
  if (!scored.some((row) => row.fit !== 'not-applicable')) return undefined;

  const supported = scored.filter((row) => row.fit === 'supported').map((row) => row.entry);
  const outsideWindow = scored.filter((row) => row.fit === 'outside-window').map((row) => row.entry);
  const complete = scored.every((row) => row.fit !== 'not-applicable');
  const recommended = complete && supported.length === 1 && outsideWindow.length > 0
    ? supported[0]!
    : null;
  const status: GtfsDepartureEvidence['status'] = recommended ? 'unique-fit'
    : scored.every((row) => row.fit === 'outside-window') ? 'outside-window'
    : scored.every((row) => row.fit === 'supported') ? 'supported'
    : 'mixed';
  const bases = scored.flatMap(row => row.evaluations.map(evaluation => evaluation.basis));
  const basis: GtfsDepartureEvidence['basis'] = bases.includes('route-envelope') ? 'route-envelope'
    : bases.includes('stop-window') ? 'stop-window'
    : bases.includes('terminal-window') ? 'terminal-window' : 'origin-window';

  return {
    source: 'td-gtfs', status, basis, supported, outsideWindow, recommended,
    candidateCount: scored.length,
    evaluatedCount: scored.filter((row) => row.fit !== 'not-applicable').length,
  };
}

/**
 * Native advertisements are not vehicle identities. Reconciled observations contribute all
 * their candidates. Unknown/contradictory evidence never silently becomes the baseline.
 */
export function resolveDeparture(arrival: Arrival, catalogue: readonly RouteEntry[]): DepartureResolution {
  const index = indexFor(catalogue);
  const observations = arrival.alternatives?.length ? arrival.alternatives : [arrival];
  const all: RouteEntry[] = [];
  const observationsByEntry = new Map<RouteEntry, Arrival[]>();
  let complete = true;
  let arrivalOnly = true;
  const expectedLine = resolutionLineKey(arrival.service);
  let observationsShareLine = true;
  for (const observation of observations) {
    if (resolutionLineKey(observation.service) !== expectedLine) observationsShareLine = false;
    const seq = observation.seq !== null && Number.isInteger(observation.seq) && observation.seq > 0 ? observation.seq : null;
    const native = nativeJourneyEntries(observation.service,catalogue);
    let candidates = entriesAtCall(native, observation.stop.stopId, seq);
    let evidence = {...observation,seq};
    // Some ETA feeds number calls differently from the route-stop list (for example when a
    // stop is missing from the directory). If the numbered call matches nothing, the physical
    // stop can still identify a pattern when every candidate proves it is a single visit. A
    // repeated pole remains unresolved rather than guessing which lap the bus is on.
    if (!candidates.length && seq !== null) {
      const atStop = entriesAtCall(native, observation.stop.stopId, null);
      if (atStop.length && atStop.every(entry => hasUniqueCall(entry, observation.stop.stopId, seq))) {
        candidates = atStop;
        evidence = {...observation,seq:null};
      }
    }
    // Circular patterns may describe the same physical endpoint using a turnaround name
    // on one catalogue row and the origin on another. Such text cannot break a shared-prefix
    // tie. Destination narrows only journeys with genuinely different published endpoints.
    const endpoints = new Set(candidates.map(entry => entry.stops?.at(-1) ?? entry.endCall?.[0]));
    if (observation.service.kind === 'ctb' && endpoints.size > 1 && !endpoints.has(undefined)) {
      const named = candidates.filter(entry => samePlace(entry.destination, observation.destination));
      if (named.length) candidates = named;
    }
    if (!candidates.length) complete = false;
    arrivalOnly = arrivalOnly && candidates.length > 0 && candidates.every(entry => finalCall(entry, evidence));
    for (const candidate of candidates) {
      if (!all.includes(candidate)) all.push(candidate);
      observationsByEntry.set(candidate, [...(observationsByEntry.get(candidate) ?? []), evidence]);
    }
  }
  const siblings = index.siblings.get(siblingKey(arrival.service)) ?? [];
  // A unique match from the operator's own calls is authoritative: do not even evaluate the
  // timetable range when native route/sequence/destination evidence has identified one pattern.
  // Alternatives from distinct lines are not a pattern set; only a published joint-bound key
  // makes the KMB/LWB/CTB cross-operator observations comparable.
  const nativeEntry = complete && observationsShareLine && all.length === 1 ? all[0]! : null;
  // GTFS is a fallback only for a complete, same-line native ambiguity. A single observation
  // may still be ambiguous (for example, CTB publishes no pattern ID); in that case the
  // operator has not supplied a unique match and schedule evidence can be considered.
  const gtfsEligible = !nativeEntry && complete && all.length > 1 && observationsShareLine;
  const gtfsEvidence = gtfsEligible ? gtfsEvidenceOf(all, observationsByEntry) : undefined;
  // Any unique supported fit can select the best schedule-compatible pattern for following,
  // including an intermediate route-envelope when it excludes every alternative. Keep the
  // broad basis and all native candidates attached: this is a best fit, not proof of vehicle
  // identity. Overlapping windows/envelopes still produce no recommendation.
  const gtfsEntry = gtfsEligible ? gtfsEvidence?.recommended ?? null : null;
  const entry = nativeEntry ?? gtfsEntry;
  return {
    siblings,
    status: !complete || !all.length ? 'unknown' : entry ? 'resolved' : 'ambiguous',
    candidates: all,
    entry,
    ...(nativeEntry ? {resolutionSource: 'native' as const}
      : gtfsEntry ? {resolutionSource: 'td-gtfs' as const} : {}),
    arrivalOnly,
    ...(gtfsEvidence ? {gtfsEvidence} : {}),
  };
}
