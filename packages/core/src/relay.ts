/**
 * The relay contract, written down once.
 *
 * Three programs have to agree on it: the Cloudflare Worker that serves production, the Vite
 * dev middleware that stands in for it locally, and anything else that wants to talk to the
 * app. Before this file each of them carried its own copy of the allowlist, its own copy of
 * the `/api/stop-eta` query rules and its own idea of the timeout — the same rules written
 * three times, which is the shape of bug where dev works and production does not (or the
 * reverse) for a week.
 *
 * So: hosts, limits, parsing and the concurrency pool live here, as pure functions with no
 * transport in them. Each side keeps only the part that really is different — the Worker has
 * an edge cache and `ctx.waitUntil`, the dev server has neither — and calls these to decide
 * *what* to do.
 */

/**
 * The only hosts the relay will fetch.
 *
 * These are the data.gov.hk feeds the adapters read, and nothing else: the relay is a way
 * around a missing CORS header, not a general-purpose proxy.
 */
export const UPSTREAM_HOSTS = [
  "data.etabus.gov.hk",
  "rt.data.gov.hk",
  "data.etagmb.gov.hk",
] as const;

/** Upstream ETA data refreshes about once a minute; cache a little under that. */
export const EDGE_TTL_SECONDS = 20;

/** Nothing on these feeds is worth waiting longer than this for; the UI refetches anyway. */
export const UPSTREAM_TIMEOUT_MS = 8_000;

/**
 * The longest `?url=` parameter the relay accepts. Every legitimate feed URL is far
 * shorter; a multi-kilobyte parameter is a probing or amplification attempt, and parsing
 * it costs memory on every isolate that sees it.
 */
export const RELAY_MAX_URL_LENGTH = 2048;

/**
 * The largest upstream payload the relay will buffer and cache. The biggest legitimate
 * feed response (a full KMB stop list) is ~1.2 MB; anything several times that is a
 * malfunction or an abuse attempt, and an unbounded `arrayBuffer()` is how one hostile
 * or broken upstream response exhausts an isolate's memory.
 */
export const RELAY_MAX_BODY_BYTES = 4 * 1024 * 1024;

const CTB_ETA_BASE = "https://rt.data.gov.hk/v2/transport/citybus";

/** Citybus ETA is one request per (stop, route); never cap how many we serve. */
export const CTB_BATCH_CONCURRENCY = 6;

/** A single stop is not served by more routes than this, and a URL is not a data dump. */
export const CTB_MAX_ROUTES = 60;

/**
 * The overall budget for one `/api/stop-eta` fan-out. Per-request timeouts alone allow
 * `CTB_MAX_ROUTES / CTB_BATCH_CONCURRENCY × UPSTREAM_TIMEOUT_MS` ≈ 80 s of wall time when
 * the upstream is slow — longer than any client waits and longer than a Worker request
 * should live. Routes still unstarted when the budget runs out are reported as skipped,
 * never silently dropped: a partial answer must say what it covers.
 */
export const CTB_BATCH_DEADLINE_MS = 20_000;

export type RelayTargetError = "missing_url" | "invalid_url" | "url_too_long" | "host_not_allowed";

export type RelayTarget = { upstream: URL } | { error: RelayTargetError };

/**
 * Decide whether a `?url=` parameter may be fetched. The one place this is decided.
 *
 * https only, allowlisted host, bounded length, and the query string is kept — it is part
 * of the request the caller asked for, not decoration.
 */
export function relayTarget(raw: string | null | undefined): RelayTarget {
  if (!raw) return { error: "missing_url" };
  if (raw.length > RELAY_MAX_URL_LENGTH) return { error: "url_too_long" };

  let upstream: URL;
  try {
    upstream = new URL(raw);
  } catch {
    return { error: "invalid_url" };
  }

  const host = upstream.hostname as (typeof UPSTREAM_HOSTS)[number];
  if (upstream.protocol !== "https:" || !UPSTREAM_HOSTS.includes(host)) {
    return { error: "host_not_allowed" };
  }

  return { upstream };
}

/**
 * Whether an upstream response may be relayed and cached as data.
 *
 * Every allowlisted feed answers JSON. A `text/html` body is the classic captive-portal /
 * SPA-fallback / error-page shape: caching it would pin a non-answer for the whole TTL and
 * the browser could only report "could not be read". `text/plain` is accepted because some
 * government endpoints mislabel JSON; anything else is refused rather than cached.
 */
export function isRelayableContentType(contentType: string | null | undefined): boolean {
  const value = (contentType ?? "").toLowerCase();
  if (value === "") return true; // No label at all: the body still has to parse as JSON client-side.
  return value.includes("json") || value.startsWith("text/plain");
}

export type CtbQueryError = "bad_stop" | "no_routes";

export type CtbStopEtaQuery = { stop: string; routes: string[] } | { error: CtbQueryError };

/**
 * Read `/api/stop-eta?stop=001145&routes=1,11,511`.
 *
 * The route list is trimmed, emptied of blanks, deduplicated and capped; a stop id that is
 * not the six digits the Citybus feed uses is refused rather than passed upstream to fail
 * there. Duplicates are removed because the upstream answers per (stop, route): asking twice
 * doubles the fan-out and would duplicate every ETA row in the merged answer.
 */
export function ctbStopEtaQuery(params: URLSearchParams): CtbStopEtaQuery {
  const stop = params.get("stop");
  const routes = [
    ...new Set(
      (params.get("routes") ?? "")
        .split(",")
        .map((route) => route.trim())
        .filter(Boolean),
    ),
  ].slice(0, CTB_MAX_ROUTES);

  if (!stop || !/^\d{6}$/.test(stop)) return { error: "bad_stop" };
  if (routes.length === 0) return { error: "no_routes" };

  return { stop, routes };
}

/**
 * The canonical cache URL for a parsed stop-eta query.
 *
 * The raw request URL is not a cache key: `routes=1,11` and `routes=11,1` ask for the same
 * data, and an attacker appending `&junk=…` could otherwise mint unlimited distinct cache
 * entries for one answer. Sorting the (already deduplicated) routes makes every permutation
 * of one question share one entry, and no parameter outside the parsed contract survives.
 */
export function ctbStopEtaCacheUrl(
  origin: string,
  query: { stop: string; routes: string[] },
): string {
  const routes = [...query.routes].sort();
  return `${origin}/api/stop-eta?stop=${query.stop}&routes=${encodeURIComponent(routes.join(","))}`;
}

/** The upstream ETA URL for one (stop, route) pair. */
export function ctbEtaUrl(stop: string, route: string): string {
  return `${CTB_ETA_BASE}/eta/CTB/${stop}/${encodeURIComponent(route)}`;
}

/**
 * Run `task` over `items` with at most `limit` in flight, keeping the given order of start.
 *
 * Used for the Citybus fan-out: one request per (stop, route) is the only shape the feed
 * offers, and firing sixty of them at once gets the caller rate-limited.
 */
export async function pool<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const run = async (): Promise<void> => {
    for (;;) {
      const item = items[next++];
      if (item === undefined) return;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}
