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
import {runKmbRuntimeDuplicateMonitor,notifyKmbRuntimeMonitor} from "./kmbRuntimeMonitor.js";
import {
  CTB_BATCH_CONCURRENCY,
  EDGE_TTL_SECONDS,
  UPSTREAM_TIMEOUT_MS,
  ctbEtaUrl,
  ctbStopEtaQuery,
  pool,
  relayTarget,
} from "../../../packages/core/src/relay.js";
import {runFeedWatch, type FeedTriggerEnv} from "./feedWatch.js";

/** The generated stop directory. Its bytes change only when the index is rebuilt. */
const STOP_INDEX_PATH = "/data/stops.index.json";

interface Env extends FeedTriggerEnv {
  /** Static assets binding from wrangler.jsonc. */
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  /** Optional comma-separated allowlist; defaults to same-origin only. */
  ALLOWED_ORIGINS?: string;
  /** Optional HTTPS endpoint for non-empty findings or incomplete scans. */
  KMB_RUNTIME_MONITOR_WEBHOOK_URL?: string;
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

/**
 * The deployed bundle file name for the footer of the blocked page. Cache it per isolate;
 * this page is the only one a visitor outside HK can receive from the gateway.
 */
let buildStamp: string | null = null;

async function buildId(request: Request, env: Env): Promise<string> {
  if (buildStamp !== null) return buildStamp;
  try {
    const asset = await env.ASSETS?.fetch(new Request(new URL("/version.json", request.url)));
    const body = asset?.ok ? ((await asset.json()) as { version?: string }) : null;
    buildStamp = body?.version?.split("/").pop() ?? "";
  } catch {
    buildStamp = "";
  }
  return buildStamp;
}

function blockedPage(country: string, build: string): string {
  const where = countryName(country, "en");
  const whereTc = countryName(country, "tc");
  const stamp = build ? ` Build ${escapeHtml(build)}.` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Hong Kong only — HKETA · 只限香港 — HKETA</title>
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
         font:15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  main { width:100%; max-width:30rem; background:var(--card); border:1px solid var(--line);
         border-radius:16px; padding:24px; }
  h1 { margin:0 0 4px; font-size:19px; letter-spacing:-0.01em; }
  h2 { margin:20px 0 4px; padding-top:16px; border-top:1px solid var(--line); font-size:19px;
       letter-spacing:-0.01em; }
  .eyebrow { margin:0 0 12px; font-size:11px; font-weight:700; letter-spacing:.09em;
             text-transform:uppercase; color:var(--muted); }
  p { margin:0 0 12px; }
  .where { display:inline-flex; align-items:center; gap:6px; border-radius:8px;
           background:var(--soft); color:var(--accent); padding:3px 8px;
           font-size:12px; font-weight:600; }
  ul { margin:0 0 12px; padding-left:18px; color:var(--muted); font-size:13.5px; }
  li { margin-bottom:4px; }
  footer { margin:16px 0 0; padding-top:12px; border-top:1px solid var(--line);
           color:var(--muted); font-size:12px; }
</style></head>
<body><main>
  <p class="eyebrow">Hong Kong only · 只限香港</p>
  <h1>This app is for Hong Kong bus riders</h1>
  <p>HKETA shows live arrivals at stops in Hong Kong, and it is limited to visitors on a
     Hong Kong network. You appear to be connecting from
     <span class="where">${escapeHtml(where)}</span></p>
  <p><strong>If you are in Hong Kong</strong>, your connection is leaving through something
     outside it. Turning any of these off should let you back in:</p>
  <ul>
    <li>a VPN or “private relay” app</li>
    <li>a roaming SIM or travel eSIM</li>
    <li>a work or school proxy</li>
  </ul>
  <p>Buses and minibuses are still running; the app is the only thing being held back.</p>

  <h2 lang="zh-Hant-HK">本應用程式只為香港巴士乘客而設</h2>
  <div lang="zh-Hant-HK">
    <p>「HKETA」顯示香港各站的實時到站時間，只限使用香港網絡的訪客。
       你似乎正從 <span class="where">${escapeHtml(whereTc)}</span> 連線。</p>
    <p><strong>如果你身處香港</strong>，即代表你的連線經過香港以外的地方。關掉以下任何一項，
       應該就可以重新進入：</p>
    <ul>
      <li>VPN 或「私密轉送」類應用程式</li>
      <li>漫遊 SIM 卡或旅遊 eSIM</li>
      <li>公司或學校的代理伺服器</li>
    </ul>
    <p>巴士和小巴仍如常行駛，被攔下的只有這個應用程式。</p>
  </div>

  <footer>The location comes from your connection's IP address, not from your phone's GPS.
    Nothing about you was stored.${stamp}
    <span lang="zh-Hant-HK"><br>位置來自你連線的 IP 位址，並非手機的 GPS；我們沒有儲存任何關於你的資料。</span></footer>
</main></body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>\"']/g, char =>
    char === "&" ? "&amp;" : char === "<" ? "&lt;" : char === ">" ? "&gt;" : char === '\"' ? "&quot;" : "&#39;",
  );
}

async function regionGate(request: Request, env: Env): Promise<Response | null> {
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
  return new Response(blockedPage(decision.country, await buildId(request, env)), {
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
    const refusal = await regionGate(request, env);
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
  /**
   * Independent schedules share the Worker's Scheduled Event. Route by the configured cron so
   * the KMB full scan runs only at minute 0 and the Citybus revision probe only at minute 17.
   */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const scheduledAt=new Date(controller.scheduledTime).toISOString();
    if(controller.cron==="17 */2 * * *"){
      try{
        const result=await runFeedWatch(env,new Date(controller.scheduledTime));
        const line=`feed-watch cron="${controller.cron}" at=${scheduledAt} `+
          `outcome=${result.outcome} revision=${result.revision??"unknown"} previous=${result.previous??"none"} `+
          `dispatch=${result.dispatch} :: ${result.reason}`;
        if(result.dispatch)console.log(line);else console.warn(line);
      }catch(error){
        console.error(JSON.stringify({event:"feed-watch-failed",scheduledTime:scheduledAt,cron:controller.cron,error:String(error)}));
      }
      return;
    }
    if(controller.cron!=="0 */2 * * *"){
      console.warn(JSON.stringify({event:"unknown-worker-schedule",scheduledTime:scheduledAt,cron:controller.cron}));
      void ctx;
      return;
    }
    try {
      const report = await runKmbRuntimeDuplicateMonitor(env);
      console.log(JSON.stringify({
        event:"kmb-runtime-duplicate-monitor",
        scheduledTime:scheduledAt,
        cron:controller.cron,
        status:report.status,
        targetRouteTypes:report.targetRouteTypes,
        unresolvedDuplicateCount:report.unresolvedDuplicateCount,
        gtfsOverlapCount:report.gtfsOverlapCount,
        coverage:report.routeEtaQueries,
        routeStopFallbackQueries:report.routeStopFallbackQueries,
        unmappedEtaRows:report.unmappedEtaRows,
        failures:report.failures.length,
        truncatedEvents:report.truncatedEvents,
      }));
      for (const event of report.events) console.warn(JSON.stringify({event:"kmb-runtime-unresolved-duplicate",...event}));
      try {
        await notifyKmbRuntimeMonitor(report,env.KMB_RUNTIME_MONITOR_WEBHOOK_URL);
      } catch (error) {
        console.error(JSON.stringify({event:"kmb-runtime-monitor-notification-failed",error:String(error)}));
      }
    } catch (error) {
      console.error(JSON.stringify({
        event:"kmb-runtime-duplicate-monitor-failed",
        scheduledTime:scheduledAt,
        cron:controller.cron,
        error:String(error),
      }));
    }
    void ctx;
  },
};
