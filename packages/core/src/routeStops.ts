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

/** What identifies one call of a stop on a route: the stop *and* the numbered call there. */
export function routeRowKey(row: {
  seq: number;
  stop: { operator: Operator; stopId: string };
}): string {
  return `${row.stop.operator}:${row.stop.stopId}:${row.seq}`;
}

/**
 * Which of a route's calls at a stop the rider meant.
 *
 * A list of stops is not a list of places. A circular route ends where it began — Citybus 37B
 * calls at Chi Fu 置富 first and last — and `assembleRouteRows` keeps both calls on purpose,
 * because the ride back to the terminus is a stop you can get off at. Anything that assumes a
 * stop appears once in a route is therefore wrong on every loop in the network: two rows of
 * the list then share one identity, and React duplicates the child it cannot tell apart, so
 * the terminus reappears once per re-render.
 *
 * So a row is keyed by its call (`routeRowKey`), and a tap is resolved to a call: the stop key
 * names the place, and the feed's own sequence number picks which visit, when the feed gave
 * one. The stop key still wins over an in-range number when the two disagree about the whole
 * route — the ETA feed and the route-stop list number a route differently when a stop is missing
 * from the directory — because a single call at that stop can only be the one that was tapped.
 * At a repeated pole, following still requires the exact native call number; an out-of-range
 * number is never attached to another call.
 */
export function callAtStop<R extends { seq: number; stop: { operator: Operator; stopId: string } }>(
  rows: readonly R[],
  stopKey: string,
  publishedSeq: number | null = null,
  strictRepeatedCall = false,
): R | null {
  const atStop = rows.filter((row) => `${row.stop.operator}:${row.stop.stopId}` === stopKey);
  const first = atStop[0];
  if (first === undefined) return null;
  if (atStop.length === 1) {
    // A single native call is unambiguous when the ETA feed's numbering is offset, but reject
    // an impossible out-of-range number instead of attaching it to an unrelated stop.
    if (strictRepeatedCall && publishedSeq !== null) {
      const sequences = rows.map((row) => row.seq);
      if (publishedSeq < Math.min(...sequences) || publishedSeq > Math.max(...sequences))
        return null;
    }
    return first;
  }
  // Tracking must not guess which lap was tapped when the native pole repeats.
  if (strictRepeatedCall)
    return publishedSeq === null ? null : (atStop.find((row) => row.seq === publishedSeq) ?? null);
  if (publishedSeq === null) return first;
  // The visit the feed numbered. `reduce` without a seed keeps the earliest of two equally near
  // calls, which is the one a rider scrolling the list reaches first.
  return atStop.reduce((best, row) =>
    Math.abs(row.seq - publishedSeq) < Math.abs(best.seq - publishedSeq) ? row : best,
  );
}
