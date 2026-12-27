/**
 * Decide whether the hkbus.app Citybus fare build should retain the committed artefact or
 * download `routeFareList.min.json`.
 *
 * The open-data KV publish workflow sets `CTB_FARES_REFRESH=false` so it neither contacts the
 * third-party hkbus.app endpoint nor recreates the excluded `.cache/hkbus` cache. Explicit
 * `--refresh` flags always win; ordinary local `npm run fares:ctb` runs remain unchanged when
 * the variable is absent.
 */
export interface CtbFaresRefreshDecision {
  skip: boolean;
  refresh: boolean;
}

export function ctbFaresRefreshOptions(
  policy: string | undefined,
  args: readonly string[] = [],
  artifactExists = true,
): CtbFaresRefreshDecision {
  const forceRefresh = args.includes("--refresh");
  if (policy === "false" && !forceRefresh) {
    if (!artifactExists) {
      throw new Error(
        "Cannot skip the Citybus hkbus fare refresh: data/ctb-fares.json is missing.",
      );
    }
    return { skip: true, refresh: false };
  }
  return { skip: false, refresh: forceRefresh || policy === "true" };
}
