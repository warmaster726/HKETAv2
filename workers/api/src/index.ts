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
 * The relay is deliberately NOT a general-purpose proxy: allowlisted hosts, GET/HEAD only,
 * bounded URL length, bounded response size, JSON-only bodies, no header forwarding, hard
 * timeouts, an optional per-IP rate limit, and an edge cache. Every response leaves through
 * one wrapper that adds the security headers, so a new route cannot forget them.
 *
 * The hardening posture is documented in docs/hardening.md; the rules shared with the dev
 * middleware live in packages/core/src/relay.ts.
 */

/**
 * The relay rules — allowlist, limits, query parsing — come from `@hkbus/core`'s relay module,
 * which the dev middleware reads too. Only the transport is written here: the edge cache and
 * `ctx.waitUntil` are things a Vite dev server does not have.
 */
import { countryName, regionDecision } from "../../../packages/core/src/region.js";
import {
  MAX_REFERENCE_DATASET_BYTES,
  MAX_REFERENCE_MANIFEST_BYTES,
  MAX_REFERENCE_SNAPSHOT_BYTES,
  REFERENCE_DATASET_NAMES,
  REFERENCE_SCHEMA_VERSIONS,
  type ReferenceDatasetName,
} from "../../../packages/core/src/referenceSnapshot.js";
import {runKmbRuntimeDuplicateMonitor,notifyKmbRuntimeMonitor} from "./kmbRuntimeMonitor.js";
import {
  CTB_BATCH_CONCURRENCY,
  CTB_BATCH_DEADLINE_MS,
  EDGE_TTL_SECONDS,
  RELAY_MAX_BODY_BYTES,
  UPSTREAM_HOSTS,
  UPSTREAM_TIMEOUT_MS,
  ctbEtaUrl,
  ctbStopEtaCacheUrl,
  ctbStopEtaQuery,
  isRelayableContentType,
  pool,
  relayTarget,
} from "../../../packages/core/src/relay.js";
import {runFeedWatch, type FeedTriggerEnv} from "./feedWatch.js";
import {SCHEDULED_JOBS, dispatchWorkflow, scheduledJobs} from "./scheduledJobs.js";

/** The generated stop directory. Its bytes change only when the index is rebuilt. */
const STOP_INDEX_PATH = "/data/stops.index.json";
const REFERENCE_MANIFEST_KEY = "manifest.json";

/**
 * The Workers rate-limiting binding, when configured in wrangler.jsonc. Optional on
 * purpose: local `wrangler dev`, previews and tests run without it, and a missing or
 * failing limiter must degrade to "no limit", never to an outage.
 */
interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface Env extends FeedTriggerEnv {
  /** Static assets binding from wrangler.jsonc. */
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  /** Private Workers KV namespace; values are readable only through the region-gated Worker routes. */
  REFERENCE_DATA?: KVNamespace;
  /** Optional comma-separated allowlist; defaults to same-origin only. */
  ALLOWED_ORIGINS?: string;
  /** Optional per-IP abuse backstop for the relay and API paths (see wrangler.jsonc). */
  API_RATE_LIMITER?: RateLimiter;
  /** Optional HTTPS endpoint for non-empty findings or incomplete scans. */
  KMB_RUNTIME_MONITOR_WEBHOOK_URL?: string;
}

/* ------------------------------------------------------------- security headers ---- */

/**
 * Added to every response the Worker emits, whatever route produced it. The static
 * `_headers` file covers asset responses too; this wrapper is the guarantee that does not
 * depend on which layer answered — relay JSON, API errors and the 451 page included.
 */
const BASE_SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  // Geolocation is the one powerful feature the app uses; the rest are denied outright.
  "permissions-policy": "geolocation=(self), camera=(), microphone=(), payment=(), usb=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

/**
 * Content Security Policy for the app shell.
 *
 * - Scripts and styles are same-origin only; the theme bootstrap lives in an external file
 *   so no inline script needs an exception. `'unsafe-inline'` for styles is required by
 *   React's inline `style` attributes (progress bars, dynamic layout) and is low-risk
 *   without inline scripts.
 * - `connect-src` is the same-origin relay plus exactly the allowlisted feed hosts the
 *   browser calls directly — the relay allowlist and the CSP cannot drift apart because
 *   both read UPSTREAM_HOSTS.
 * - `frame-ancestors` is deliberately absent: the app is read-only public data with no
 *   authenticated actions, and the project supports running it inside sandboxed frames
 *   (opaque origins). See docs/hardening.md for the trade-off.
 */
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  `connect-src 'self' ${UPSTREAM_HOSTS.map((host) => `https://${host}`).join(" ")}`,
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(BASE_SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  // HTML gets the app CSP unless the route already set a stricter one (the 451 page does).
  const contentType = headers.get("content-type") ?? "";
  if (contentType.includes("text/html") && !headers.has("content-security-policy")) {
    headers.set("content-security-policy", APP_CSP);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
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
    "access-control-allow-methods": "GET, HEAD, OPTIONS",
    "access-control-allow-headers": "accept, content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

/** JSON responses default to `no-store`: an error must never be cached as an answer. */
function json(body: unknown, status: number, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}

/* ------------------------------------------------------------------ rate limit ---- */

/**
 * Per-IP abuse backstop for the data paths only (relay + /api). Static assets are not
 * limited: a page load must not 429, and the asset layer is cheap. The limit is generous
 * because Hong Kong mobile carriers NAT many subscribers behind one address — this is a
 * scraper backstop, not a per-user quota. Tuning lives in wrangler.jsonc.
 *
 * Fails open: a missing or broken limiter logs and allows. An availability product for
 * public data must not go down because its abuse backstop did.
 */
async function rateLimited(request: Request, env: Env, path: string): Promise<boolean> {
  const limiter = env.API_RATE_LIMITER;
  if (!limiter) return false;
  try {
    const key = request.headers.get("cf-connecting-ip") ?? "unknown";
    const { success } = await limiter.limit({ key });
    if (!success) console.warn(JSON.stringify({ event: "relay-rate-limited", path }));
    return !success;
  } catch (error) {
    console.error(JSON.stringify({ event: "rate-limiter-failed", error: String(error) }));
    return false;
  }
}

/* ----------------------------------------------------------------------- relay ---- */

async function handleRelay(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const cors = corsHeaders(request.headers.get("origin"), env);
  const url = new URL(request.url);

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: "method_not_allowed" }, 405, { ...cors, allow: "GET, HEAD, OPTIONS" });
  }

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
    const hit = new Response(request.method === "HEAD" ? null : cached.body, cached);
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
      console.warn(JSON.stringify({ event: "relay-upstream-error", host: upstream.hostname, status: res.status }));
      // The upstream status passes through (a 404 is a real answer), but never cached.
      return json({ error: "upstream_error", status: res.status }, res.status, cors);
    }

    // A captive portal or error page answers 200 text/html; relaying and caching that
    // would pin a non-answer for the whole TTL. Refuse it instead.
    if (!isRelayableContentType(res.headers.get("content-type"))) {
      console.warn(JSON.stringify({ event: "relay-upstream-not-json", host: upstream.hostname }));
      return json({ error: "upstream_not_json" }, 502, cors);
    }

    // Bound the payload twice: the declared length before buffering, the actual bytes
    // after. A hostile or broken upstream must not exhaust the isolate's memory.
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > RELAY_MAX_BODY_BYTES) {
      console.warn(JSON.stringify({ event: "relay-upstream-too-large", host: upstream.hostname, declared }));
      return json({ error: "upstream_too_large" }, 502, cors);
    }
    const body = await res.arrayBuffer();
    if (body.byteLength > RELAY_MAX_BODY_BYTES) {
      console.warn(JSON.stringify({ event: "relay-upstream-too-large", host: upstream.hostname, bytes: body.byteLength }));
      return json({ error: "upstream_too_large" }, 502, cors);
    }

    const out = new Response(request.method === "HEAD" ? null : body, {
      status: 200,
      headers: {
        "content-type": res.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": `public, max-age=${EDGE_TTL_SECONDS}`,
        ...cors,
      },
    });
    // Cache the full GET response even when this request was HEAD.
    ctx.waitUntil(cache.put(cacheKey, new Response(body, { status: 200, headers: out.headers })));
    out.headers.set("x-relay-cache", "miss");
    return out;
  } catch (err) {
    const timeout = err instanceof Error && err.name === "AbortError";
    console.warn(JSON.stringify({ event: "relay-upstream-unreachable", host: upstream.hostname, timeout }));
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
 *
 * Failure semantics are part of the contract: one dead route must not blank the stop,
 * but the answer must say what it covers. A partial answer lists every failed or skipped
 * route and is never cached; an answer where every route failed is a 502, not an empty
 * success that the UI would render as "no buses".
 */
async function handleCtbStopEta(request: Request, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const query = ctbStopEtaQuery(url.searchParams);
  if ("error" in query) return json({ error: query.error }, 400);
  const { stop, routes } = query;

  const cache = caches.default;
  // The canonical URL, not the raw one: permutations and junk parameters must not mint
  // unlimited cache entries for the same answer.
  const cacheKey = new Request(ctbStopEtaCacheUrl(url.origin, query), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(request.method === "HEAD" ? null : cached.body, cached);
    hit.headers.set("x-relay-cache", "hit");
    return hit;
  }

  const rows: unknown[] = [];
  const failures: string[] = [];
  // One overall budget for the fan-out; per-request timeouts alone could stack to ~80 s.
  const deadline = Date.now() + CTB_BATCH_DEADLINE_MS;
  let skipped = 0;

  await pool(routes, CTB_BATCH_CONCURRENCY, async (route) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      // Reported, never silently dropped: a partial answer must say what it covers.
      failures.push(`${route}:skipped`);
      skipped += 1;
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(UPSTREAM_TIMEOUT_MS, remaining));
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

  // Every route failed: this is an upstream outage, not "no buses at this stop".
  if (failures.length === routes.length) {
    console.warn(JSON.stringify({ event: "stop-eta-upstream-failed", stop, requested: routes.length, skipped }));
    return json({ error: "upstream_error", stop, requested: routes.length, failures }, 502);
  }

  const body = JSON.stringify({
    stop,
    requested: routes.length,
    failures,
    data: rows,
  });

  const partial = failures.length > 0;
  if (partial) {
    console.warn(JSON.stringify({ event: "stop-eta-partial", stop, requested: routes.length, failed: failures.length, skipped }));
  }
  const out = new Response(request.method === "HEAD" ? null : body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // A partial answer is served once and never cached: caching it would pin the
      // missing lines for the whole TTL. Per-route `cf` caching still shields upstream.
      "cache-control": partial ? "no-store" : `public, max-age=${EDGE_TTL_SECONDS}`,
    },
  });
  if (!partial) {
    ctx.waitUntil(cache.put(cacheKey, new Response(body, { status: 200, headers: out.headers })));
  }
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Validate the small mutable pointer before the Worker makes a revision addressable. */
async function validReferenceManifest(value: unknown): Promise<boolean> {
  if (!isPlainRecord(value) || value.manifestSchema !== 1 || value.clientContract !== 1 ||
      typeof value.revision !== "string" || !/^[a-f0-9]{64}$/.test(value.revision) ||
      typeof value.publishedAt !== "string" || !Number.isFinite(Date.parse(value.publishedAt)) ||
      !isPlainRecord(value.sources) || !isPlainRecord(value.datasets)) return false;
  const datasets = value.datasets;
  if (Object.keys(datasets).length !== REFERENCE_DATASET_NAMES.length) return false;
  const hashes: string[] = [];
  let totalBytes = 0;
  for (const name of REFERENCE_DATASET_NAMES) {
    const descriptor = datasets[name];
    if (!isPlainRecord(descriptor) || descriptor.schemaVersion !== REFERENCE_SCHEMA_VERSIONS[name] ||
        typeof descriptor.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(descriptor.sha256) ||
        !Number.isSafeInteger(descriptor.byteLength) || (descriptor.byteLength as number) < 2 ||
        (descriptor.byteLength as number) > MAX_REFERENCE_DATASET_BYTES[name]) return false;
    hashes.push(`${name}:${descriptor.sha256}`);
    totalBytes += descriptor.byteLength as number;
  }
  if (totalBytes > MAX_REFERENCE_SNAPSHOT_BYTES) return false;
  return await sha256Hex(`${hashes.join("\n")}\n`) === value.revision;
}

function referenceHeaders(cacheControl: string, contentLength?: number, etag?: string): Headers {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  if (contentLength !== undefined) headers.set("content-length", String(contentLength));
  if (etag) headers.set("etag", etag);
  return headers;
}

/** The only mutable KV value; re-read it on the runtime cadence and validate before serving. */
async function handleReferenceManifest(request: Request, env: Env): Promise<Response> {
  if (!env.REFERENCE_DATA) return json({ error: "reference_data_unavailable" }, 503);

  let body: string;
  try {
    const value = await env.REFERENCE_DATA.get(REFERENCE_MANIFEST_KEY, {
      type: "arrayBuffer",
      cacheTtl: 60,
    });
    if (value === null) return json({ error: "reference_data_not_published" }, 503);
    if (value.byteLength > MAX_REFERENCE_MANIFEST_BYTES) {
      return json({ error: "reference_manifest_too_large" }, 502);
    }
    body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(value);
    if (!await validReferenceManifest(JSON.parse(body))) {
      console.error(JSON.stringify({ event: "reference-manifest-invalid" }));
      return json({ error: "reference_manifest_invalid" }, 503);
    }
  } catch (error) {
    console.error(JSON.stringify({ event: "reference-manifest-read-failed", error: String(error) }));
    return json({ error: "reference_data_unavailable" }, 503);
  }

  const bytes = new TextEncoder().encode(body);
  const etag = `"${await sha256Hex(body)}"`;
  return new Response(request.method === "HEAD" ? null : body, {
    status: 200,
    headers: referenceHeaders("no-store", bytes.byteLength, etag),
  });
}

/** Stream one immutable value; do not buffer an 8–12 MB catalogue through the Worker. */
async function handleReferenceDataset(request: Request, env: Env, revision: string, name: string): Promise<Response> {
  if (!env.REFERENCE_DATA) return json({ error: "reference_data_unavailable" }, 503);
  const dataset = name as ReferenceDatasetName;
  if (!REFERENCE_DATASET_NAMES.includes(dataset)) {
    return json({ error: "reference_dataset_not_found" }, 404);
  }
  const objectKey = `snapshots/${revision}/${dataset}.json`;
  let value: ReadableStream | null;
  let byteLength: unknown;
  try {
    const result = await env.REFERENCE_DATA.getWithMetadata<{ byteLength?: unknown }>(objectKey, {
      type: "stream",
      // Revisioned keys are immutable. Edge KV caching avoids repeated reads against the daily quota.
      cacheTtl: 86_400,
    });
    value = result.value;
    byteLength = result.metadata?.byteLength;
  } catch (error) {
    console.error(JSON.stringify({ event: "reference-dataset-read-failed", dataset, error: String(error) }));
    return json({ error: "reference_data_unavailable" }, 503);
  }
  if (!value) return json({ error: "reference_dataset_not_found" }, 404);
  if (!Number.isSafeInteger(byteLength) || (byteLength as number) < 2 ||
      (byteLength as number) > MAX_REFERENCE_DATASET_BYTES[dataset]) {
    console.error(JSON.stringify({ event: "reference-dataset-invalid-size-metadata", dataset, byteLength }));
    return json({ error: "reference_dataset_too_large" }, 502);
  }
  return new Response(request.method === "HEAD" ? null : value, {
    status: 200,
    headers: referenceHeaders("public, max-age=31536000, immutable", byteLength as number),
  });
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

/**
 * Route one request. Kept separate from `fetch` so the entry point can guarantee two
 * things about every answer without each route remembering them: security headers on
 * everything, and a clean JSON 500 (never a raw stack trace) when a route throws.
 */
async function handleRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const refusal = await regionGate(request, env);
  if (refusal) return refusal;
  const url = new URL(request.url);

  // Same-origin relay path, plus the legacy `/?url=` form.
  const isRelayPath = url.pathname === "/__relay" || (url.pathname === "/" && url.searchParams.has("url"));
  const isApiPath = url.pathname.startsWith("/api/");

  // Read-only service: no route accepts a write method, and only the relay answers
  // preflights. Refused methods say what is allowed instead of failing obscurely.
  if (
    request.method !== "GET" && request.method !== "HEAD" &&
    !(isRelayPath && request.method === "OPTIONS")
  ) {
    return json({ error: "method_not_allowed" }, 405, {
      allow: isRelayPath ? "GET, HEAD, OPTIONS" : "GET, HEAD",
    });
  }

  // The abuse backstop covers the expensive paths (upstream fan-out), not page loads.
  if ((isRelayPath || isApiPath) && (await rateLimited(request, env, url.pathname))) {
    return json({ error: "rate_limited" }, 429, { "retry-after": "60" });
  }

  // Stop directory, with a cache policy the UI's ?v= parameter makes safe.
  if (url.pathname === STOP_INDEX_PATH) {
    return handleStopIndex(request, env);
  }

  if (url.pathname === "/api/reference/manifest") {
    return handleReferenceManifest(request, env);
  }
  const referenceDataset = /^\/api\/reference\/([a-f0-9]{64})\/([a-z]+)$/.exec(url.pathname);
  if (referenceDataset) {
    return handleReferenceDataset(request, env, referenceDataset[1]!, referenceDataset[2]!);
  }
  if (url.pathname.startsWith("/api/reference/")) {
    return json({ error: "reference_endpoint_not_found" }, 404);
  }

  if (isRelayPath) {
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
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    let response: Response;
    try {
      response = await handleRequest(request, env, ctx);
    } catch (error) {
      // An unexpected fault is an outage signal, not a stack trace for the client.
      console.error(JSON.stringify({
        event: "worker-request-failed",
        path: new URL(request.url).pathname,
        error: String(error),
      }));
      response = json({ error: "internal_error" }, 500);
    }
    return withSecurityHeaders(response);
  },
  /**
   * Independent schedules share the Worker's Scheduled Event, and this handler is the only clock
   * the repository has: no workflow carries a `schedule:` of its own. The routing table is
   * `SCHEDULED_JOBS` in `scheduledJobs.ts`; a cron that is deployed but absent from that table
   * logs `unknown-worker-schedule` and does nothing, and a job whose day gate says "not due"
   * logs `scheduled-job-not-due` so a skipped week is visible rather than silent.
   */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const scheduledAt=new Date(controller.scheduledTime).toISOString();
    const at=new Date(controller.scheduledTime);
    const job=scheduledJobs(controller.cron,at)[0];
    if(!job){
      const known=SCHEDULED_JOBS.some(candidate=>candidate.cron===controller.cron);
      console[known?"log":"warn"](JSON.stringify({
        event:known?"scheduled-job-not-due":"unknown-worker-schedule",
        scheduledTime:scheduledAt,
        cron:controller.cron,
        ...(known?{crons:SCHEDULED_JOBS.map(candidate=>candidate.cron)}:{}),
      }));
      void ctx;
      return;
    }
    switch(job.name){
      case"reference-data-publish":
      case"dependency-audit":{
        const sent=await dispatchWorkflow(env,job.workflow!,job.inputs?.(at)??{});
        console[sent.ok?"log":"error"](JSON.stringify({
          event:"scheduled-workflow-dispatch",
          job:job.name,
          workflow:job.workflow,
          cron:controller.cron,
          scheduledTime:scheduledAt,
          ok:sent.ok,
          reason:sent.reason,
        }));
        void ctx;
        return;
      }
    }
    if(job.name==="ctb-feed-watch"){
      try{
        const result=await runFeedWatch(env,at);
        const line=`feed-watch cron="${controller.cron}" at=${scheduledAt} `+
          `outcome=${result.outcome} revision=${result.revision??"unknown"} previous=${result.previous??"none"} `+
          `dispatch=${result.dispatch} :: ${result.reason}`;
        if(result.dispatch)console.log(line);else console.warn(line);
      }catch(error){
        console.error(JSON.stringify({event:"feed-watch-failed",scheduledTime:scheduledAt,cron:controller.cron,error:String(error)}));
      }
      return;
    }
    if(job.name!=="kmb-runtime-duplicate-monitor"){
      // A table entry the handler does not know: say so rather than run the wrong job.
      console.warn(JSON.stringify({event:"unrouted-scheduled-job",job:job.name,cron:controller.cron}));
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
