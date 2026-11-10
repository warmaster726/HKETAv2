import {lineKey, patternKey} from '@hkbus/domain';
import type {Arrival} from './types.js';

const destinationKey = (a: Arrival) => (a.destination.en || a.destination.tc || '').trim().toUpperCase();

/**
 * Experimental KMB/LWB presentation only: fold a copied advertisement into the ordinary row.
 *
 * This is the earlier, simpler display rule, restored narrowly. It never invents evidence:
 * only a row the resolver already linked as a possible overlap is considered, only the same
 * destination and the same published time is folded, and CTB/NLB/GMB rows are returned
 * untouched. The surviving row keeps its unconfirmed possible-shared-ETA disclosure, so the
 * screen never claims which physical bus was seen. Unmatched times are never removed.
 */
export function foldOverlappingAdvertisements<D extends Arrival>(arrivals: readonly D[]): D[] {
  const kmbFamily = (a: Arrival) => a.service.kind === 'kmb' &&
    (a.service.operator === 'KMB' || a.service.operator === 'LWB' || a.stop.operator === 'LWB');
  const serviceTypeOf = (a: Arrival) => a.service.kind === 'kmb' ? (a.service.serviceType ?? 1) : 1;
  const identity = (a: Arrival) => JSON.stringify([lineKey(a.service), a.stop.operator, a.stop.stopId,
    patternKey(a.service), a.etaIso]);
  const byIdentity = new Map<string, D[]>();
  for (const a of arrivals) byIdentity.set(identity(a), [...(byIdentity.get(identity(a)) ?? []), a]);
  const hidden = new Set<D>();
  const survivors = new Map<D, D>();
  for (const own of arrivals) {
    if (!own.advertisementOverlap || !own.etaIso || !kmbFamily(own)) continue;
    for (const other of own.alternatives ?? []) {
      if (!other.etaIso || other.etaIso !== own.etaIso) continue;
      if (destinationKey(other) !== destinationKey(own)) continue;
      if (patternKey(other.service) === patternKey(own.service)) continue;
      if (!kmbFamily(other)) continue;
      if ((other.service.kind === 'kmb' ? other.service.serviceType ?? 1 : 1) >= serviceTypeOf(own)) continue;
      for (const copy of byIdentity.get(identity(other)) ?? []) {
        hidden.add(copy);
        survivors.set(own, own);
      }
    }
  }
  return arrivals.filter(a => !hidden.has(a))
    .map(a => survivors.has(a) ? {...a, overlapFolded: true} : a);
}
