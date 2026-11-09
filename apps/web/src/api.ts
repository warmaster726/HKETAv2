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
import { CTB_BATCH_CONCURRENCY, CTB_MAX_ROUTES, UPSTREAM_TIMEOUT_MS } from "@hkbus/core";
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
    super(`Upstream ${status} for ${new URL(url, "https://hketa.invalid").pathname}`);
    this.name = "UpstreamError";
  }
}

/** A failed deadline must reject the query, not masquerade as an empty ETA answer. */
export class RequestTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Data request timed out after ${timeoutMs} ms`);
    this.name = "RequestTimeoutError";
  }
}

export const REQUEST_TIMEOUT_MS = 15_000;

/** Citybus batches are sequential waves of up to six, each with an 8-second upstream limit. */
export function requestTimeoutMs(url: string): number {
  const parsed = new URL(url, "https://hketa.invalid");
  if (parsed.pathname.endsWith("/api/stop-eta")) {
    const routes = new Set((parsed.searchParams.get("routes") ?? "").split(",").filter(Boolean));
    return Math.max(REQUEST_TIMEOUT_MS, Math.ceil(Math.min(routes.size, CTB_MAX_ROUTES) / CTB_BATCH_CONCURRENCY) * UPSTREAM_TIMEOUT_MS + 5_000);
  }
  return REQUEST_TIMEOUT_MS;
}

/**
 * One JSON fetch, two ways to reach the wire.
 *
 * `always` forces the relay (Citybus, whose successful responses carry no CORS header);
 * otherwise the request goes direct unless VITE_RELAY_URL is set, in which case everything
 * is proxied through the configured Worker. Same code path either way, so a relay-only
 * failure is a relay question rather than a second implementation's bug.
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
  signal?.throwIfAborted();
  const controller = new AbortController();
  const onCancel = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", onCancel, {once: true});
  const timeoutMs = requestTimeoutMs(url);
  const timer = setTimeout(() => controller.abort(new RequestTimeoutError(timeoutMs)), timeoutMs);
  let onAbort: () => void;
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener("abort", onAbort, {once: true});
  });
  try {
    // Cover both connection and JSON-body stalls. Racing also settles a broken transport
    // that ignores abort; the native request is still cancelled to release its resources.
    return await Promise.race([
      (async () => {
        const res = await fetch(target, {signal: controller.signal, headers: {accept: "application/json"}});
        if (!res.ok) throw new UpstreamError(res.status, url);
        return (await res.json()) as T;
      })(),
      interrupted,
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCancel);
    controller.signal.removeEventListener("abort", onAbort!);
  }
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
  let res: Response;
  try {
    res = await fetch(path, { signal, headers: { accept: "application/json" } });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new DataLoadError(
      "Could not reach the stop directory.",
      `The request for ${path} failed: ${reason}. This usually means the browser is offline, or the page is being viewed from a sandboxed frame that blocks network access.`,
      path,
      "error.offline", {}, "error.offlineDetail", {url:path, reason},
    );
  }

  if (!res.ok) {
    throw new DataLoadError(
      `The stop directory returned HTTP ${res.status}.`,
      `${path} answered ${res.status} ${res.statusText}. If this is a 404, data/stops.index.json is missing from the deployment (run \`npm run build\` before \`wrangler deploy\`).`,
      path,
      "error.http",
      { status: res.status }, "error.httpDetail", {url:path, status:res.status},
    );
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    throw new DataLoadError(
      "The server sent an HTML page instead of the stop directory.",
      `${path} answered with text/html, which means the request fell through to the app's single-page fallback and the JSON file is not deployed.`,
      path,
      "error.html", {}, "error.htmlDetail", {url:path},
    );
  }

  try {
    return (await res.json()) as T;
  } catch (err) {
    throw new DataLoadError(
      "The stop directory is not valid JSON.",
      `Parsing ${path} failed: ${err instanceof Error ? err.message : String(err)}`,
      path,
      "error.json", {}, "error.jsonDetail", {url:path, reason:err instanceof Error ? err.message : String(err)},
    );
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
      message: t ? t("error.upstream", { status: err.status }) : `The data source returned HTTP ${err.status}.`,
      detail: err.url,
    };
  }
  if (err instanceof Error) return { message: t ? t("error.data") : err.message, detail: err.stack ?? err.name };
  return {
    message: t ? t("error.data") : String(err),
    detail: t ? t("error.noDetail") : "No further detail available.",
  };
}
