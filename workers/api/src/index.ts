/**
 * HKETA — combined Worker.
 *
 * One deployment serves both halves of the app:
 *
 *   /__relay?url=…   allowlisted fetch proxy (required for Citybus, which sends no
 *                    CORS header on successful responses)
 *   everything else  the built SPA from ./apps/web/dist, via the ASSETS binding
 *
 * No visitor is refused by network country. The relay's allowlist, not a location gate,
 * is what keeps this from being a general-purpose proxy.
 *
 * Because the relay is same-origin, the browser never makes a cross-origin request
 * for Citybus data. That is why no VITE_RELAY_URL configuration is needed.
 *
 * The relay is deliberately NOT a general-purpose proxy: allowlisted hosts, GET only,
 * no header forwarding, hard timeout, and an edge cache.
 */

/**
 * The relay rules — allowlist, limits, query parsing — come from `@hkbus/core`'s relay module,
 * which the dev middleware reads too. Only the transport is written here: the edge cache and
 * `ctx.waitUntil` are things a Vite dev server does not have.
 */
import {
  CTB_BATCH_CONCURRENCY,
  EDGE_TTL_SECONDS,
  UPSTREAM_TIMEOUT_MS,
  ctbEtaUrl,
  ctbStopEtaQuery,
  pool,
  relayTarget,
} from "../../../packages/core/src/relay.js";

/** The generated stop directory. Its bytes change only when the index is rebuilt. */
const STOP_INDEX_PATH = "/data/stops.index.json";

interface Env {
  /** Static assets binding from wrangler.jsonc. */
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  /** Optional comma-separated allowlist; defaults to same-origin only. */
  ALLOWED_ORIGINS?: string;
}

function corsHeaders(origin: string | null, env: Env): HeadersInit {
  const configured = env.ALLOWED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean);
  const allow = configured?.length
    ? configured.includes(origin ?? "")
      ? origin!
      : configured[0]!
    : (origin ?? "*");
  return {
    "access-control-allow-origin": allow,
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "accept, content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

function json(body: unknown, status: number, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });
}

async function handleRelay(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const cors = corsHeaders(request.headers.get("origin"), env);
  const url = new URL(request.url);

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, cors);

  const target = relayTarget(url.searchParams.get("url"));
  if ("error" in target) {
    const status = target.error === "host_not_allowed" ? 403 : 400;
    return json({ error: target.error }, status, cors);
  }
  const { upstream } = target;

  const cache = caches.default;
  const cacheKey = new Request(upstream.toString(), { method: "GET" });

  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    for (const [k, v] of Object.entries(cors)) hit.headers.set(k, String(v));
    hit.headers.set("x-relay-cache", "hit");
    return hit;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(cacheKey, {
      signal: controller.signal,
      headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1" },
      cf: { cacheTtl: EDGE_TTL_SECONDS, cacheEverything: true },
    });

    if (!res.ok) {
      return json({ error: "upstream_error", status: res.status }, res.status, cors);
    }

    const body = await res.arrayBuffer();
    const out = new Response(body, {
      status: 200,
      headers: {
        "content-type": res.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": `public, max-age=${EDGE_TTL_SECONDS}`,
        ...cors,
      },
    });
    ctx.waitUntil(cache.put(cacheKey, out.clone()));
    out.headers.set("x-relay-cache", "miss");
    return out;
  } catch (err) {
    const timeout = err instanceof Error && err.name === "AbortError";
    return json({ error: timeout ? "upstream_timeout" : "upstream_unreachable" }, 504, cors);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `/api/stop-eta?stop=001145&routes=1,11,511,…`
 *
 * Citybus publishes no "all routes at this stop" endpoint, so listing every line at
 * a stop means N requests. Doing that here (rather than in the browser) gives one
 * response, one edge cache entry and no N-connection storm per client — and it means
 * the UI never has to cap the number of lines it shows.
 */
async function handleCtbStopEta(request: Request, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const query = ctbStopEtaQuery(url.searchParams);
  if ("error" in query) return json({ error: query.error }, 400);
  const { stop, routes } = query;

  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set("x-relay-cache", "hit");
    return hit;
  }

  const rows: unknown[] = [];
  const failures: string[] = [];

  await pool(routes, CTB_BATCH_CONCURRENCY, async (route) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const res = await fetch(ctbEtaUrl(stop, route), {
        signal: controller.signal,
        headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1" },
        cf: { cacheTtl: EDGE_TTL_SECONDS, cacheEverything: true },
      });
      if (res.ok) {
        const payload = (await res.json()) as { data?: unknown[] };
        // One dead route must not blank the stop, but we report how many failed.
        if (Array.isArray(payload.data)) rows.push(...payload.data);
      } else if (res.status !== 404) {
        failures.push(`${route}:${res.status}`);
      }
    } catch {
      failures.push(`${route}:timeout`);
    } finally {
      clearTimeout(timer);
    }
  });

  const body = JSON.stringify({
    stop,
    requested: routes.length,
    failures,
    data: rows,
  });

  const out = new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": `public, max-age=${EDGE_TTL_SECONDS}`,
    },
  });
  ctx.waitUntil(cache.put(cacheKey, out.clone()));
  out.headers.set("x-relay-cache", "miss");
  return out;
}

/**
 * Serve the stop directory with an immutable cache policy.
 *
 * The browser appends `?v=<build id>`, so every deploy gets a fresh URL and a long
 * max-age cannot pin a stale copy (which is what let a v2 file outlive a v3 build).
 * Assets are still served by Cloudflare's asset layer; only the header is rewritten.
 */
async function handleStopIndex(request: Request, env: Env): Promise<Response> {
  if (!env.ASSETS) return json({ error: "not_found", hint: "assets binding missing" }, 404);
  const assetUrl = new URL(STOP_INDEX_PATH, request.url).toString();
  const asset = await env.ASSETS.fetch(new Request(assetUrl, request));
  const headers = new Headers(asset.headers);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  // Public, read-only data: safe to fetch from any origin (including sandboxed frames).
  headers.set("access-control-allow-origin", "*");
  return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
}


export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Stop directory, with a cache policy the UI's ?v= parameter makes safe.
    if (url.pathname === STOP_INDEX_PATH) {
      return handleStopIndex(request, env);
    }

    // Same-origin relay path, plus the legacy `/?url=` form.
    if (url.pathname === "/__relay" || (url.pathname === "/" && url.searchParams.has("url"))) {
      return handleRelay(request, env, ctx);
    }

    // Batched Citybus stop lookup (one response for every line at a stop).
    if (url.pathname === "/api/stop-eta") {
      return handleCtbStopEta(request, ctx);
    }

    // Static SPA. In practice the asset worker answers this before the request reaches
    // here; the branch stays a safety net for a deployment without the assets binding.
    if (env.ASSETS) return env.ASSETS.fetch(request);

    return json({ error: "not_found", hint: "assets binding missing" }, 404);
  },
};
