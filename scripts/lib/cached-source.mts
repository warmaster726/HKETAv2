import { readFile, stat, writeFile } from "node:fs/promises";
import type { FetchRawSourceOptions } from "./raw-source.mts";
import { describeSourceError, fetchRawSourceText, isTransientSourceError } from "./raw-source.mts";

export interface CachedSourceOptions extends FetchRawSourceOptions {
  cachePath: string;
  /** Bypass a hit and try the upstream; useful for scheduled refreshes. */
  refresh?: boolean;
  /**
   * Reuse a cache hit up to this age before requesting the upstream. With `refresh`, this is the
   * scheduled-run freshness window; without it, an omitted value keeps the historical
   * cache-first behavior.
   */
  maxCacheAgeMs?: number;
  /** Use a recent known-good body only after a transient upstream/network failure. */
  staleIfTransientError?: boolean;
  maxStaleAgeMs?: number;
}

export interface CachedSourceResult {
  text: string | null;
  source: "fresh" | "cache" | "stale-fallback" | "missing";
  staleAgeMs?: number;
  error?: string;
}

export { describeSourceError, isTransientSourceError } from "./raw-source.mts";

/**
 * Fetch and cache a complete text source. On a forced refresh, stale content is used only for
 * an explicitly enabled, recent-cache fallback after transient failures; hard refusals such as
 * HTTP 403 and permanent 4xx responses remain failures/missing data.
 */
export async function fetchCachedSourceText(
  sourceUrl: string,
  options: CachedSourceOptions,
): Promise<CachedSourceResult> {
  let cachedText: string | null = null;
  let cachedAt = 0;
  try {
    const [text, metadata] = await Promise.all([
      readFile(options.cachePath, "utf8"),
      stat(options.cachePath),
    ]);
    cachedText = text;
    cachedAt = metadata.mtimeMs;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const cachedAgeMs = cachedAt ? Math.max(0, Date.now() - cachedAt) : Number.POSITIVE_INFINITY;
  const withinFreshnessWindow =
    options.maxCacheAgeMs != null &&
    options.maxCacheAgeMs > 0 &&
    cachedAgeMs <= options.maxCacheAgeMs;
  if (
    cachedText !== null &&
    (options.refresh
      ? withinFreshnessWindow
      : options.maxCacheAgeMs == null || withinFreshnessWindow)
  ) {
    return { text: cachedText, source: "cache", staleAgeMs: cachedAgeMs };
  }

  try {
    // The raw cache owns cross-builder reuse. This wrapper owns stale-fallback reporting, so
    // disable the raw layer's silent stale return and let the wrapper record any fallback. An
    // explicit zero-age refresh (the CLI's --refresh) must also bypass a fresh raw-cache hit.
    const text = await fetchRawSourceText(sourceUrl, {
      ...options,
      refreshCache:
        options.refreshCache ?? (options.refresh === true && options.maxCacheAgeMs === 0),
      staleIfTransientError: false,
    });
    if (text === null) return { text: null, source: "missing" };
    await writeFile(options.cachePath, text);
    return { text, source: "fresh" };
  } catch (error) {
    const staleAgeMs = cachedAt ? Math.max(0, Date.now() - cachedAt) : Number.POSITIVE_INFINITY;
    const maxStaleAgeMs = options.maxStaleAgeMs ?? 0;
    if (
      options.staleIfTransientError &&
      cachedText !== null &&
      staleAgeMs <= maxStaleAgeMs &&
      isTransientSourceError(error)
    ) {
      return {
        text: cachedText,
        source: "stale-fallback",
        staleAgeMs,
        error: describeSourceError(error),
      };
    }
    throw error;
  }
}
