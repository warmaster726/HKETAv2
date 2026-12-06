/** Native TD GMB fare projections, keyed by routeId|routeSeq. The lossless destination-specific
 * matrix is staged in a separate KV key; these maps are compact views for the current UI. */
export type GmbFlatFares = Record<string, number>;
export type GmbFullFares = Record<string, number>;

export const gmbFareKey = (routeId: number, routeSeq: number): string => `${routeId}|${routeSeq}`;

/** The fare when every published OD cell is the same, or null when not flat/not known. */
export function gmbFlatFare(
  fares: GmbFlatFares | undefined,
  routeId: number | undefined,
  routeSeq: number | undefined,
): number | null {
  if (!fares || routeId === undefined || routeSeq === undefined) return null;
  const value = fares[gmbFareKey(routeId, routeSeq)];
  return typeof value === "number" && value > 0 ? value : null;
}

/** The route-level FULL_FARE from TD's ROUTE_GMB.xml, or null when it is zero/unpublished. */
export function gmbFullFare(
  fares: GmbFullFares | undefined,
  routeId: number | undefined,
  routeSeq: number | undefined,
): number | null {
  if (!fares || routeId === undefined || routeSeq === undefined) return null;
  const value = fares[gmbFareKey(routeId, routeSeq)];
  return typeof value === "number" && value > 0 ? value : null;
}
