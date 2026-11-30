import {resolveDeparture} from '../../packages/core/src/index.ts';

/** Select only KMB route bounds with at least two published service types. */
export function kmbGtfsOverlapTargets(rawRoutes) {
  const bounds = new Map();
  for (const row of rawRoutes) {
    if (row.o !== 'KMB') continue;
    const bound = `${row.code}:${row.dir}`;
    const serviceType = row.st ?? 1;
    const group = bounds.get(bound) ?? new Map();
    group.set(serviceType, true);
    bounds.set(bound, group);
  }
  const multiPatternBounds = [...bounds]
    .filter(([, serviceTypes]) => serviceTypes.size > 1)
    .map(([bound]) => bound)
    .sort();
  const boundSet = new Set(multiPatternBounds);
  const routeTypes = [...new Set(rawRoutes
    .filter(row => row.o === 'KMB' && boundSet.has(`${row.code}:${row.dir}`))
    .map(row => `${row.code}:${row.st ?? 1}`))]
    .map(key => {
      const split = key.lastIndexOf(':');
      return {route:key.slice(0,split), serviceType:Number(key.slice(split+1))};
    })
    .sort((a,b) => a.route.localeCompare(b.route) || a.serviceType-b.serviceType);
  return {multiPatternBounds, routeTypes};
}

/**
 * Stable, balanced hourly sharding. A whole route code stays in one shard, so all service-type
 * choices needed to detect a collision are present together in the same scan.
 */
export function shardKmbGtfsOverlapTargets(targets, shardIndex, shardCount = 6) {
  if (!Number.isInteger(shardCount) || shardCount < 1) throw new RangeError('shardCount must be a positive integer');
  if (!Number.isInteger(shardIndex) || shardIndex < 0 || shardIndex >= shardCount) {
    throw new RangeError('shardIndex must be within shardCount');
  }
  const byRoute = new Map();
  for (const target of targets.routeTypes) {
    byRoute.set(target.route, [...(byRoute.get(target.route) ?? []), target]);
  }
  const loads = Array.from({length:shardCount}, () => 0);
  const assignment = new Map();
  const routes = [...byRoute].sort((a,b) => b[1].length-a[1].length || a[0].localeCompare(b[0]));
  for (const [route, routeTypes] of routes) {
    let selected = 0;
    for (let i=1;i<loads.length;i++) if (loads[i] < loads[selected]) selected=i;
    assignment.set(route,selected);
    loads[selected] += routeTypes.length;
  }
  const routeTypes = targets.routeTypes.filter(target => assignment.get(target.route) === shardIndex);
  const routesInShard = new Set(routeTypes.map(target => target.route));
  const multiPatternBounds = targets.multiPatternBounds.filter(bound => routesInShard.has(bound.slice(0,bound.lastIndexOf(':'))));
  return {routeTypes, multiPatternBounds, shardLoads:loads};
}

/**
 * Find exact same-time KMB events published under multiple service_types for which GTFS supports
 * at least two catalogue candidates. The service_type labels form the candidate set; GTFS is
 * diagnostic only, and this function does not change the KMB resolver's production decision.
 */
export function findKmbGtfsOverlaps(arrivals, catalogue) {
  const grouped = new Map();
  for (const arrival of arrivals) {
    if (arrival.service?.kind !== 'kmb' || !arrival.etaIso || !arrival.stop?.stopId) continue;
    const key = JSON.stringify([
      arrival.service.route,
      arrival.service.direction,
      arrival.stop.stopId,
      arrival.etaIso,
      arrival.state,
    ]);
    grouped.set(key,[...(grouped.get(key) ?? []),arrival]);
  }

  const overlaps = [];
  for (const observations of grouped.values()) {
    const types = [...new Set(observations.map(row => row.service.serviceType))].sort((a,b) => a-b);
    if (types.length < 2) continue;
    const first = observations[0];
    const resolution = resolveDeparture({
      ...first,
      alternatives:observations,
      journeyAmbiguous:true,
    },catalogue);
    const evidence = resolution.gtfsEvidence;
    if (!evidence || evidence.supported.length < 2) continue;
    const supportedServiceTypes = [...new Set(evidence.supported
      .filter(entry => entry.operator === 'KMB')
      .map(entry => entry.serviceType ?? 1))].sort((a,b) => a-b);
    if (supportedServiceTypes.length < 2) continue;
    const outsideServiceTypes = [...new Set(evidence.outsideWindow
      .filter(entry => entry.operator === 'KMB')
      .map(entry => entry.serviceType ?? 1))].sort((a,b) => a-b);
    const candidateServiceTypes = [...new Set(resolution.candidates
      .filter(entry => entry.operator === 'KMB')
      .map(entry => entry.serviceType ?? 1))].sort((a,b) => a-b);
    overlaps.push({
      route:first.service.route,
      direction:first.service.direction,
      stopId:first.stop.stopId,
      etaIso:first.etaIso,
      state:first.state,
      observedServiceTypes:types,
      candidateServiceTypes,
      gtfsSupportedServiceTypes:supportedServiceTypes,
      gtfsOutsideWindowServiceTypes:outsideServiceTypes,
      gtfsUnresolvedServiceTypes:candidateServiceTypes.filter(type =>
        !supportedServiceTypes.includes(type) && !outsideServiceTypes.includes(type)),
      basis:evidence.basis,
      evaluatedCount:evidence.evaluatedCount,
      candidateCount:evidence.candidateCount,
    });
  }
  return overlaps.sort((a,b) => a.etaIso.localeCompare(b.etaIso) || a.route.localeCompare(b.route) || a.stopId.localeCompare(b.stopId));
}
