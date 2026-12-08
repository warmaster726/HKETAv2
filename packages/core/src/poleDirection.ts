import type { StopInfo } from "./types.js";

export type RouteDirectionEvidence = "same" | "opposite" | "conflict" | "unknown";

/** Missing route metadata is not proof of disjoint service lists.
 * Keys include operator/canonical joint identity; bounds do not make one line into two.
 */
export function hasDisjointPublishedRoutes(a: StopInfo, b: StopInfo): boolean {
  const one = Object.keys(a.pole?.routes ?? {}),
    two = Object.keys(b.pole?.routes ?? {});
  return (
    one.length > 0 && two.length > 0 && !one.some((route) => Object.hasOwn(b.pole!.routes!, route))
  );
}

/** Compare shared published services, never unrelated route numbers or a majority vote.
 * A service calling in both bounds (or looping back through a pole) cannot decide its side.
 * Different short-working destinations in the same bound are not opposite-direction proof.
 */
export function routeDirectionEvidence(
  a: StopInfo,
  b: StopInfo,
  onlyRoutes?: readonly string[],
): RouteDirectionEvidence {
  let same = false,
    opposite = false;
  for (const [route, one] of Object.entries(a.pole?.routes ?? {})) {
    if (onlyRoutes && !onlyRoutes.includes(route)) continue;
    const two = b.pole?.routes?.[route];
    if (
      !two ||
      one.ambiguous ||
      two.ambiguous ||
      one.bounds.length !== 1 ||
      two.bounds.length !== 1
    )
      continue;
    const commonDestination = one.destinations.some((destination) =>
      two.destinations.includes(destination),
    );
    if (one.bounds[0] === two.bounds[0]) {
      // A common published bound is usable when destinations agree or are unavailable.
      // Distinct short-working termini alone do not establish either direction relationship.
      if (commonDestination || !one.destinations.length || !two.destinations.length) same = true;
    } else if (!commonDestination) {
      opposite = true;
    }
  }
  if (same && opposite) return "conflict";
  return opposite ? "opposite" : same ? "same" : "unknown";
}
