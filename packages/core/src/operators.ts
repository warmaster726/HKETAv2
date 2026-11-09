import { LWB_ROUTE_CODES } from "./data/lwbRoutes.js";
import type { Operator } from "./types.js";

const lwb = new Set(LWB_ROUTE_CODES);

/**
 * Rider-facing company only. The KMB API/catalogue also carries LWB routes under KMB.
 * Never rewrite native services, stop IDs, cache/pin keys, fares or joint matching.
 * A route code without a KMB-family operator is not evidence of LWB ownership.
 */
export function routeDisplayOperator(operator: Operator, route?: string | null): Operator {
  return operator === "KMB" && lwb.has((route ?? "").trim().toUpperCase()) ? "LWB" : operator;
}
