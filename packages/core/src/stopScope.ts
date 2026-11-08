import { boardingHeading, compatibleStopNames, haversineMeters, headingDifference, gridOf, stopsWithin } from './geo.js';
import type { SelectedStop, StopCluster } from './geo.js';
import type { StopInfo } from './types.js';

export interface StopPoleQuery {
  pole: SelectedStop;
  own: boolean;
  jointKeys: readonly string[];
}

/** Partner feeds augment only joint lines, never expand this stop into a whole-place board. */
export function stopPoleQueries(cluster: StopCluster, stops: readonly StopInfo[]): StopPoleQuery[] {
  const own = cluster.poles?.length ? cluster.poles : cluster.members;
  const plan: StopPoleQuery[] = own.map(pole => ({ pole, own: true, jointKeys: [] }));
  const keys = new Set(own.map(p => `${p.operator}:${p.stopId}`));
  for (const pole of own) {
    if (!pole.pole?.joint?.length) continue;
    for (const candidate of stopsWithin(gridOf(stops), pole, 40)) {
      if (keys.has(`${candidate.operator}:${candidate.stopId}`) || candidate.operator === pole.operator) continue;
      if (haversineMeters(pole, candidate) > 40 || !compatibleStopNames(pole, candidate)) continue;
      const shared = pole.pole.joint.filter(key => candidate.pole?.joint?.includes(key));
      if (!shared.length) continue;
      // A published common canonical joint bound is direction evidence, including at bends
      // where geometry is uncertain. Reject known contradictory roadside bearings.
      const one = boardingHeading(pole), two = boardingHeading(candidate);
      if (one !== undefined && two !== undefined &&
          headingDifference(one, two) > 35 &&
          !(pole.pole.terminal && candidate.pole?.terminal)) continue;
      const existing = plan.find(query => query.pole.operator === candidate.operator && query.pole.stopId === candidate.stopId);
      if (existing) existing.jointKeys = [...new Set([...existing.jointKeys, ...shared])];
      else plan.push({ pole: { ...candidate, distanceM: haversineMeters(cluster, candidate) }, own: false, jointKeys: shared });
    }
  }
  return plan;
}
