/**
 * What a line *is*, before anything is displayed.
 *
 * Every rule in this package is keyed on identity, and getting identity wrong is what made the
 * previous app hard to change: the same question — "are these two rows the same line?" — was
 * answered one way for search, another for the stop screen and a third for the saved board, so
 * a fix in one place left the other two wrong.
 *
 * Three levels, and nothing below may be conflated with the one above:
 *
 *   number   what a rider says out loud — "104". Shared between companies and, on the
 *            minibuses, between unrelated routes.
 *   line     operator + number + bound. This is what one row represents: KMB's 104 outbound and
 *            Citybus's 104 outbound are two lines that a joint service pairs up.
 *   pattern  a line plus the operator's own variant field — KMB's `service_type`, the minibus
 *            route/sequence ids. Two patterns of one line are two journeys of the same service.
 *
 * Citybus has no variant field at all: a second journey is a second stop table, which the build
 * numbers. That number identifies a pattern; it never changes which line a row belongs to.
 */

export type OperatorId = "KMB" | "LWB" | "CTB" | "NLB" | "GMB";

/** Which way a bus is going. Operators publish exactly two for a normal route, one for a loop. */
export type Bound = "O" | "I";

/** The parts of a service this package needs. Structurally satisfiable by the app's own types. */
export interface ServiceLike {
  kind: "kmb" | "ctb" | "nlb" | "gmb";
  operator: OperatorId;
  /** KMB/LWB route number or CTB number; the minibuses carry their number in `routeCode`. */
  route?: string;
  routeCode?: string | null;
  direction?: Bound;
  /** KMB/LWB native pattern identifier; numeric order does not classify a journey. */
  serviceType?: number;
  /** GMB only: the operator's own ids, which are the only way to tell two minibus routes apart. */
  routeId?: number;
  routeSeq?: number;
}

export function isFranchised(service: ServiceLike): boolean {
  return service.kind !== "gmb";
}

/** The number a rider would say. Empty when the feed has not told us, which is never a match. */
export function numberOf(service: ServiceLike): string {
  const code = service.kind === "gmb" ? service.routeCode : service.route;
  return (code ?? "").trim().toUpperCase();
}

/**
 * The identity of one row on a screen.
 *
 * The minibuses are keyed by their own ids because a number is not unique to a route: 69 is a
 * Cyberport–Quarry Bay service *and* a Laguna City–Kowloon City one, run by different operators.
 * Folding those together would delete one of them from every list it belongs to.
 */
export function lineKey(service: ServiceLike): string {
  if (service.kind === "gmb") return `GMB:${service.routeId ?? ""}:${service.routeSeq ?? ""}`;
  return `${service.operator}:${numberOf(service)}:${service.direction ?? ""}`;
}

/** The identity of one published journey: a line plus the operator's variant field. */
export function patternKey(service: ServiceLike): string {
  if (service.kind === "gmb") return lineKey(service);
  if (service.kind === "ctb") return lineKey(service);
  // NLB numbers the journey, not the variant: one routeId is one published pattern, and the
  // four routeIds of "11" are four different runs of the same line.
  if (service.kind === "nlb") return `${lineKey(service)}:${service.routeId ?? ""}`;
  return `${lineKey(service)}:${service.serviceType ?? 1}`;
}

export function sameLine(a: ServiceLike, b: ServiceLike): boolean {
  return lineKey(a) === lineKey(b);
}

/** The other end of the diagram. A loop has no other end; see `circular.ts`. */
export function oppositeBound(bound: Bound): Bound {
  return bound === "O" ? "I" : "O";
}
