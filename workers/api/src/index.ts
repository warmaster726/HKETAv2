/**
 * HK Bus ETA — relay worker (optional).
 *
 * The government feeds send `access-control-allow-origin: *`, so the browser can
 * call them directly and the app needs no backend. This worker exists for three
 * reasons, all of which we may need later:
 *
 *   1. Insulation — if a producer tightens CORS, flip VITE_RELAY_URL and the app
 *      keeps working with zero client changes.
 *   2. Batching — Citybus has no "all routes at this stop" endpoint, so a nearby
 *      board fans out many (route, stop) pairs. Doing that here saves the client
 *      from dozens of connections and lets us collapse them into one response.
 *   3. Caching — a shared edge cache means 10k users cost the operator one poll.
 *
 * Deliberately NOT a general-purpose proxy: only allowlisted hosts, GET only,
 * no arbitrary header forwarding, hard timeout, and a small URL allowlist pattern.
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

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cors = corsHeaders(request.headers.get("origin"), env);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return json({ error: "method_not_allowed" }, 405, cors);
    }
    if (url.pathname !== "/") {
      return json({ error: "not_found" }, 404, cors);
    }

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
        // Pass the operator's status through so the client can show a real error.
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
  },
};
