/**
 * HK Bus ETA — combined Worker.
 *
 * One deployment serves both halves of the app:
 *
 *   /__relay?url=…   allowlisted fetch proxy (required for Citybus, which sends no
 *                    CORS header on successful responses — see docs/01)
 *   everything else  the built SPA from ./apps/web/dist, via the ASSETS binding
 *
 * Because the relay is same-origin, the browser never makes a cross-origin request
 * for Citybus data. That is why no VITE_RELAY_URL configuration is needed.
 *
 * The relay is deliberately NOT a general-purpose proxy: allowlisted hosts, GET only,
 * no header forwarding, hard timeout, and an edge cache.
 */

const ALLOWED_HOSTS = new Set([
  "data.etabus.gov.hk",
  "rt.data.gov.hk",
  "data.etagmb.gov.hk",
]);

/** Upstream ETA data refreshes about once a minute; cache a little under that. */
const EDGE_TTL_SECONDS = 20;
const UPSTREAM_TIMEOUT_MS = 8_000;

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

  const target = url.searchParams.get("url");
  if (!target) return json({ error: "missing_url" }, 400, cors);

  let upstream: URL;
  try {
    upstream = new URL(target);
  } catch {
    return json({ error: "invalid_url" }, 400, cors);
  }
  if (upstream.protocol !== "https:" || !ALLOWED_HOSTS.has(upstream.hostname)) {
    return json({ error: "host_not_allowed", host: upstream.hostname }, 403, cors);
  }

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

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Same-origin relay path, plus the legacy `/?url=` form.
    if (url.pathname === "/__relay" || (url.pathname === "/" && url.searchParams.has("url"))) {
      return handleRelay(request, env, ctx);
    }

    // Static SPA. `run_worker_first` sends only /__relay here, so in practice this
    // branch is a safety net (e.g. when deployed without the assets binding).
    if (env.ASSETS) return env.ASSETS.fetch(request);

    return json({ error: "not_found", hint: "assets binding missing" }, 404);
  },
};
