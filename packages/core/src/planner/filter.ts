/**
 * Means-of-transport filter for the trip planner.
 *
 * The filter works at operator level, as a rider chooses it: MTR, minibus (GMB), KMB, Citybus
 * and NLB. LWB is not a separate choice: the catalogue stores its routes under KMB (the app
 * prints LWB only as a display label, via `routeDisplayOperator`), so KMB and LWB are the same
 * option here by construction. Patterns and stops of an operator that is switched off are left
 * out of the search entirely, so they cannot be ridden or used as a transfer point.
 */
import type { PlanPattern } from "./types.js";

export const TRANSPORT_KEYS = ["mtr", "minibus", "kmb", "ctb", "nlb"] as const;
export type TransportKey = (typeof TRANSPORT_KEYS)[number];
export type TransportFilter = ReadonlySet<TransportKey>;

export const ALL_TRANSPORT: TransportFilter = new Set<TransportKey>(TRANSPORT_KEYS);

/** The filter option an operator belongs to, or null for an operator the planner does not use. */
export function transportKeyOf(operator: string): TransportKey | null {
  switch (operator.trim().toUpperCase()) {
    case "MTR":
      return "mtr";
    case "GMB":
      return "minibus";
    case "KMB":
    case "LWB":
      return "kmb";
    case "CTB":
      return "ctb";
    case "NLB":
      return "nlb";
    default:
      return null;
  }
}

export function patternAllowed(pattern: PlanPattern, filter: TransportFilter): boolean {
  const key = transportKeyOf(pattern.operator);
  return key !== null && filter.has(key);
}

/** A node id is `MTR:<code>` for a station and `<OPERATOR>:<stopId>` for a bus stop. */
export function nodeAllowed(nodeId: string, filter: TransportFilter): boolean {
  const key = transportKeyOf(nodeId.slice(0, Math.max(0, nodeId.indexOf(":"))));
  return key !== null && filter.has(key);
}
