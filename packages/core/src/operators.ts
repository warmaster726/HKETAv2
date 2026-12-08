import { runtimeReferenceTables } from "./referenceData.js";
import type { Operator } from "./types.js";
import type { StopCluster } from "./geo.js";

/**
 * Rider-facing company only. The KMB API/catalogue also carries LWB routes under KMB.
 * Never rewrite native services, stop IDs, cache/pin keys, fares or joint matching.
 * A route code without a KMB-family operator is not evidence of LWB ownership.
 */
export function routeDisplayOperator(operator: Operator, route?: string | null): Operator {
  return operator === "KMB" &&
    runtimeReferenceTables().lwbRouteCodes.has((route ?? "").trim().toUpperCase())
    ? "LWB"
    : operator;
}

/**
 * Operator tags for the existing stop row, derived from published routes at its own poles.
 * Display only: do not mutate native cluster operators, split rows or add partner feeds.
 */
export function stopDisplayOperators(
  cluster: Pick<StopCluster, "operators" | "members" | "poles">,
): Operator[] {
  const poles = cluster.poles?.length ? cluster.poles : cluster.members;
  const display = new Set<Operator>(cluster.operators.filter((op) => op !== "KMB" && op !== "LWB"));
  let hasFamilyPole = false;
  for (const pole of poles) {
    if (pole.operator !== "KMB" && pole.operator !== "LWB") {
      display.add(pole.operator);
      continue;
    }
    hasFamilyPole = true;
    const serving = new Set<Operator>();
    for (const key of Object.keys(pole.pole?.routes ?? {})) {
      const [owner, code] = key.split(":");
      if (!code) continue;
      if (owner === "KMB" || owner === "LWB") serving.add(routeDisplayOperator(owner, code));
      // A canonical joint key belongs to this pole's own native company, not its partner.
      else if (owner === "joint") serving.add(routeDisplayOperator(pole.operator, code));
    }
    if (serving.size) for (const operator of serving) display.add(operator);
    else display.add(pole.operator); // Missing published route evidence keeps the native tag.
  }
  if (!hasFamilyPole) for (const op of cluster.operators) display.add(op);
  const order: readonly Operator[] = ["KMB", "LWB", "CTB", "NLB", "GMB"];
  return order.filter((op) => display.has(op));
}
