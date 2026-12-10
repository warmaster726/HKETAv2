/**
 * Freshness and resume policy for the Citybus mobile census.
 *
 * A checkpoint is a resumability aid, not a publishable release. These helpers therefore keep
 * partial/failed refreshes non-publishable while allowing a subsequent run to retry only the
 * missing work. `refreshProgressAt`/`namesProgressAt` bound that retry window: after 14 days a
 * persistently failing route still causes a complete census refresh, so the rest of a mostly
 * successful snapshot cannot remain stale forever.
 */

export const CTB_MOBILE_REFRESH_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

export type CtbMobileRefreshMode = "reuse" | "retry" | "refresh";

export interface CtbMobileCachePolicyValue {
  fetchedAt?: unknown;
  namesAt?: unknown;
  refreshProgressAt?: unknown;
  namesProgressAt?: unknown;
  numbers?: unknown;
  refreshErrors?: unknown;
  nameErrors?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function hasErrors(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length > 0;
}

function freshTimestamp(value: unknown, now: number, maxAgeMs: number): boolean {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && now - timestamp <= maxAgeMs;
}

/** Decide whether the mobile route census needs no work, a failed-route retry, or a full sweep. */
export function ctbMobileCensusRefreshMode(
  cache: unknown,
  now = Date.now(),
  maxAgeMs = CTB_MOBILE_REFRESH_WINDOW_MS,
  expectedCodes?: readonly string[],
): CtbMobileRefreshMode {
  if (!isRecord(cache) || !isRecord(cache.numbers)) return "refresh";
  const value = cache as CtbMobileCachePolicyValue;
  const missing = expectedCodes?.some((code) => !Array.isArray(value.numbers?.[code])) ?? false;
  if (hasErrors(value.refreshErrors) || missing) {
    // Caches written before progress timestamps existed still get a bounded resume window. A
    // fresh-looking cache that does not cover the current route universe is partial too, so it
    // can never be reused as a complete census.
    return freshTimestamp(value.refreshProgressAt ?? value.fetchedAt, now, maxAgeMs)
      ? "retry"
      : "refresh";
  }
  return freshTimestamp(value.fetchedAt, now, maxAgeMs) ? "reuse" : "refresh";
}

/** Decide whether English journey names need no work, a failed-name retry, or a full pass. */
export function ctbMobileNamesRefreshMode(
  cache: unknown,
  now = Date.now(),
  maxAgeMs = CTB_MOBILE_REFRESH_WINDOW_MS,
  expectedCodes?: readonly string[],
): CtbMobileRefreshMode {
  if (!isRecord(cache) || !isRecord(cache.numbers)) return "refresh";
  const value = cache as CtbMobileCachePolicyValue;
  const missing = expectedCodes?.some((code) => !Array.isArray(value.numbers?.[code])) ?? false;
  if (hasErrors(value.nameErrors) || missing) {
    return freshTimestamp(value.namesProgressAt ?? value.namesAt, now, maxAgeMs)
      ? "retry"
      : "refresh";
  }
  return freshTimestamp(value.namesAt, now, maxAgeMs) ? "reuse" : "refresh";
}

/**
 * Route numbers a mobile census invocation must fetch. A forced run covers every current number;
 * a resume covers only missing/failed entries.
 */
export function ctbMobileCensusTargets(
  numbers: Record<string, unknown>,
  refreshErrors: Record<string, string>,
  codes: readonly string[],
  force: boolean,
): string[] {
  return codes.filter(
    (code) => force || !Array.isArray(numbers[code]) || typeof refreshErrors[code] === "string",
  );
}

/**
 * English-name work left for this invocation. A forced/full pass covers every known number; a
 * resume covers only numbers whose previous name lookup failed or was interrupted. If an older
 * cache has no per-number errors, the safe fallback is a full pass.
 */
export function ctbMobileNameTargets(
  numbers: Record<string, unknown>,
  nameErrors: Record<string, string>,
  codes: readonly string[],
  force: boolean,
): string[] {
  const known = codes.filter((code) => Array.isArray(numbers[code]));
  if (force) return known;
  const failed = known.filter((code) => typeof nameErrors[code] === "string");
  return failed.length > 0 ? failed : known;
}
