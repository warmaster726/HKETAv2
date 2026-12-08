import { haversineMeters } from "./geo.js";
import type { SelectedStop, StopCluster } from "./geo.js";
import type { StopInfo } from "./types.js";
import { compatibleJointStopCandidate, compatibleJointStopNames } from "./jointStopPairs.js";

/** Separate from pole grouping: partner feeds must remain directly local to an own pole. */
export { JOINT_PARTNER_WITHIN_M } from "./jointStopPairs.js";

export interface StopPoleQuery {
  pole: SelectedStop;
  own: boolean;
  jointKeys: readonly string[];
}

/** Partner feeds augment only joint lines, never expand this stop into a whole-place board. */
export function stopPoleQueries(cluster: StopCluster, stops: readonly StopInfo[]): StopPoleQuery[] {
  const own = cluster.poles?.length ? cluster.poles : cluster.members;
  const plan: StopPoleQuery[] = own.map((pole) => ({ pole, own: true, jointKeys: [] }));
  const keys = new Set(own.map((p) => `${p.operator}:${p.stopId}`));
  const byKey = directoryByKey(stops);
  for (const pole of own) {
    for (const key of pole.pole?.joint ?? []) {
      const partners = pole.pole?.jointPartners?.[key] ?? [];
      if (partners.length !== 1) continue;
      for (const partnerId of partners) {
        const candidate = byKey.get(partnerId);
        if (!candidate || keys.has(partnerId) || !candidate.pole?.joint?.includes(key)) continue;
        const counterpart = `${pole.operator}:${pole.stopId}`;
        // Both records must agree: a stale or one-sided link cannot import a feed.
        const reverse = candidate.pole?.jointPartners?.[key];
        if (
          reverse?.length !== 1 ||
          reverse[0] !== counterpart ||
          !compatibleJointStopCandidate(pole, candidate, key) ||
          !compatibleJointStopNames(pole, candidate, true)
        )
          continue;
        const existing = plan.find(
          (query) =>
            query.pole.operator === candidate.operator && query.pole.stopId === candidate.stopId,
        );
        if (existing) existing.jointKeys = [...new Set([...existing.jointKeys, key])].sort();
        else
          plan.push({
            pole: { ...candidate, distanceM: haversineMeters(cluster, candidate) },
            own: false,
            jointKeys: [key],
          });
      }
    }
  }
  return plan;
}

const directoryCache = new WeakMap<readonly StopInfo[], Map<string, StopInfo>>();
function directoryByKey(stops: readonly StopInfo[]): Map<string, StopInfo> {
  let byKey = directoryCache.get(stops);
  if (!byKey) {
    byKey = new Map(stops.map((stop) => [`${stop.operator}:${stop.stopId}`, stop]));
    directoryCache.set(stops, byKey);
  }
  return byKey;
}
