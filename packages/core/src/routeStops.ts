import { haversineMeters } from "./geo.js";
import type { LocalizedNames, Operator, StopInfo } from "./types.js";

/** One call on a route, as the operator published it. */
export interface PublishedRouteStop {
  stopId: string;
  seq: number;
  /**
   * The name the operator sent with this call, when the endpoint carries one.
   *
   * Minibus route-stop does; the bus route-stop feeds do not. It is the fallback for a stop
   * that is missing from the local directory — which is the normal state of affairs for
   * minibuses, whose directory is rebuilt monthly from a different publication.
   */
  name?: LocalizedNames;
}

/** One stop on a route, in the order the vehicle calls there. */
export interface AssembledRouteRow {
  seq: number;
  stop: StopInfo;
  /** Metres from the point the rider is standing at, or NaN when the stop has no coords. */
  distanceM: number;
}

const EMPTY_NAME: LocalizedNames = { en: "", tc: "", sc: null };

/**
 * Turn a published stop sequence into the rows a screen can draw.
 *
 * Two things used to go wrong here, both visible on minibus routes:
 *
 *  1. Every stop id was kept once, so a **circular route lost its last call** — the minibus
 *     loop returns to the terminus it started from, and that return is a real stop you can
 *     get off at. 54's "Central Ferry Piers → Queen Mary Hospital (Circular)" publishes 24
 *     calls and the app drew 22 of them.
 *  2. A stop id the directory had never seen was dropped, so the same route silently lost
 *     another call and its numbering jumped (1, 2, 4, 5 …). The operator had sent a name;
 *     the app threw it away because it could not compute a distance.
 *
 * Only stops repeated *consecutively* are collapsed: that is the same kerb listed twice, not
 * a second call. Two calls at the same stop later in the sequence are kept, with the seq the
 * operator gave them.
 */
export function assembleRouteRows(
  operator: Operator,
  published: readonly PublishedRouteStop[],
  lookup: (key: string) => StopInfo | undefined,
  origin: { lat: number; lng: number } | null,
): AssembledRouteRow[] {
  const rows: AssembledRouteRow[] = [];
  let previousId: string | null = null;

  for (const row of [...published].sort((a, b) => a.seq - b.seq)) {
    const stopId = String(row.stopId);
    if (stopId === previousId) continue;
    previousId = stopId;

    const key = `${operator}:${stopId}`;
    const known = lookup(key);
    if (known) {
      rows.push({
        seq: row.seq,
        stop: known,
        distanceM: origin ? haversineMeters(origin, known) : Number.NaN,
      });
      continue;
    }

    // Not in the directory: draw it anyway, named by the operator, without a distance.
    rows.push({
      seq: row.seq,
      stop: {
        operator,
        stopId,
        name: row.name && (row.name.en || row.name.tc) ? row.name : EMPTY_NAME,
        lat: Number.NaN,
        lng: Number.NaN,
      },
      distanceM: Number.NaN,
    });
  }

  return rows;
}
