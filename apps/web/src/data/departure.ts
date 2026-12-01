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
  // A route-follow context can carry a previously origin-confirmed pattern to this exact
  // mid-stop event. Preserve that local resolution when the row is followed again; it remains
  // scoped to the copied observation and makes no physical-vehicle claim.
  if (arrival.resolution?.status === 'resolved' && arrival.resolution.resolutionSource === 'local-follow' &&
      arrival.resolution.departureInstanceId && arrival.resolution.entry) return arrival.resolution.entry;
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
): {entry: RouteEntry; arrival: Arrival; departureInstanceId?: string} | null {
  const entry = entryForDeparture(arrival, catalogue, fallbackOrigin);
  if (!entry) return null;
  const observations = arrival.alternatives?.length ? arrival.alternatives : [arrival];
  const selected = observations.find(observation =>
    resolveDeparture({...observation, alternatives: undefined}, catalogue).candidates
      .some(candidate => entryKey(candidate) === entryKey(entry)));
  const departureInstanceId = arrival.resolution?.departureInstanceId;
  return {entry, arrival: selected ?? arrival,
    ...(departureInstanceId ? {departureInstanceId} : {})};
}

/** Use the resolved route's stop namespace, not a shared-feed alias such as LWB. */
export function departureAnchorStopKey(entry: RouteEntry, arrival: Arrival): string {
  return `${entry.operator}:${arrival.stop.stopId}`;
}

/**
 * Create a local, session-level departure identifier only when the selected ETA is at the first
 * call of this exact pattern. The first listed call is authoritative: a short-working pattern
 * may begin at a stop that is mid-way along the ordinary route, and its call sequence need not
 * start at 1. This identifies the app's followed departure, never a physical vehicle.
 */
export function localDepartureInstanceIdAtPatternOrigin(
  entry: RouteEntry,
  calls: readonly {seq:number;stop:{operator:string;stopId:string}}[],
  anchor: {stopKey:string;seq:number|null;atMs:number},
): string | null {
  const first = [...calls].sort((a,b)=>a.seq-b.seq)[0];
  if (!first || first.stop.operator !== entry.operator || anchor.seq !== first.seq || !Number.isFinite(anchor.atMs) ||
      anchor.stopKey !== `${entry.operator}:${first.stop.stopId}`) return null;
  // JSON tuple encoding avoids collisions from route names or stop IDs containing punctuation.
  const identity = JSON.stringify([entryKey(entry),first.stop.operator,first.stop.stopId,first.seq,anchor.atMs]);
  return `local-departure:${encodeURIComponent(identity)}`;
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
