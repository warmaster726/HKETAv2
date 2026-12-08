import { readFile, stat, writeFile } from "node:fs/promises";
import type { FetchRawSourceOptions } from "./raw-source.mts";
import { fetchRawSourceText } from "./raw-source.mts";

export interface CachedSourceOptions extends FetchRawSourceOptions {
  cachePath: string;
  /** Bypass a hit and try the upstream; useful for scheduled refreshes. */
  refresh?: boolean;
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

export function isTransientSourceError(error: unknown): boolean {
  const pending: unknown[] = [error];
  const seen = new Set<unknown>();
  while (pending.length) {
    const current = pending.pop();
    if (!(current instanceof Error) || seen.has(current)) continue;
    seen.add(current);
    const coded = current as Error & { code?: unknown; cause?: unknown };
    if (
      typeof coded.code === "string" &&
      [
        "ECONNRESET",
        "ETIMEDOUT",
        "EAI_AGAIN",
        "ENETUNREACH",
        "UND_ERR_SOCKET",
        "UND_ERR_CONNECT_TIMEOUT",
        "UND_ERR_HEADERS_TIMEOUT",
        "UND_ERR_BODY_TIMEOUT",
      ].includes(coded.code)
    )
      return true;
    if (/\bHTTP (?:429|5\d\d)\b/.test(current.message)) return true;
    if (coded.cause != null) pending.push(coded.cause);
  }
  return false;
}

export function describeSourceError(error: unknown, seen = new Set<unknown>()): string {
  if (!(error instanceof Error)) return String(error);
  if (seen.has(error)) return error.message;
  seen.add(error);
  const coded = error as Error & { code?: unknown; cause?: unknown };
  const code = typeof coded.code === "string" ? ` [${coded.code}]` : "";
  return coded.cause == null
    ? `${error.message}${code}`
    : `${error.message}${code} — cause: ${describeSourceError(coded.cause, seen)}`;
}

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

  if (!options.refresh && cachedText !== null) return { text: cachedText, source: "cache" };

  try {
    const text = await fetchRawSourceText(sourceUrl, options);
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
