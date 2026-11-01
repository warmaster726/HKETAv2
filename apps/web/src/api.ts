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

export class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`Upstream ${status} for ${new URL(url).pathname}`);
    this.name = "UpstreamError";
  }
}

async function request<T>(url: string, signal?: AbortSignal): Promise<T> {
  const target = RELAY_URL ? `${RELAY_URL}/?url=${encodeURIComponent(url)}` : url;
  const res = await fetch(target, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new UpstreamError(res.status, url);
  return (await res.json()) as T;
}

/**
 * Fetch through the relay. Required for Citybus; usable for anything.
 * In production set VITE_RELAY_URL to the deployed Worker.
 */
export async function getRelayedJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const base = RELAY_URL ?? SAME_ORIGIN_RELAY_URL;
  const target = `${base}?url=${encodeURIComponent(url)}`;
  const res = await fetch(target, { signal, headers: { accept: "application/json" } });
  if (!res.ok) throw new UpstreamError(res.status, url);
  return (await res.json()) as T;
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

export { request as getJson };
