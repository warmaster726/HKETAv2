/**
 * Compatibility projection of TD's GMB OD matrix for the current boarding-fare UI.
 *
 * The authoritative matrix is built from native FARE_GMB ON_SEQ/OFF_SEQ rows. This view
 * stores the fare from each route stop to that route sequence's final stop; it performs no
 * place-name or fare-section matching.
 */
export interface GmbStopFareTable {
  /** TD stop ids in the route's native stop-sequence order. */
  ids: string[];
  /** Fare from each stop to the route sequence's final stop; null means no positive fare. */
  f: Array<number | null>;
}

/** One route-sequence fare projection, keyed by native TD identity. */
export type GmbStopFares = Record<string, GmbStopFareTable>;

export const gmbStopFareKey = (routeId: number, routeSeq: number) => `${routeId}|${routeSeq}`;

/** Undefined means no stop-level projection exists; null means no positive fare at that stop. */
export function gmbStopFare(
  fares: GmbStopFares | undefined,
  routeId: number | undefined,
  routeSeq: number | undefined,
  stopId: string,
): number | null | undefined {
  if (!fares || routeId === undefined || routeSeq === undefined) return undefined;
  const row = fares[gmbStopFareKey(routeId, routeSeq)];
  if (!row) return undefined;
  const index = row.ids.indexOf(stopId);
  if (index < 0 || index >= row.f.length) return undefined;
  const value = row.f[index];
  return typeof value === "number" && value > 0 ? value : null;
}
