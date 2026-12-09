import { describeSourceError, isTransientSourceError } from "./cached-source.mts";

export interface CtbPageFetchPolicy {
  retries: number;
  timeoutMs: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

/** More patient, paced retry settings for the fragile legacy Citybus HTML host. */
export function ctbPageFetchPolicy(url: string, requestedRetries: number): CtbPageFetchPolicy {
  if (new URL(url).hostname !== "www.citybus.com.hk") {
    return {
      retries: requestedRetries,
      timeoutMs: 30_000,
      baseDelayMs: 2_000,
      maxDelayMs: 8_000,
    };
  }
  return {
    retries: Math.max(requestedRetries, 6),
    timeoutMs: 45_000,
    baseDelayMs: 3_000,
    maxDelayMs: 30_000,
  };
}

/** Avoid compressed response bodies on the legacy Citybus host after CI read-side resets. */
export function ctbPageRequestHeaders(url: string): Record<string, string> {
  return new URL(url).hostname === "www.citybus.com.hk" ? { "accept-encoding": "identity" } : {};
}

export interface CtbPatternHint {
  routetype?: string;
  company?: string;
}

export interface CtbPatternFallbackWarning {
  sourceUrl: string;
  action: "enumerated route-type combinations";
  reason: string;
}

/**
 * Return Citybus route-info page keys for a number. Use the operator's matching search results
 * when available; only use the documented route-type enumeration when discovery is empty or the
 * search endpoint has a transient network/server failure. Permanent refusals fail closed.
 */
export async function ctbPatternPages(
  code: string,
  patterns: readonly CtbPatternHint[] | undefined,
  fetchText: (
    url: string,
    key?: string,
    tries?: number,
    staleIfTransientError?: boolean,
  ) => Promise<string | null>,
  onFallback: (warning: CtbPatternFallbackWarning) => void = () => {},
): Promise<Array<{ routetype: string; company: string }>> {
  const seen = new Set<string>();
  const candidates: Array<{ routetype: string; company: string }> = [];
  const add = (routetype: string | undefined, company: string | undefined) => {
    if (!routetype) return;
    const key = `${routetype}|${company}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ routetype, company: company || "5" });
  };

  for (const pattern of patterns ?? []) add(pattern.routetype, pattern.company);

  const sourceUrl = `https://www.citybus.com.hk/routes/routesearch.aspx?intLangID=1&searchtype=1&routenumber=${encodeURIComponent(code)}`;
  let search: string | null;
  try {
    search = await fetchText(sourceUrl, `ctb-search-${code}`, 4, true);
  } catch (error) {
    if (!isTransientSourceError(error)) throw error;
    onFallback({
      sourceUrl,
      action: "enumerated route-type combinations",
      reason: describeSourceError(error),
    });
    search = null;
  }

  let searchMatches = 0;
  for (const match of (search ?? "").matchAll(
    /routenumber=([^&'"]+)[^'"]*?routetype=([A-Z])[^'"]*?company=(\d)/gi,
  )) {
    if (match[1]!.toUpperCase() !== code.toUpperCase()) continue;
    add(match[2]!.toUpperCase(), match[3]!);
    searchMatches += 1;
  }

  // The search page lists a row per real route-info page. Do not guess more route/company
  // combinations when it already found pages; use the table only when discovery came up empty.
  if (searchMatches === 0) {
    for (const fallback of ["D|5", "D|7", "M|5", "M|7", "P|5", "P|7", "S|5", "S|7", "T|7", "E|5"]) {
      if (candidates.length >= 10) break;
      const [routetype, company] = fallback.split("|");
      add(routetype, company);
    }
  }
  return candidates;
}
