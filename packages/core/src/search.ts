import type { RouteEntry, StopInfo } from "./types.js";
import { warmRouteSearchIndex } from "./search/routeSearch.js";
import { warmStopSearchIndex } from "./search/stopSearch.js";

export { parseRouteQuery } from "./search/routeQuery.js";
export type { ParsedRouteQuery } from "./search/routeQuery.js";
export { codeMatchList, searchRoutes } from "./search/routeSearch.js";
export type { RouteSearchHit, RouteSearchOptions } from "./search/routeSearch.js";
export { scoreStopName, searchStops } from "./search/stopSearch.js";
export type { StopSearchHit } from "./search/stopSearch.js";

/** Prepare both local indexes before the first query, without coupling their implementations. */
export function warmSearchIndex(stops: readonly StopInfo[], routes: readonly RouteEntry[]): void {
  warmStopSearchIndex(stops);
  warmRouteSearchIndex(routes);
}
