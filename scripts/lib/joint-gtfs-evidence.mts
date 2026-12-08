export interface JointGtfsMapping {
  key: string;
  gtfsRouteId: string;
  directionId: string;
  agencyId: string;
  crosswalkEvidence?: { resolutionBasis?: string };
}

export interface JointScheduleArtifact {
  verifiedMappings?: JointGtfsMapping[];
}

export interface OfficialJointEvidence {
  routes: string[];
  bounds: Array<[string, Array<["O" | "I", "O" | "I"]>]>;
  rejectedAmbiguousGroups: number;
}

export interface OfficialJointJourneyEvidence {
  pairs: Array<[string, [string, string]]>;
  rejectedAmbiguousGroups: number;
  rejectedNonUniquePatterns: number;
}

function nativeParts(
  key: string,
  expectedOperator: "KMB" | "CTB",
): { code: string; bound: "O" | "I" } | null {
  const parts = key.split(":");
  if (parts[0] !== expectedOperator || !parts[1] || (parts[2] !== "O" && parts[2] !== "I"))
    return null;
  return { code: parts[1], bound: parts[2] };
}

function eligibleRows(artifact: JointScheduleArtifact, operator: "KMB" | "CTB") {
  return (artifact.verifiedMappings ?? []).flatMap((mapping) => {
    if (mapping.crosswalkEvidence?.resolutionBasis !== "unique-sequence") return [];
    if (mapping.agencyId !== "KMB+CTB" && mapping.agencyId !== "LWB+CTB") return [];
    const native = nativeParts(mapping.key, operator);
    if (!native || !mapping.gtfsRouteId || !mapping.directionId) return [];
    return [
      {
        ...native,
        routeId: String(mapping.gtfsRouteId),
        directionId: String(mapping.directionId),
        agencyId: mapping.agencyId,
      },
    ];
  });
}

/**
 * A route is joint only when TD's official combined-agency route record is independently
 * crosswalked, uniquely and in order, to both operators' native route patterns. The shared
 * official route_id + direction_id establishes the bound correspondence; code, terminus, and
 * geometric similarity alone never create a joint classification.
 */
export function deriveOfficialJointJourneyPairs(
  kmbArtifact: JointScheduleArtifact,
  ctbArtifact: JointScheduleArtifact,
): OfficialJointJourneyEvidence {
  const eligible = (artifact: JointScheduleArtifact, operator: "KMB" | "CTB") =>
    (artifact.verifiedMappings ?? []).flatMap((mapping) => {
      if (mapping.crosswalkEvidence?.resolutionBasis !== "unique-sequence") return [];
      if (mapping.agencyId !== "KMB+CTB" && mapping.agencyId !== "LWB+CTB") return [];
      const parts = mapping.key.split(":");
      if (parts[0] !== operator || !parts[1] || (parts[2] !== "O" && parts[2] !== "I")) return [];
      const nativeId = parts[3];
      if (!nativeId) return [];
      const key =
        operator === "CTB"
          ? nativeId === "0"
            ? `CTB:${parts[2]}:1`
            : `CTB:${parts[2]}:v${nativeId}`
          : `KMB:${parts[2]}:${nativeId}`;
      if (!mapping.gtfsRouteId || !mapping.directionId) return [];
      return [
        {
          code: parts[1],
          routeId: String(mapping.gtfsRouteId),
          directionId: String(mapping.directionId),
          agencyId: mapping.agencyId,
          nativeKey: key,
        },
      ];
    });
  const left = eligible(kmbArtifact, "KMB");
  const right = eligible(ctbArtifact, "CTB");
  const groups = new Map<string, { left: Set<string>; right: Set<string> }>();
  for (const a of left)
    for (const b of right) {
      if (
        a.code !== b.code ||
        a.routeId !== b.routeId ||
        a.directionId !== b.directionId ||
        a.agencyId !== b.agencyId
      )
        continue;
      const groupKey = [a.code, a.routeId, a.directionId, a.agencyId].join("|");
      const group = groups.get(groupKey) ?? { left: new Set<string>(), right: new Set<string>() };
      group.left.add(a.nativeKey);
      group.right.add(b.nativeKey);
      groups.set(groupKey, group);
    }

  const leftGroups = new Map<string, Set<string>>();
  const rightGroups = new Map<string, Set<string>>();
  for (const [groupKey, group] of groups) {
    const code = groupKey.split("|")[0]!;
    for (const key of group.left) {
      const patternKey = `${code}|${key}`;
      (leftGroups.get(patternKey) ?? leftGroups.set(patternKey, new Set()).get(patternKey)!).add(
        groupKey,
      );
    }
    for (const key of group.right) {
      const patternKey = `${code}|${key}`;
      (rightGroups.get(patternKey) ?? rightGroups.set(patternKey, new Set()).get(patternKey)!).add(
        groupKey,
      );
    }
  }
  const pairs: Array<[string, [string, string]]> = [];
  let rejectedAmbiguousGroups = 0;
  let rejectedNonUniquePatterns = 0;
  for (const [groupKey, group] of groups) {
    if (group.left.size !== 1 || group.right.size !== 1) {
      rejectedAmbiguousGroups += 1;
      continue;
    }
    const [a] = group.left;
    const [b] = group.right;
    const code = groupKey.split("|")[0]!;
    if (
      leftGroups.get(`${code}|${a!}`)?.size !== 1 ||
      rightGroups.get(`${code}|${b!}`)?.size !== 1
    ) {
      rejectedNonUniquePatterns += 1;
      continue;
    }
    pairs.push([code, [a!, b!].sort() as [string, string]]);
  }
  pairs.sort(
    ([codeA, pairA], [codeB, pairB]) =>
      codeA.localeCompare(codeB, "en", { numeric: true }) ||
      pairA[0].localeCompare(pairB[0]) ||
      pairA[1].localeCompare(pairB[1]),
  );
  return { pairs, rejectedAmbiguousGroups, rejectedNonUniquePatterns };
}

export function deriveOfficialJointEvidence(
  kmbArtifact: JointScheduleArtifact,
  ctbArtifact: JointScheduleArtifact,
): OfficialJointEvidence {
  const kmbRows = eligibleRows(kmbArtifact, "KMB");
  const ctbRows = eligibleRows(ctbArtifact, "CTB");
  const groups = new Map<string, { kmb: Set<string>; ctb: Set<string> }>();
  for (const kmb of kmbRows)
    for (const ctb of ctbRows) {
      if (
        kmb.code !== ctb.code ||
        kmb.routeId !== ctb.routeId ||
        kmb.directionId !== ctb.directionId ||
        kmb.agencyId !== ctb.agencyId
      )
        continue;
      const key = [kmb.code, kmb.routeId, kmb.directionId, kmb.agencyId].join("|");
      const group = groups.get(key) ?? { kmb: new Set<string>(), ctb: new Set<string>() };
      group.kmb.add(kmb.bound);
      group.ctb.add(ctb.bound);
      groups.set(key, group);
    }

  const pairsByRoute = new Map<string, Set<string>>();
  let rejectedAmbiguousGroups = 0;
  for (const [groupKey, group] of groups) {
    if (group.kmb.size !== 1 || group.ctb.size !== 1) {
      rejectedAmbiguousGroups += 1;
      continue;
    }
    const [code] = groupKey.split("|");
    const kmbBound = [...group.kmb][0]! as "O" | "I";
    const ctbBound = [...group.ctb][0]! as "O" | "I";
    const pairs = pairsByRoute.get(code!) ?? new Set<string>();
    pairs.add(`${kmbBound}:${ctbBound}`);
    pairsByRoute.set(code!, pairs);
  }

  const bounds = [...pairsByRoute.entries()]
    .map(
      ([code, pairs]) =>
        [code, [...pairs].sort().map((pair) => pair.split(":"))] as [
          string,
          Array<["O" | "I", "O" | "I"]>,
        ],
    )
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
  return { routes: bounds.map(([code]) => code), bounds, rejectedAmbiguousGroups };
}
