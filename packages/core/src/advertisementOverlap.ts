import {lineKey, patternKey} from '@hkbus/domain';
import {entriesAtCall, nativeJourneyEntries} from './departureResolution.js';
import type {Arrival, RouteEntry} from './types.js';

const destination = (a: Arrival) => (a.destination.en || a.destination.tc || '').trim().toUpperCase();
const observationKey = (a: Arrival) => JSON.stringify([patternKey(a.service),a.stop.operator,a.stop.stopId,a.seq,a.etaSeq,a.etaIso,destination(a)]);
const observations = (a: Arrival) => a.alternatives?.length ? a.alternatives : [a];

/**
 * Native advertisements can overlap without proving either an actual journey or a vehicle.
 * Keep every destination/call and prediction. Link only complete identical multi-item windows
 * with published directed call context; a single equal ETA is deliberately insufficient.
 * This is possible-pattern evidence, NOT permission to drop another destination's times.
 */
export function linkOverlappingAdvertisements<D extends Arrival>(arrivals: readonly D[], catalogue: readonly RouteEntry[]): D[] {
  const windows = new Map<string,D[]>();
  for (const a of arrivals) {
    const key = JSON.stringify([lineKey(a.service),a.stop.operator,a.stop.stopId,patternKey(a.service),a.seq,destination(a),a.routeDescription]);
    windows.set(key,[...(windows.get(key) ?? []),a]);
  }
  const context = (a: Arrival): string | null => {
    if (a.seq === null || !Number.isInteger(a.seq) || a.seq < 1) return null;
    if (a.stop.operator !== a.service.operator && !(a.stop.operator === 'KMB' && a.service.operator === 'LWB')) return null;
    const candidates = entriesAtCall(nativeJourneyEntries(a.service,catalogue),a.stop.stopId,a.seq);
    const contexts = candidates.map(entry => {
      const ids = entry.stops;
      if (!ids?.length || ids[a.seq! - 1] !== a.stop.stopId) return null;
      // Both neighbouring calls, including start/final sentinels, retain repeated-visit roles.
      return JSON.stringify([ids[a.seq! - 2] ?? null,ids[a.seq! - 1],ids[a.seq!] ?? null]);
    });
    return contexts.length && contexts[0] && contexts.every(value => value === contexts[0]) ? contexts[0] : null;
  };
  const groups = [...windows.values()].map(rows => {
    const sorted = [...rows].sort((a,b) => Date.parse(a.etaIso ?? '') - Date.parse(b.etaIso ?? ''));
    const first = sorted[0]!;
    const directedCall = context(first);
    // Distinct ranks/times and a common native update prevent partial/cross-refresh matching.
    const valid = sorted.length >= 2 && directedCall && sorted.every(a => a.etaIso && Number.isFinite(Date.parse(a.etaIso)) &&
      a.dataTimestamp && a.dataTimestamp === first.dataTimestamp && context(a) === directedCall) &&
      new Set(sorted.map(a=>a.etaSeq)).size === sorted.length && new Set(sorted.map(a=>Date.parse(a.etaIso!))).size === sorted.length;
    const key = valid ? JSON.stringify([lineKey(first.service),first.stop.operator,first.stop.stopId,directedCall,
      sorted.map(a=>[Date.parse(a.etaIso!),a.state,a.dataTimestamp])]) : null;
    return {sorted,key};
  });
  const related = new Map<D,Arrival[]>();
  const matches = new Map<string,typeof groups>();
  for (const group of groups) if (group.key) matches.set(group.key,[...(matches.get(group.key) ?? []),group]);
  for (const bucket of matches.values()) for (let i=0;i<bucket.length;i++) for (let j=i+1;j<bucket.length;j++) {
    const a=bucket[i]!, b=bucket[j]!;
    if (!a.key || a.key !== b.key || patternKey(a.sorted[0]!.service) === patternKey(b.sorted[0]!.service) ||
      destination(a.sorted[0]!) === destination(b.sorted[0]!)) continue;
    a.sorted.forEach((own,index) => {
      const other=b.sorted[index]!;
      related.set(own,[...(related.get(own) ?? []),...observations(other)]);
      related.set(other,[...(related.get(other) ?? []),...observations(own)]);
    });
  }
  return arrivals.map(a => {
    const other=related.get(a);
    if (!other) return a;
    const alternatives=[...new Map([...observations(a),...other].map(item=>[observationKey(item),item])).values()];
    const combined={...a,alternatives,advertisementOverlap:true,journeyAmbiguous:true};
    delete combined.resolution;
    return combined;
  });
}
