import { boardingHeading, compatibleStopNames, haversineMeters, headingDifference } from "./geo.js";
import { routeDirectionEvidence } from "./poleDirection.js";
import type { Operator, StopInfo } from "./types.js";

export const JOINT_PARTNER_WITHIN_M = 40;

/** A published journey, with the independent company letters already mapped to one bound. */
export interface JointStopSequence {
  key: string;
  operator: Operator;
  stops: readonly string[];
}

/** A local candidate is not yet proof: it must also align with the published call order. */
export function compatibleJointStopCandidate(a: StopInfo, b: StopInfo, key: string): boolean {
  const distance = haversineMeters(a, b);
  if (a.operator === b.operator || !Number.isFinite(distance) || distance > JOINT_PARTNER_WITHIN_M)
    return false;
  const route = `joint:${key.slice(0, key.lastIndexOf(":"))}`;
  const evidence = routeDirectionEvidence(a, b, [route]);
  if (evidence === "opposite" || evidence === "conflict") return false;
  const one = boardingHeading(a),
    two = boardingHeading(b);
  return (
    evidence === "same" ||
    one === undefined ||
    two === undefined ||
    headingDifference(one, two) <= 35 ||
    Boolean(a.pole?.terminal && b.pole?.terminal)
  );
}

function withoutTerminalQualifier(stop: StopInfo): StopInfo {
  const strip = (value: string | null) =>
    (value ?? "")
      .replace(/\b(?:bus\s+)?(?:terminus|terminal)\b/gi, "")
      .replace(/(?:巴士)?(?:總站|总站)/g, "")
      .trim();
  return {
    ...stop,
    name: { en: strip(stop.name.en), tc: strip(stop.name.tc), sc: strip(stop.name.sc) },
  };
}

export function compatibleJointStopNames(
  a: StopInfo,
  b: StopInfo,
  allowTerminalQualifier = false,
): boolean {
  return (
    compatibleStopNames(a, b) ||
    (allowTerminalQualifier &&
      compatibleStopNames(withoutTerminalQualifier(a), withoutTerminalQualifier(b)))
  );
}

type Call = { stop: StopInfo; first: boolean };
type Score = { count: number; cost: number };
const equal = (a: Score, b: Score) => a.count === b.count && Math.abs(a.cost - b.cost) <= 1e-6;
const better = (a: Score, b: Score): Score =>
  a.count > b.count || (a.count === b.count && a.cost < b.cost) ? a : b;

/**
 * Match published calls monotonically and one-to-one, maximizing coverage before minimizing
 * distance. Collect EVERY optimal counterpart, not an arbitrary tie-break. Across patterns,
 * only reciprocal singleton counterparts survive. These are feed links, not physical-pole IDs.
 */
export function buildJointStopPartners(
  stops: readonly StopInfo[],
  journeys: readonly JointStopSequence[],
): Map<string, Record<string, string[]>> {
  const byId = new Map(stops.map((stop) => [`${stop.operator}:${stop.stopId}`, stop]));
  const groups = new Map<string, JointStopSequence[]>();
  const seen = new Set<string>();
  for (const journey of journeys) {
    const signature = `${journey.key}|${journey.operator}|${journey.stops.join(",")}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    const group = groups.get(journey.key) ?? [];
    group.push(journey);
    groups.set(journey.key, group);
  }
  const out = new Map<string, Record<string, string[]>>();
  for (const [key, group] of groups) {
    const possibilities = new Map<string, Set<string>>();
    const forcedPairs = new Set<string>();
    const link = (a: StopInfo, b: StopInfo) => {
      const id = `${a.operator}:${a.stopId}`,
        other = `${b.operator}:${b.stopId}`;
      if (!possibilities.has(id)) possibilities.set(id, new Set());
      possibilities.get(id)!.add(other);
    };
    const calls = (journey: JointStopSequence): Call[] =>
      journey.stops.slice(0, -1).flatMap((id, index) => {
        const stop = byId.get(`${journey.operator}:${id}`);
        return stop ? [{ stop, first: index === 0 }] : [];
      });
    for (const one of group.filter((j) => j.operator === "KMB" || j.operator === "LWB")) {
      for (const two of group.filter((j) => j.operator === "CTB")) {
        const a = calls(one),
          b = calls(two),
          n = a.length,
          m = b.length;
        if (!n || !m) continue;
        const distance = a.map((left) =>
          b.map((right) => {
            if (
              left.first !== right.first ||
              !compatibleJointStopCandidate(left.stop, right.stop, key)
            )
              return Infinity;
            const namesMatch = compatibleJointStopNames(
              left.stop,
              right.stop,
              left.first && right.first,
            );
            return namesMatch ? haversineMeters(left.stop, right.stop) : Infinity;
          }),
        );
        const matrix = () =>
          Array.from({ length: n + 1 }, () =>
            Array.from({ length: m + 1 }, (): Score => ({ count: 0, cost: 0 })),
          );
        const prefix = matrix(),
          suffix = matrix();
        for (let i = 1; i <= n; i++)
          for (let j = 1; j <= m; j++) {
            let best = better(prefix[i - 1]![j]!, prefix[i]![j - 1]!);
            const cost = distance[i - 1]![j - 1]!;
            if (Number.isFinite(cost)) {
              const prior = prefix[i - 1]![j - 1]!;
              best = better(best, { count: prior.count + 1, cost: prior.cost + cost });
            }
            prefix[i]![j] = best;
          }
        for (let i = n - 1; i >= 0; i--)
          for (let j = m - 1; j >= 0; j--) {
            let best = better(suffix[i + 1]![j]!, suffix[i]![j + 1]!);
            const cost = distance[i]![j]!;
            if (Number.isFinite(cost)) {
              const tail = suffix[i + 1]![j + 1]!;
              best = better(best, { count: tail.count + 1, cost: tail.cost + cost });
            }
            suffix[i]![j] = best;
          }
        const optimum = prefix[n]![m]!;
        const maySkipA = a.map(() => false),
          maySkipB = b.map(() => false);
        // A reciprocal singleton is not enough if an equally good alignment can omit it.
        for (let i = 0; i <= n; i++)
          for (let j = 0; j <= m; j++) {
            const before = prefix[i]![j]!;
            if (i < n) {
              const after = suffix[i + 1]![j]!;
              if (
                equal(
                  { count: before.count + after.count, cost: before.cost + after.cost },
                  optimum,
                )
              )
                maySkipA[i] = true;
            }
            if (j < m) {
              const after = suffix[i]![j + 1]!;
              if (
                equal(
                  { count: before.count + after.count, cost: before.cost + after.cost },
                  optimum,
                )
              )
                maySkipB[j] = true;
            }
          }
        for (let i = 0; i < n; i++)
          for (let j = 0; j < m; j++) {
            const cost = distance[i]![j]!;
            if (!Number.isFinite(cost)) continue;
            const before = prefix[i]![j]!,
              after = suffix[i + 1]![j + 1]!;
            if (
              equal(
                { count: before.count + 1 + after.count, cost: before.cost + cost + after.cost },
                optimum,
              )
            ) {
              link(a[i]!.stop, b[j]!.stop);
              link(b[j]!.stop, a[i]!.stop);
              if (!maySkipA[i] && !maySkipB[j]) {
                const left = `${a[i]!.stop.operator}:${a[i]!.stop.stopId}`;
                const right = `${b[j]!.stop.operator}:${b[j]!.stop.stopId}`;
                forcedPairs.add(`${left}|${right}`);
                forcedPairs.add(`${right}|${left}`);
              }
            }
          }
      }
    }
    for (const [id, candidates] of possibilities) {
      if (candidates.size !== 1) continue;
      const partner = [...candidates][0]!;
      if (!forcedPairs.has(`${id}|${partner}`)) continue;
      if (possibilities.get(partner)?.size !== 1 || !possibilities.get(partner)!.has(id)) continue;
      const keys = out.get(id) ?? {};
      keys[key] = [partner];
      out.set(id, keys);
    }
  }
  return out;
}
