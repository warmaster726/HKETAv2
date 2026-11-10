import {patternAtStop, serviceKey, type Arrival, type LocalizedNames, type RouteEntry} from '@hkbus/core';

/** Resolve the tapped departure's native journey, never the merged line's representative. */
export function entryForDeparture(
  arrival: Arrival,
  catalogue: readonly RouteEntry[],
  fallbackOrigin: LocalizedNames | null,
): RouteEntry {
  const service = arrival.service;
  const code = service.kind === 'gmb' ? (service.routeCode ?? '') : service.route;
  const candidates = catalogue.filter(entry => {
    if (entry.operator !== service.operator || entry.code.toUpperCase() !== code.toUpperCase()) return false;
    switch (service.kind) {
      case 'kmb': return entry.direction === service.direction && entry.serviceType === service.serviceType;
      case 'ctb': return entry.direction === service.direction;
      case 'nlb': return entry.direction === service.direction && entry.routeId === service.routeId;
      case 'gmb': return entry.routeId === service.routeId && entry.routeSeq === service.routeSeq;
    }
  });
  // Preserve Citybus's published stop-specific pattern selection. At a shared call the
  // catalogue's ordinary pattern remains the display default; timestamps alone are not proof.
  const found = (service.kind === 'ctb' ? patternAtStop(candidates, arrival.stop.stopId) : null) ?? candidates[0];
  if (found) return found;
  return {
    operator:service.operator,code,
    direction:service.kind === 'gmb' ? (service.routeSeq === 1 ? 'O' : 'I') : service.direction,
    origin:fallbackOrigin ?? {en:'',tc:'',sc:null},destination:arrival.destination,
    ...(service.kind === 'kmb' ? {serviceType:service.serviceType} : {}),
    ...(service.kind === 'nlb' ? {routeId:service.routeId} : {}),
    ...(service.kind === 'gmb' ? {routeId:service.routeId,routeSeq:service.routeSeq} : {}),
  };
}

/** Initial temporal context must not mix a joint partner, another variant or another pole. */
export function departurePredictionWindow(selected: Arrival, arrivals: readonly Arrival[]): number[] {
  return [...new Set(arrivals.filter(a => serviceKey(a.service) === serviceKey(selected.service) &&
    a.stop.operator === selected.stop.operator && a.stop.stopId === selected.stop.stopId && a.etaIso)
    .map(a => Date.parse(a.etaIso!)).filter(Number.isFinite))].sort((a,b)=>a-b);
}
