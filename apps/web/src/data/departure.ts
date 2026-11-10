import {nlbVariantKey, nativeJourneyEntries, entryKey, resolveDeparture, serviceKey, type Arrival, type LocalizedNames, type RouteEntry} from '@hkbus/core';

/** Resolve the tapped departure's native journey, never the merged line's representative. */
export function entryForDeparture(
  arrival: Arrival,
  catalogue: readonly RouteEntry[],
  fallbackOrigin: LocalizedNames | null,
): RouteEntry | null {
  const service = arrival.service;
  const code = service.kind === 'gmb' ? (service.routeCode ?? '') : service.route;
  const resolved = resolveDeparture(arrival, catalogue);
  if (resolved.entry) return resolved.entry;
  // An ambiguous advertisement has no single journey to follow. Do not open the baseline
  // and pretend its stop list is the tapped bus's route. Unknown catalogue entries retain
  // their native identity below so ordinary best-effort following still works.
  if (resolved.status === 'ambiguous' || arrival.journeyAmbiguous || arrival.alternatives?.length || nativeJourneyEntries(service,catalogue).length) return null;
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
export function departurePredictionWindow(selected: Arrival, arrivals: readonly Arrival[], pattern?:RouteEntry, catalogue:readonly RouteEntry[]=[]): number[] {
  if(pattern) arrivals=arrivals.map(arrival=>selectDeparturePattern(arrival,pattern,catalogue)?.arrival).filter((arrival):arrival is Arrival=>Boolean(arrival));
  return [...new Set(arrivals.filter(a => serviceKey(a.service) === serviceKey(selected.service) &&
    a.stop.operator === selected.stop.operator && a.stop.stopId === selected.stop.stopId &&
    a.seq === selected.seq && (selected.service.kind!=="nlb" || nlbVariantKey(a.routeDescription?.en)===nlbVariantKey(selected.routeDescription?.en)) && a.etaIso)
    .map(a => Date.parse(a.etaIso!)).filter(Number.isFinite))].sort((a,b)=>a-b);
}

/** A deliberate possible-pattern choice, validated against this departure's native evidence. */
export function selectDeparturePattern(arrival: Arrival, selected: RouteEntry, catalogue: readonly RouteEntry[]): {entry:RouteEntry;arrival:Arrival;uncertain:boolean} | null {
  const resolved=resolveDeparture(arrival,catalogue);
  const key=entryKey(selected);
  const entry=resolved.candidates.find(candidate=>entryKey(candidate)===key);
  if(!entry)return null;
  const supporting = resolved.observations.find(observation=>observation.candidates.some(pattern=>entryKey(pattern)===key));
  const observation = supporting ? (arrival.alternatives?.length?arrival.alternatives:[arrival])[supporting.index] : undefined;
  if(!observation)return null;
  return {entry,arrival:observation,uncertain:resolved.status!=='resolved'||Boolean(arrival.journeyAmbiguous)};
}
