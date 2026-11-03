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

const CTB_ETA_BASE = "https://rt.data.gov.hk/v2/transport/citybus";

/** Citybus ETA is one request per (stop, route); never cap how many we serve. */
export const CTB_BATCH_CONCURRENCY = 6;

/** A single stop is not served by more routes than this, and a URL is not a data dump. */
export const CTB_MAX_ROUTES = 60;

export type RelayTargetError = "missing_url" | "invalid_url" | "host_not_allowed";

export type RelayTarget = { upstream: URL } | { error: RelayTargetError };

/**
 * Decide whether a `?url=` parameter may be fetched. The one place this is decided.
 *
 * https only, allowlisted host, and the query string is kept — it is part of the request
 * the caller asked for, not decoration.
 */
export function relayTarget(raw: string | null | undefined): RelayTarget {
  if (!raw) return { error: "missing_url" };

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

export type CtbQueryError = "bad_stop" | "no_routes";

export type CtbStopEtaQuery = { stop: string; routes: string[] } | { error: CtbQueryError };

/**
 * Read `/api/stop-eta?stop=001145&routes=1,11,511`.
 *
 * The route list is trimmed, emptied of blanks and capped; a stop id that is not the six
 * digits the Citybus feed uses is refused rather than passed upstream to fail there.
 */
export function ctbStopEtaQuery(params: URLSearchParams): CtbStopEtaQuery {
  const stop = params.get("stop");
  const routes = (params.get("routes") ?? "")
    .split(",")
    .map((route) => route.trim())
    .filter(Boolean)
    .slice(0, CTB_MAX_ROUTES);

  if (!stop || !/^\d{6}$/.test(stop)) return { error: "bad_stop" };
  if (routes.length === 0) return { error: "no_routes" };

  return { stop, routes };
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
