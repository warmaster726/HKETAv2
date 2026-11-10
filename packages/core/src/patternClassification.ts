import type {RouteEntry} from './types.js';

/** Presentation class of a published native pattern, independent of ETA/vehicle matching. */
export function isNonBaselinePattern(entry: RouteEntry): boolean {
  if (entry.special || entry.variant !== undefined) return true;
  if (entry.operator === 'KMB' || entry.operator === 'LWB') return (entry.serviceType ?? 1) !== 1;
  if (entry.operator === 'GMB' || entry.operator === 'NLB') {
    return Boolean(entry.description?.en?.trim() || entry.description?.tc?.trim());
  }
  return false;
}
