/**
 * Network layer.
 *
 * Direct browser -> data.gov.hk calls work (the feeds send
 * `access-control-allow-origin: *`), so the default path needs no backend at all.
 * If a producer ever tightens CORS, set VITE_RELAY_URL to the Cloudflare Worker
 * in `workers/api` and every request is routed through a same-origin allowlisted
 * proxy instead — no other code changes.
 */
import { Dexie, type Table } from "dexie";
import type { Pin } from "@hkbus/core";
import type { MessageKey, Translate } from "./i18n";

const RELAY_URL = (import.meta.env.VITE_RELAY_URL as string | undefined)?.replace(/\/+$/, "");

/**
 * Relay path for Citybus (and anything else that needs proxying).
 *
 * Citybus MUST be relayed: rt.data.gov.hk sends no access-control-allow-origin
 * header on successful responses, so the browser refuses to read them. (Its *error*
 * responses do send `*`, which is why naive curl-based checks — and most blog posts —
 * wrongly report the API as CORS-enabled.) KMB, GMB and NLB are callable directly.
 *
 * In production this path is served by the same Worker that serves this page (see
 * wrangler.jsonc), so the request is **same-origin** and no configuration is needed.
 * In development the Vite middleware in vite.config.ts implements the identical
 * allowlist logic. VITE_RELAY_URL remains supported for pointing at a separately
 * deployed worker instead.
 */
const SAME_ORIGIN_RELAY_URL = "/__relay";

/**
 * A failure we can explain to a human. The stop directory is the one thing the app
 * cannot work without, so when it fails the message must say *why* — "offline",
 * "the file is missing", "the host does not allow this origin" — instead of leaving
 * the user staring at "cannot be loaded".
 */
export class DataLoadError extends Error {
  constructor(
    message: string,
    readonly detail: string,
    readonly url?: string,
    /** Message-table key so the card can be read in the reader's language. */
    readonly key: MessageKey = "error.data",
    readonly vars: Record<string, string | number> = {},
    readonly detailKey?: MessageKey,
    readonly detailVars: Record<string, string | number> = {},
  ) {
    super(message);
    this.name = "DataLoadError";
  }
}

export class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`Upstream ${status} for ${new URL(url).pathname}`);
    this.name = "UpstreamError";
  }
}

/* ------------------------------------------------------------- resilience ---- */

/**
 * A feed request that never answers must not spin forever. The relay gives up on its
 * upstream after 8 s; 12 s covers that plus the edge round-trip, and a direct feed call
 * that takes longer than this is not coming back in any useful timeframe.
 */
const FEED_TIMEOUT_MS = 12_000;

/** The stop directory is megabytes on a slow mobile link; allow much longer than a feed. */
const STATIC_TIMEOUT_MS = 30_000;

/**
 * An abort controller that fires on a deadline OR on the caller's own signal, without
 * needing AbortSignal.any (older Safari). `timedOut()` tells the two apart afterwards:
 * a caller cancelling is not an error, a deadline expiring is.
 */
function deadline(ms: number, outer?: AbortSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  const onOuterAbort = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener("abort", onOuterAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onOuterAbort);
    },
  };
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

/**
 * In-flight request coalescing.
 *
 * Several views legitimately ask for the same feed URL in the same tick (the stop board
 * and a route probe both want one stop's Citybus ETAs). Without coalescing each opens its
 * own connection and its own upstream fan-out; with it they share one request. The shared
 * fetch is deliberately NOT bound to any caller's signal — one view unmounting must not
 * cancel the answer another view is still waiting for. Each caller races its own signal
 * against the shared promise instead.
 */
const inflight = new Map<string, Promise<unknown>>();

function coalesced<T>(key: string, task: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = task().finally(() => inflight.delete(key));
  inflight.set(key, promise);
  // If every caller abandons the request, its rejection must not become an unhandled
  // rejection (which would trip error reporting for a perfectly normal cancellation).
  promise.catch(() => undefined);
  return promise;
}

function raceCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Whether a failed query is worth retrying automatically.
 *
 * Timeouts, rate limits, network faults and 5xx are transient; a 404, a 451 region
 * refusal, a schema mismatch or a caller cancellation will not fix themselves, and
 * retrying them only delays the error the rider should see. Directory failures have
 * their own retry card, so they are not retried silently here.
 */
export function isRetryableError(err: unknown): boolean {
  if (err instanceof UpstreamError) {
    return err.status === 408 || err.status === 429 || err.status >= 500;
  }
  if (err instanceof DataLoadError) return false;
  if (err instanceof DOMException && err.name === "AbortError") return false;
  // fetch() reports network faults as TypeError.
  if (err instanceof TypeError) return true;
  return false;
}

/**
 * One JSON fetch, two ways to reach the wire.
 *
 * `always` forces the relay (Citybus, whose successful responses carry no CORS header);
 * otherwise the request goes direct unless VITE_RELAY_URL is set, in which case everything
 * is proxied through the configured Worker. Same code path either way, so a relay-only
 * failure is a relay question rather than a second implementation's bug.
 *
 * Every request carries a deadline and shares one in-flight fetch per target URL.
 */
async function fetchJson<T>(
  url: string,
  { signal, relay = "auto" }: { signal?: AbortSignal; relay?: "auto" | "always" } = {},
): Promise<T> {
  const target =
    relay === "always"
      ? `${RELAY_URL ?? SAME_ORIGIN_RELAY_URL}?url=${encodeURIComponent(url)}`
      : RELAY_URL
        ? `${RELAY_URL}/?url=${encodeURIComponent(url)}`
        : url;
  const shared = coalesced(target, async () => {
    const timer = deadline(FEED_TIMEOUT_MS);
    try {
      const res = await fetch(target, {
        signal: timer.signal,
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new UpstreamError(res.status, url);
      return (await res.json()) as T;
    } catch (err) {
      // A deadline expiry is reported as a 408 so retry logic and error cards can treat
      // it as the transient upstream failure it is.
      if (timer.timedOut()) throw new UpstreamError(408, url);
      throw err;
    } finally {
      timer.dispose();
    }
  });
  return raceCallerSignal(shared, signal);
}

/** Fetch through the same-origin relay. Required for Citybus; usable for anything. */
export function getRelayedJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  return fetchJson<T>(url, { signal, relay: "always" });
}

/**
 * Base for same-origin API paths such as `/api/stop-eta`.
 * Empty string = same origin (the Worker serves it); otherwise the worker URL.
 */
export function relayBase(): string {
  return RELAY_URL ?? "";
}

/* ------------------------------------------------------------------- cache ---- */

interface KvRow {
  key: string;
  value: unknown;
  savedAt: number;
}

class HkBusDb extends Dexie {
  kv!: Table<KvRow, string>;
  /** Saved (service x stop x direction) pins. */
  pins!: Table<Pin, string>;
  constructor() {
    super("hkbus-eta");
    this.version(1).stores({ kv: "key" });
    this.version(2).stores({ kv: "key", pins: "id, createdAt" });
  }
}

export const db = new HkBusDb();

/**
 * Stale-while-revalidate cache backed by IndexedDB.
 *
 * Static directories (the KMB stop list is 1.2 MB) are the expensive part of
 * first load, and they change at most daily — so serve the cached copy
 * immediately and refresh in the background when it is older than `ttlMs`.
 */
export async function cachedJson<T>(
  key: string,
  ttlMs: number,
  loader: (signal?: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let row: KvRow | undefined;
  try {
    row = await db.kv.get(key);
  } catch {
    // Private mode / storage disabled: just fetch.
    return loader(signal);
  }

  if (row) {
    const age = Date.now() - row.savedAt;
    if (age < ttlMs) return row.value as T;
    // Stale: return it now, refresh quietly for next time.
    void loader()
      .then((value) => db.kv.put({ key, value, savedAt: Date.now() }))
      .catch(() => undefined);
    return row.value as T;
  }

  const value = await loader(signal);
  await db.kv.put({ key, value, savedAt: Date.now() }).catch(() => undefined);
  return value;
}

/* -------------------------------------------------------------- endpoints ---- */

/** Fetch a feed directly (or normally, when VITE_RELAY_URL is set). */
export function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  return fetchJson<T>(url, { signal });
}

/**
 * Fetch a static JSON file with an error message worth reading.
 *
 * The classic failure here is a SPA fallback: the server answers `200 text/html`
 * with the app shell, `res.json()` throws "Unexpected token '<'", and the UI can only
 * say "cannot be loaded". This distinguishes the cases instead.
 */
export async function getStaticJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  // The deadline covers the whole read — headers AND body. A stalled body stream on a
  // multi-megabyte directory is exactly the failure a headers-only timeout would miss.
  const timer = deadline(STATIC_TIMEOUT_MS, signal);
  let stage: "connect" | "body" = "connect";
  try {
    const res = await fetch(path, {
      signal: timer.signal,
      headers: { accept: "application/json" },
    });

    if (!res.ok) {
      throw new DataLoadError(
        "Stop information is temporarily unavailable.",
        "Please try again in a moment. If the problem continues, check back later.",
        path,
        "error.http",
        {},
        "error.httpDetail",
        {},
      );
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      throw new DataLoadError(
        "Stop information could not be loaded.",
        "Please try again in a moment. If the problem continues, check back later.",
        path,
        "error.html",
        {},
        "error.htmlDetail",
        {},
      );
    }

    stage = "body";
    return (await res.json()) as T;
  } catch (err) {
    // Cards we chose ourselves pass through untouched.
    if (err instanceof DataLoadError) throw err;
    // A caller cancelling (view unmounted, query superseded) is not a load failure.
    if (signal?.aborted) throw err;
    if (timer.timedOut()) {
      throw new DataLoadError(
        "Stop information is temporarily unavailable.",
        "Please try again in a moment. If the problem continues, check back later.",
        path,
        "error.http",
        {},
        "error.httpDetail",
        {},
      );
    }
    if (stage === "body") {
      throw new DataLoadError(
        "Stop information could not be read.",
        "Please try again in a moment. If the problem continues, check back later.",
        path,
        "error.json",
        {},
        "error.jsonDetail",
        {},
      );
    }
    throw new DataLoadError(
      "Stop information could not be loaded.",
      "Check your internet connection and try again.",
      path,
      "error.offline",
      {},
      "error.offlineDetail",
      {},
    );
  } finally {
    timer.dispose();
  }
}

/** Human-readable reason for anything thrown while loading the directory. */
export function describeLoadError(
  err: unknown,
  t?: Translate,
): { message: string; detail: string } {
  if (err instanceof DataLoadError) {
    return {
      message: t ? t(err.key, err.vars) : err.message,
      detail: t && err.detailKey ? t(err.detailKey, err.detailVars) : err.detail,
    };
  }
  if (err instanceof UpstreamError) {
    return {
      message: t ? t("error.upstream") : "Arrival information is temporarily unavailable.",
      detail: t ? t("error.noDetail") : "Please try again shortly.",
    };
  }
  if (err instanceof Error) {
    return {
      message: t ? t("error.data") : "Stop information could not be loaded.",
      detail: t ? t("error.noDetail") : "Please try again shortly.",
    };
  }
  return {
    message: t ? t("error.data") : "Stop information could not be loaded.",
    detail: t ? t("error.noDetail") : "Please try again shortly.",
  };
}
