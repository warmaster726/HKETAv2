/**
 * Circular routes: the case that quietly breaks every "there are two of everything" assumption.
 *
 * A loop is published as **one** bound — Citybus 12A, KMB 5M, most of the minibus "CIRCULAR"
 * services — and its last stop is its first stop again. Everything downstream has to know that:
 *
 *   * the direction switch has nothing to switch to, and offering it is a dead button;
 *   * "inbound" is not the return trip, because there is no return trip;
 *   * the terminus printed on the row is where the rider boards, so a row titled with the
 *     far end would send them to the wrong place;
 *   * the boarding fare is not a section fare just because the kerb is late in the sequence.
 *
 * The test is on the *published* shape rather than on a hand-maintained list, because the list
 * is the thing that goes stale: a route is circular when its two ends name the same place, or
 * when the operator's own remark for the pattern says 「循環」/"Circular".
 */

export interface Names {
  en?: string | null;
  tc?: string | null;
  sc?: string | null;
}

/** Compare the way the operators write the same place twice: case, spacing and width folded. */
export function placeKey(name: string | null | undefined): string {
  return (name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\(circular\)/g, "")
    .replace(/\bcicrular\b/g, "")
    .replace(/[\s,.'’()\-]/g, "");
}

/** Do two ends of a route name the same place? */
export function samePlace(a: Names | null | undefined, b: Names | null | undefined): boolean {
  for (const [left, right] of [
    [a?.en, b?.en],
    [a?.tc, b?.tc],
    [a?.sc, b?.sc],
  ] as [string | undefined, string | undefined][]) {
    const one = placeKey(left);
    const two = placeKey(right);
    if (one && two && one === two) return true;
  }
  return false;
}

/**
 * Is this route a loop?
 *
 * Two independent signals, either of which is enough. The shape is the operator's own publishing
 * (both ends the same place); the remark is what it prints on the pattern for that journey. A
 * route whose ends merely *look* alike — two different "Central" piers — is caught by comparing
 * whole names, never by substring.
 */
export function isCircularRoute(input: {
  origin?: Names | null;
  destination?: Names | null;
  remark?: string | null;
  /**
   * The stop list as the operator publishes it, in order.
   *
   * Citybus 12A is the case this exists for: its ordinary journey is titled "Admiralty (Tamar
   * Street) → MacDonnell Road", so the two ends name different places, and it is still a loop —
   * the sixteenth stop is the first one again. The list says so where the names do not.
   */
  stops?: readonly string[];
}): boolean {
  if (input.remark && /循環|circular|loop/i.test(input.remark)) return true;
  if (samePlace(input.origin ?? null, input.destination ?? null)) return true;
  const stops = input.stops ?? [];
  // Two stops are never a loop: a return trip ends where it started only when it went away.
  return stops.length > 2 && stops[0] === stops[stops.length - 1];
}

/**
 * Which bounds a loop offers.
 *
 * One. The row that exists *is* the loop; there is no second one to offer, and a switch that
 * offers it produces a screen with nothing on it.
 */
export function boundsOf(input: { circular: boolean; bounds: readonly ("O" | "I")[] }): ("O" | "I")[] {
  if (!input.circular) return [...input.bounds];
  const only = input.bounds[0];
  return only ? [only] : [];
}

/**
 * What to call the direction of a loop on screen.
 *
 * Not "outbound": the bus ends where it started, so a word that implies a journey to somewhere
 * else is wrong. The UI prints this instead of a direction pill.
 */
export function boundLabel(circular: boolean, bound: "O" | "I"): "circular" | "outbound" | "inbound" {
  if (circular) return "circular";
  return bound === "O" ? "outbound" : "inbound";
}
