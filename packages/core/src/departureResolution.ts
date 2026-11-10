import {samePlace} from '@hkbus/domain';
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

export interface DepartureResolution {
  status: 'resolved' | 'ambiguous' | 'unknown';
  candidates: RouteEntry[];
  /** Same-number native journeys, for stable neutral picker labels. */
  siblings: RouteEntry[];
  /** A unique published journey; never an arbitrary display representative. */
  entry: RouteEntry | null;
  arrivalOnly: boolean;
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

/**
 * Native advertisements are not vehicle identities. Reconciled observations contribute all
 * their candidates. Unknown/contradictory evidence never silently becomes the baseline.
 */
export function resolveDeparture(arrival: Arrival, catalogue: readonly RouteEntry[]): DepartureResolution {
  const index = indexFor(catalogue);
  const observations = arrival.alternatives?.length ? arrival.alternatives : [arrival];
  const all: RouteEntry[] = [];
  let complete = true;
  let arrivalOnly = true;
  for (const observation of observations) {
    const seq = observation.seq !== null && Number.isInteger(observation.seq) && observation.seq > 0 ? observation.seq : null;
    let candidates = entriesAtCall(nativeJourneyEntries(observation.service,catalogue), observation.stop.stopId, seq);
    // Circular patterns may describe the same physical endpoint using a turnaround name
    // on one catalogue row and the origin on another. Such text cannot break a shared-prefix
    // tie. Destination narrows only journeys with genuinely different published endpoints.
    const endpoints = new Set(candidates.map(entry => entry.stops?.at(-1) ?? entry.endCall?.[0]));
    if (observation.service.kind === 'ctb' && endpoints.size > 1 && !endpoints.has(undefined)) {
      const named = candidates.filter(entry => samePlace(entry.destination, observation.destination));
      if (named.length) candidates = named;
    }
    if (!candidates.length) complete = false;
    arrivalOnly = arrivalOnly && candidates.length > 0 && candidates.every(entry => finalCall(entry, {...observation,seq}));
    for (const candidate of candidates) if (!all.includes(candidate)) all.push(candidate);
  }
  const siblings = index.siblings.get(siblingKey(arrival.service)) ?? [];
  return {siblings, status: !complete || !all.length ? 'unknown' : all.length === 1 ? 'resolved' : 'ambiguous',
    candidates: all, entry: complete && all.length === 1 ? all[0]! : null, arrivalOnly};
}
