/**
 * The edge's hardening contract, exercised through the real Worker entry point.
 *
 * These tests drive `worker.fetch` with a fake assets binding, a fake edge cache and a
 * fake upstream, and pin the guarantees a commercial deployment needs: security headers
 * on every answer, a read-only method surface, bounded upstream payloads, JSON-only
 * relaying, an abuse backstop that fails open, canonical cache keys, and failure answers
 * that say what they cover instead of posing as "no buses".
 */
import { afterEach, expect, it, vi } from "vitest";
import worker from "../../../workers/api/src/index.js";
import { RELAY_MAX_BODY_BYTES } from "@hkbus/core";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function request(
  path: string,
  {
    country = "HK",
    method = "GET",
    headers,
    host = "hketa.example",
  }: {
    country?: string;
    method?: string;
    headers?: HeadersInit;
    host?: string;
  } = {},
): Request {
  const value = new Request(`https://${host}${path}`, { method, headers });
  Object.defineProperty(value, "cf", { value: { country } });
  return value;
}

function executionCtx() {
  const waits: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil: (p: Promise<unknown>) => waits.push(p),
      passThroughOnException: () => {},
    } as never,
    settle: () => Promise.all(waits),
  };
}

function fakeCache() {
  const store = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (req: Request) => {
      const found = store.get(req.url);
      return found ? found.clone() : undefined;
    }),
    put: vi.fn(async (req: Request, res: Response) => {
      store.set(req.url, res.clone());
    }),
  };
  vi.stubGlobal("caches", { default: cache });
  return { cache, store };
}

function assetsEnv(body = "asset", contentType = "text/html; charset=utf-8") {
  return {
    ASSETS: {
      fetch: vi.fn(async () => new Response(body, { headers: { "content-type": contentType } })),
    },
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const ETA_URL = "https://data.etabus.gov.hk/v1/transport/kmb/stop-eta/001145";
const RELAY_PATH = `/__relay?url=${encodeURIComponent(ETA_URL)}`;

/* ------------------------------------------------------------ security headers ---- */

it("adds the security headers and the app CSP to served HTML", async () => {
  const response = await worker.fetch(request("/"), assetsEnv(), executionCtx().ctx);
  expect(response.status).toBe(200);
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(response.headers.get("permissions-policy")).toContain("geolocation=(self)");
  expect(response.headers.get("strict-transport-security")).toBe(
    "max-age=31536000; includeSubDomains",
  );
  const csp = response.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("base-uri 'self'");
  // The CSP's connect list is the relay allowlist: same origin plus exactly the three feeds.
  expect(csp).toContain(
    "connect-src 'self' https://data.etabus.gov.hk https://rt.data.gov.hk https://data.etagmb.gov.hk",
  );
});

it("adds the security headers to API errors and JSON region refusals too", async () => {
  const { ctx } = executionCtx();
  fakeCache();
  const bad = await worker.fetch(request("/__relay"), assetsEnv(), ctx);
  expect(bad.status).toBe(400);
  expect(bad.headers.get("x-content-type-options")).toBe("nosniff");
  expect(bad.headers.get("cache-control")).toBe("no-store");

  const blocked = await worker.fetch(request("/api/stop-eta", { country: "GB" }), assetsEnv(), ctx);
  expect(blocked.status).toBe(451);
  expect(blocked.headers.get("x-content-type-options")).toBe("nosniff");
});

it("keeps the blocked page's own stricter CSP", async () => {
  const response = await worker.fetch(
    request("/", { country: "US" }),
    assetsEnv(),
    executionCtx().ctx,
  );
  expect(response.status).toBe(451);
  expect(response.headers.get("content-security-policy")).toBe(
    "default-src 'none'; style-src 'unsafe-inline'",
  );
});

it("answers an unexpected fault with a clean JSON 500, not a stack trace", async () => {
  const env = {
    ASSETS: {
      fetch: vi.fn(async () => {
        throw new Error("boom");
      }),
    },
  };
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await worker.fetch(request("/"), env, executionCtx().ctx);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "internal_error" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(spy).toHaveBeenCalled();
});

/* ---------------------------------------------------------------- method surface ---- */

it.each(["POST", "PUT", "DELETE", "PATCH"])(
  "refuses %s on every path with an allow header",
  async (method) => {
    fakeCache();
    const { ctx } = executionCtx();
    for (const path of [
      "/",
      RELAY_PATH,
      "/api/stop-eta?stop=001145&routes=1",
      "/data/stops.index.json",
    ]) {
      const response = await worker.fetch(request(path, { method }), assetsEnv(), ctx);
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.get("allow")).toContain("GET");
      expect(await response.json()).toEqual({ error: "method_not_allowed" });
    }
  },
);

it("answers relay preflights and refuses them elsewhere", async () => {
  fakeCache();
  const { ctx } = executionCtx();
  const preflight = await worker.fetch(
    request(RELAY_PATH, { method: "OPTIONS" }),
    assetsEnv(),
    ctx,
  );
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, HEAD, OPTIONS");

  const elsewhere = await worker.fetch(request("/", { method: "OPTIONS" }), assetsEnv(), ctx);
  expect(elsewhere.status).toBe(405);
});

/* ------------------------------------------------------------------- relay caps ---- */

it("refuses an over-long url parameter before any fetch", async () => {
  fakeCache();
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  const long = encodeURIComponent(`https://data.etabus.gov.hk/${"a".repeat(3000)}`);
  const response = await worker.fetch(
    request(`/__relay?url=${long}`),
    assetsEnv(),
    executionCtx().ctx,
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "url_too_long" });
  expect(fetchSpy).not.toHaveBeenCalled();
});

it("relays and caches a JSON answer, then serves the cache hit", async () => {
  const { cache, store } = fakeCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: [] })),
  );
  const { ctx, settle } = executionCtx();

  const first = await worker.fetch(request(RELAY_PATH), assetsEnv(), ctx);
  expect(first.status).toBe(200);
  expect(first.headers.get("x-relay-cache")).toBe("miss");
  await settle();
  expect(store.has(ETA_URL)).toBe(true);

  const second = await worker.fetch(request(RELAY_PATH), assetsEnv(), ctx);
  expect(second.headers.get("x-relay-cache")).toBe("hit");
  expect(cache.match).toHaveBeenCalled();
});

it("refuses an HTML upstream body instead of caching a non-answer", async () => {
  const { cache } = fakeCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("<html>captive portal</html>", {
          headers: { "content-type": "text/html" },
        }),
    ),
  );
  const { ctx, settle } = executionCtx();
  const response = await worker.fetch(request(RELAY_PATH), assetsEnv(), ctx);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "upstream_not_json" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  await settle();
  expect(cache.put).not.toHaveBeenCalled();
});

it("refuses an oversized upstream body, declared or actual", async () => {
  fakeCache();
  const { ctx } = executionCtx();

  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("{}", {
          headers: {
            "content-type": "application/json",
            "content-length": String(RELAY_MAX_BODY_BYTES + 1),
          },
        }),
    ),
  );
  const declared = await worker.fetch(request(RELAY_PATH), assetsEnv(), ctx);
  expect(declared.status).toBe(502);
  expect(await declared.json()).toEqual({ error: "upstream_too_large" });

  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("x".repeat(RELAY_MAX_BODY_BYTES + 1), {
          headers: { "content-type": "application/json" },
        }),
    ),
  );
  const actual = await worker.fetch(request(RELAY_PATH), assetsEnv(), ctx);
  expect(actual.status).toBe(502);
  expect(await actual.json()).toEqual({ error: "upstream_too_large" });
});

it("passes an upstream error status through but never caches it", async () => {
  const { cache } = fakeCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ error: "gone" }, 404)),
  );
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { ctx, settle } = executionCtx();
  const response = await worker.fetch(request(RELAY_PATH), assetsEnv(), ctx);
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await settle();
  expect(cache.put).not.toHaveBeenCalled();
  expect(spy).toHaveBeenCalled();
});

it("answers HEAD without a body and still caches the full answer", async () => {
  const { store } = fakeCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: [1] })),
  );
  const { ctx, settle } = executionCtx();
  const response = await worker.fetch(request(RELAY_PATH, { method: "HEAD" }), assetsEnv(), ctx);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("");
  await settle();
  const cached = store.get(ETA_URL);
  expect(await cached?.text()).toBe(JSON.stringify({ data: [1] }));
});

/* ------------------------------------------------------------------ rate limiting ---- */

it("429s the data paths when the limiter says so, with a retry-after", async () => {
  fakeCache();
  const limit = vi.fn(async () => ({ success: false }));
  const env = { ...assetsEnv(), API_RATE_LIMITER: { limit } };
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const headers = { "cf-connecting-ip": "203.0.113.7" };

  const relay = await worker.fetch(request(RELAY_PATH, { headers }), env, executionCtx().ctx);
  expect(relay.status).toBe(429);
  expect(relay.headers.get("retry-after")).toBe("60");
  expect(await relay.json()).toEqual({ error: "rate_limited" });
  expect(limit).toHaveBeenCalledWith({ key: "203.0.113.7" });

  const api = await worker.fetch(
    request("/api/stop-eta?stop=001145&routes=1", { headers }),
    env,
    executionCtx().ctx,
  );
  expect(api.status).toBe(429);

  // Page loads are never limited: the backstop is for the expensive data paths only.
  const page = await worker.fetch(request("/", { headers }), env, executionCtx().ctx);
  expect(page.status).toBe(200);
  expect(spy).toHaveBeenCalled();
});

it("fails open when the limiter is missing or broken", async () => {
  fakeCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: [] })),
  );
  const broken = {
    ...assetsEnv(),
    API_RATE_LIMITER: {
      limit: vi.fn(async () => {
        throw new Error("limiter down");
      }),
    },
  };
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await worker.fetch(request(RELAY_PATH), broken, executionCtx().ctx);
  expect(response.status).toBe(200);
  expect(spy).toHaveBeenCalled();

  const unbound = await worker.fetch(request(RELAY_PATH), assetsEnv(), executionCtx().ctx);
  expect(unbound.status).toBe(200);
});

/* -------------------------------------------------------------------- stop-eta ---- */

it("shares one cache entry across route permutations and ignores junk parameters", async () => {
  const { store } = fakeCache();
  const fetchSpy = vi.fn(async () => jsonResponse({ data: [] }));
  vi.stubGlobal("fetch", fetchSpy);
  const { ctx, settle } = executionCtx();

  const first = await worker.fetch(
    request("/api/stop-eta?stop=001145&routes=1,11"),
    assetsEnv(),
    ctx,
  );
  expect(first.headers.get("x-relay-cache")).toBe("miss");
  await settle();

  const second = await worker.fetch(
    request("/api/stop-eta?stop=001145&routes=11,1&junk=1"),
    assetsEnv(),
    ctx,
  );
  expect(second.headers.get("x-relay-cache")).toBe("hit");
  expect(fetchSpy).toHaveBeenCalledTimes(2); // one per route, first request only
  expect([...store.keys()]).toEqual([
    "https://hketa.example/api/stop-eta?stop=001145&routes=1%2C11",
  ]);
});

it("asks upstream once per distinct route", async () => {
  fakeCache();
  const fetchSpy = vi.fn(async () => jsonResponse({ data: [] }));
  vi.stubGlobal("fetch", fetchSpy);
  const response = await worker.fetch(
    request("/api/stop-eta?stop=001145&routes=1,1,11,11,1"),
    assetsEnv(),
    executionCtx().ctx,
  );
  expect(response.status).toBe(200);
  expect(fetchSpy).toHaveBeenCalledTimes(2);
  const body = (await response.json()) as { requested: number };
  expect(body.requested).toBe(2);
});

it("returns 502 when every route fails, instead of an empty success", async () => {
  const { cache } = fakeCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ error: "down" }, 500)),
  );
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { ctx, settle } = executionCtx();
  const response = await worker.fetch(
    request("/api/stop-eta?stop=001145&routes=1,11"),
    assetsEnv(),
    ctx,
  );
  expect(response.status).toBe(502);
  const body = (await response.json()) as { error: string; failures: string[] };
  expect(body.error).toBe("upstream_error");
  expect(body.failures).toEqual(["1:500", "11:500"]);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await settle();
  expect(cache.put).not.toHaveBeenCalled();
  expect(spy).toHaveBeenCalled();
});

it("serves a partial answer with its failures listed, and never caches it", async () => {
  const { cache } = fakeCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: Request | string) => {
      const href = typeof url === "string" ? url : url.url;
      return href.endsWith("/1")
        ? jsonResponse({ data: [{ route: "1" }] })
        : jsonResponse({ error: "down" }, 500);
    }),
  );
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { ctx, settle } = executionCtx();
  const response = await worker.fetch(
    request("/api/stop-eta?stop=001145&routes=1,11"),
    assetsEnv(),
    ctx,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: unknown[]; failures: string[] };
  expect(body.data).toEqual([{ route: "1" }]);
  expect(body.failures).toEqual(["11:500"]);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await settle();
  expect(cache.put).not.toHaveBeenCalled();
  expect(spy).toHaveBeenCalled();
});

it("reports routes skipped when the overall batch budget runs out", async () => {
  vi.useFakeTimers();
  fakeCache();
  // Each upstream call burns 4 s of the 20 s budget; with six in flight the last
  // routes find the budget spent and must be reported, not silently dropped.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      vi.advanceTimersByTime(4_000);
      return jsonResponse({ data: [] });
    }),
  );
  const routes = Array.from({ length: 8 }, (_, i) => String(101 + i)).join(",");
  const response = await worker.fetch(
    request(`/api/stop-eta?stop=001145&routes=${routes}`),
    assetsEnv(),
    executionCtx().ctx,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { failures: string[] };
  expect(body.failures.length).toBeGreaterThan(0);
  expect(body.failures.every((failure) => failure.endsWith(":skipped"))).toBe(true);
  expect(response.headers.get("cache-control")).toBe("no-store");
});
