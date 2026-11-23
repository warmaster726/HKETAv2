import {entryKey} from './variants.js';
import type {Arrival, Operator, RouteEntry} from './types.js';

/** Evidence retained for a runtime ambiguity report; deliberately contains no stop or ETA. */
export type RuntimeAmbiguityEvidence =
  | {source:'native'; basis:'multiple-native-patterns-fit'}
  | {
      source:'td-gtfs';
      status:'unique-fit'|'supported'|'outside-window'|'mixed';
      basis:'origin-window'|'terminal-window'|'stop-window'|'route-envelope';
      supportedPatternKeys:string[];
      outsideWindowPatternKeys:string[];
    };

/** The complete browser-to-Worker payload. Keep this allowlist minimal and versioned. */
export interface RuntimeAmbiguityReport {
  operator:Operator;
  route:string;
  direction:'O'|'I';
  candidatePatternKeys:string[];
  resolutionEvidence:RuntimeAmbiguityEvidence;
  appVersion:string;
  feedVersion:string;
}

const OPERATORS = new Set<Operator>(['KMB','LWB','CTB','NLB','GMB']);
const VERSION = /^[A-Za-z0-9_-]{1,64}$/;
const ROUTE = /^[A-Za-z0-9][A-Za-z0-9._+/-]{0,31}$/;
const PATTERN_KEY = /^[A-Za-z0-9][A-Za-z0-9:._/+-]{0,127}$/;
const MAX_CANDIDATES = 16;

function isRecord(value:unknown): value is Record<string,unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value:Record<string,unknown>, keys:readonly string[]):boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key,index)=>key===expected[index]);
}

function patternKeys(value:unknown):string[]|null {
  if (!Array.isArray(value) || value.length > MAX_CANDIDATES ||
      !value.every(key=>typeof key==='string' && PATTERN_KEY.test(key))) return null;
  return [...new Set(value as string[])].sort();
}

/** Strictly accept and canonicalize the only fields allowed to cross the Worker boundary. */
export function normalizeRuntimeAmbiguityReport(value:unknown):RuntimeAmbiguityReport|null {
  if (!isRecord(value) || !hasExactKeys(value,[
    'operator','route','direction','candidatePatternKeys','resolutionEvidence','appVersion','feedVersion',
  ])) return null;

  const operator = value.operator;
  const route = value.route;
  const direction = value.direction;
  const appVersion = value.appVersion;
  const feedVersion = value.feedVersion;
  const candidatePatternKeys = patternKeys(value.candidatePatternKeys);
  if (typeof operator!=='string' || !OPERATORS.has(operator as Operator) ||
      typeof route!=='string' || !ROUTE.test(route) ||
      (direction!=='O' && direction!=='I') ||
      typeof appVersion!=='string' || !VERSION.test(appVersion) ||
      typeof feedVersion!=='string' || !VERSION.test(feedVersion) ||
      candidatePatternKeys===null || candidatePatternKeys.length<2) return null;

  const rawEvidence = value.resolutionEvidence;
  if (!isRecord(rawEvidence)) return null;
  let resolutionEvidence:RuntimeAmbiguityEvidence;
  if (rawEvidence.source==='native') {
    if (!hasExactKeys(rawEvidence,['source','basis']) ||
        rawEvidence.basis!=='multiple-native-patterns-fit') return null;
    resolutionEvidence = {source:'native',basis:'multiple-native-patterns-fit'};
  } else if (rawEvidence.source==='td-gtfs') {
    if (!hasExactKeys(rawEvidence,[
      'source','status','basis','supportedPatternKeys','outsideWindowPatternKeys',
    ])) return null;
    const status = rawEvidence.status;
    const basis = rawEvidence.basis;
    const supportedPatternKeys = patternKeys(rawEvidence.supportedPatternKeys);
    const outsideWindowPatternKeys = patternKeys(rawEvidence.outsideWindowPatternKeys);
    if ((status!=='unique-fit' && status!=='supported' && status!=='outside-window' && status!=='mixed') ||
        (basis!=='origin-window' && basis!=='terminal-window' && basis!=='stop-window' && basis!=='route-envelope') ||
        supportedPatternKeys===null || outsideWindowPatternKeys===null ||
        [...supportedPatternKeys,...outsideWindowPatternKeys].some(key=>!candidatePatternKeys.includes(key))) return null;
    resolutionEvidence = {
      source:'td-gtfs',status,basis,
      supportedPatternKeys,
      outsideWindowPatternKeys,
    };
  } else {
    return null;
  }

  return {
    operator:operator as Operator,
    route,
    direction,
    candidatePatternKeys,
    resolutionEvidence,
    appVersion,
    feedVersion,
  };
}

/**
 * Make a privacy-minimal signature from a departure the resolver still considers ambiguous.
 * This function intentionally never reads the stop reference, timestamp, coordinates, or IDs
 * belonging to a rider/device.
 */
export function createRuntimeAmbiguityReport(
  arrival:Arrival,
  appVersion:string|null,
  feedVersion:string|null,
):RuntimeAmbiguityReport|null {
  const resolution = arrival.resolution;
  if (resolution?.status!=='ambiguous' || !appVersion || !feedVersion) return null;
  const candidatePatternKeys = [...new Set(resolution.candidates.map(entryKey))].sort();
  if (candidatePatternKeys.length<2) return null;

  const firstCandidate:RouteEntry|undefined = resolution.candidates[0];
  const service = arrival.service;
  const route = service.kind==='gmb'
    ? service.routeCode?.trim() || firstCandidate?.code || String(service.routeId)
    : service.route;
  const direction = service.kind==='gmb'
    ? firstCandidate?.direction ?? (service.routeSeq===1 ? 'O' : 'I')
    : service.direction;

  const gtfs = resolution.gtfsEvidence;
  const resolutionEvidence:RuntimeAmbiguityEvidence = gtfs
    ? {
        source:'td-gtfs',
        status:gtfs.status,
        basis:gtfs.basis,
        supportedPatternKeys:[...new Set(gtfs.supported.map(entryKey))].sort(),
        outsideWindowPatternKeys:[...new Set(gtfs.outsideWindow.map(entryKey))].sort(),
      }
    : {source:'native',basis:'multiple-native-patterns-fit'};

  return normalizeRuntimeAmbiguityReport({
    operator:service.operator,
    route,
    direction,
    candidatePatternKeys,
    resolutionEvidence,
    appVersion,
    feedVersion,
  });
}
