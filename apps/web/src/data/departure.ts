import {entryKey, nativeJourneyEntries, resolveDeparture, serviceKey, type Arrival, type LocalizedNames, type RouteEntry} from '@hkbus/core';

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

/**
 * The automatically resolved journey and the native observation that belongs to it.
 *
 * Reconciled predictions can retain several native observations under one displayed row. Once
 * the catalogue and timetable evidence identify a journey, carry that journey's own sequence,
 * operator identity and prediction window into the line view rather than the row's representative.
 */
export function departureForFollowing(
  arrival: Arrival,
  catalogue: readonly RouteEntry[],
  fallbackOrigin: LocalizedNames | null,
): {entry: RouteEntry; arrival: Arrival} | null {
  const entry = entryForDeparture(arrival, catalogue, fallbackOrigin);
  if (!entry) return null;
  const observations = arrival.alternatives?.length ? arrival.alternatives : [arrival];
  const selected = observations.find(observation =>
    resolveDeparture({...observation, alternatives: undefined}, catalogue).candidates
      .some(candidate => entryKey(candidate) === entryKey(entry)));
  return {entry, arrival: selected ?? arrival};
}

/** Use the resolved route's stop namespace, not a shared-feed alias such as LWB. */
export function departureAnchorStopKey(entry: RouteEntry, arrival: Arrival): string {
  return `${entry.operator}:${arrival.stop.stopId}`;
}

/**
 * A departure can anchor following from either a live ETA or a scheduled-only clock time.
 * Both carry an absolute timestamp in `etaIso`; a no-signal or suspended row is not an anchor.
 */
export function departureTimeForFollowing(
  arrival: Pick<Arrival, "etaIso" | "state">,
): number | null {
  if ((arrival.state !== "live" && arrival.state !== "scheduled") || !arrival.etaIso) return null;
  const atMs = Date.parse(arrival.etaIso);
  return Number.isFinite(atMs) ? atMs : null;
}

/** Initial temporal context must not mix a joint partner, another variant or another pole. */
export function departurePredictionWindow(selected: Arrival, arrivals: readonly Arrival[]): number[] {
  const selectedService = serviceKey(selected.service);
  const times = arrivals.flatMap(arrival => {
    const observations = arrival.alternatives?.length ? arrival.alternatives : [arrival];
    return observations.filter(observation => serviceKey(observation.service) === selectedService &&
      observation.stop.operator === selected.stop.operator && observation.stop.stopId === selected.stop.stopId &&
      observation.seq === selected.seq && observation.etaIso)
      .map(observation => Date.parse(observation.etaIso!));
  });
  return [...new Set(times.filter(Number.isFinite))].sort((a,b)=>a-b);
}
