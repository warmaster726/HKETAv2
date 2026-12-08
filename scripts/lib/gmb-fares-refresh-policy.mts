/**
 * Decide whether a GMB fare build should reuse the committed artefact or refresh its TD XML.
 *
 * The scheduled publisher sets GMB_FARES_REFRESH to "true" only on the monthly GMB cadence
 * and to "false" on the other weekly runs. An explicit refresh flag always wins; ordinary
 * local `npm run fares:gmb` calls remain unchanged when the variable is absent.
 */
export interface GmbFaresRefreshDecision {
  skip: boolean;
  refresh: boolean;
}

export function gmbFaresRefreshOptions(
  policy: string | undefined,
  args: readonly string[] = [],
  artifactExists = true,
): GmbFaresRefreshDecision {
  const forceRefresh = args.includes("--refresh") || args.includes("--refresh-gmb-xml");
  if (policy === "false" && !forceRefresh) {
    if (!artifactExists) {
      throw new Error(
        "Cannot skip the scheduled GMB fare refresh: data/gmb-fares.json is missing.",
      );
    }
    return { skip: true, refresh: false };
  }
  return { skip: false, refresh: forceRefresh || policy === "true" };
}
