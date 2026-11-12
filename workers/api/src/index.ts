/**
 * HKETA — combined Worker.
 *
 * One deployment serves both halves of the app:
 *
 *   /__relay?url=…   allowlisted fetch proxy (required for Citybus, which sends no
 *                    CORS header on successful responses)
 *   everything else  the built SPA from ./apps/web/dist, via the ASSETS binding
 *
 * Every request is checked at the edge and served only when Cloudflare identifies a
 * Hong Kong network location. Unknown locations are refused as well.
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
import { countryName, regionDecision } from "../../../packages/core/src/region.js";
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

const GATE_JSON_PREFIXES = ["/api/", "/data/", "/__relay"];

/** Trust Cloudflare's IP-derived country at the edge. The header override is local-test only. */
function visitorCountry(request: Request, url: URL): string | undefined {
  const cf = (request as Request & { cf?: { country?: string | null } }).cf;
  const host = url.hostname.toLowerCase();
  const loopback =
    host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1" ||
    host.endsWith(".local");
  if (loopback) return request.headers.get("cf-ipcountry") ?? cf?.country ?? undefined;
  return cf?.country ?? undefined;
}

function wantsJson(url: URL): boolean {
  return GATE_JSON_PREFIXES.some(prefix => url.pathname.startsWith(prefix));
}

function blockedPage(country: string): string {
  const where = countryName(country, "en");
  const whereTc = countryName(country, "tc");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>HKETA is available in Hong Kong · HKETA 僅限香港使用</title>
<style>
  :root { color-scheme: light dark; --bg:#f3f4f6; --card:#fff; --ink:#111827; --muted:#6b7280;
          --line:#e5e7eb; --accent:#2563eb; --soft:#eff6ff; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#0d1117; --card:#161b22; --ink:#e6edf3; --muted:#8b949e; --line:#21262d;
            --accent:#60a5fa; --soft:#12233b; }
  }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100dvh; display:grid; place-items:center; padding:24px;
         background:var(--bg); color:var(--ink);
         font:15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  main { width:100%; max-width:30rem; background:var(--card); border:1px solid var(--line);
         border-radius:16px; padding:24px; }
  h1,h2 { margin:0 0 10px; font-size:19px; letter-spacing:-0.01em; }
  h2 { margin-top:20px; padding-top:16px; border-top:1px solid var(--line); }
  p { margin:0 0 12px; }
  .where { display:inline-block; border-radius:8px; background:var(--soft); color:var(--accent);
           padding:2px 8px; font-weight:600; }
  footer { margin-top:16px; padding-top:12px; border-top:1px solid var(--line);
           color:var(--muted); font-size:12px; }
</style></head>
<body><main>
  <h1>HKETA is available only from Hong Kong networks</h1>
  <p>This app provides bus and minibus arrivals in Hong Kong. Your connection appears to be from
     <span class="where">${escapeHtml(where)}</span>, so the app cannot be opened.</p>
  <p>If you are in Hong Kong, try turning off a VPN, private relay, roaming connection, or work
     network. Network location can sometimes be inaccurate.</p>

  <section lang="zh-Hant-HK">
    <h2>HKETA 只限透過香港網絡使用</h2>
    <p>此應用程式提供香港巴士及小巴到站時間。你的連線似乎來自
       <span class="where">${escapeHtml(whereTc)}</span>，因此暫時無法開啟。</p>
    <p>若你身在香港，請嘗試關閉 VPN、「私密轉送」、漫遊連線或公司網絡後再試。網絡位置有時未必準確。</p>
  </section>

  <footer>The check uses your internet connection's approximate location, not your phone's GPS.
    <span lang="zh-Hant-HK"><br>此檢查使用網絡的大約位置，並非手機 GPS 定位。</span></footer>
</main></body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>\"']/g, char =>
    char === "&" ? "&amp;" : char === "<" ? "&lt;" : char === ">" ? "&gt;" : char === '\"' ? "&quot;" : "&#39;",
  );
}

function regionGate(request: Request): Response | null {
  const url = new URL(request.url);
  const decision = regionDecision(visitorCountry(request, url));
  if (decision.allowed) return null;

  const headers: HeadersInit = {
    "cache-control": "no-store",
    vary: "cf-ipcountry",
    "x-region-decision": decision.reason,
  };
  if (wantsJson(url)) {
    return json(
      { error: "region_not_allowed", reason: decision.reason, country: decision.country },
      451,
      headers,
    );
  }
  return new Response(blockedPage(decision.country), {
    status: 451,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      "referrer-policy": "no-referrer",
      ...headers,
    },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const refusal = regionGate(request);
    if (refusal) return refusal;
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
