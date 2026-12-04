import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// The relay's rules are shared with the Worker that serves production; only the transport
// below is dev-specific. See packages/core/src/relay.ts.
import {
  CTB_BATCH_CONCURRENCY,
  CTB_BATCH_DEADLINE_MS,
  RELAY_MAX_BODY_BYTES,
  UPSTREAM_TIMEOUT_MS,
  ctbEtaUrl,
  ctbStopEtaQuery,
  isRelayableContentType,
  pool,
  relayTarget,
} from "../../packages/core/src/relay.js";
// The data tags are shared with the test config, which needs the same globals defined.
import { INDEX_TAG, ROUTES_TAG, RAIL_TAG } from "./tags.js";

/**
 * Serve `data/stops.index.json` from the repo root in dev, and emit it into the
 * build output as a static asset.
 *
 * The index is a generated artifact shared by the web app, the Worker and (later)
 * the desktop/widget shells, so it lives at the repo root rather than being copied
 * into `apps/web/public` — one source of truth, no 2-3 MB duplicate in git.
 */
const DATA_FILE = fileURLToPath(new URL("../../data/stops.index.json", import.meta.url));
const DATA_URL = "/data/stops.index.json";
/** Route catalogue — searched by bus number, loaded in the background. */
const ROUTES_FILE = fileURLToPath(new URL("../../data/routes.index.json", import.meta.url));
const ROUTES_URL = "/data/routes.index.json";
const RAIL_FILE = fileURLToPath(new URL("../../data/rail-stations.index.json", import.meta.url));
const RAIL_URL = "/data/rail-stations.index.json";

function stopIndexPlugin(): Plugin {
  const serve = (file: string, missing: string) => {
    return (_req: unknown, res: any) => {
      if (!existsSync(file)) {
        res.statusCode = 404;
        res.end(missing);
        return;
      }
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.setHeader("cache-control", "no-cache");
      // Public, read-only data. Allowing any origin means the app still works when it is
      // embedded in a sandboxed frame (an opaque origin sends `Origin: null`, which a
      // same-origin-only header would reject).
      res.setHeader("access-control-allow-origin", "*");
      res.end(readFileSync(file));
    };
  };

  return {
    name: "hkbus-stop-index",
    configureServer(server) {
      server.middlewares.use(DATA_URL, serve(DATA_FILE, "stops.index.json missing — run `npm run index:stops`"));
      server.middlewares.use(ROUTES_URL, serve(ROUTES_FILE, "routes.index.json missing — run `npm run index:stops`"));
      server.middlewares.use(RAIL_URL, serve(RAIL_FILE, "rail-stations.index.json missing — run `npm run index:rail`"));
    },
    generateBundle() {
      if (!existsSync(DATA_FILE)) {
        this.warn("data/stops.index.json missing — run `npm run index:stops` before building.");
        return;
      }
      this.emitFile({
        type: "asset",
        fileName: "data/stops.index.json",
        source: readFileSync(DATA_FILE),
      });
      if (existsSync(ROUTES_FILE)) {
        this.emitFile({
          type: "asset",
          fileName: "data/routes.index.json",
          source: readFileSync(ROUTES_FILE),
        });
      }
      if (existsSync(RAIL_FILE)) {
        this.emitFile({
          type: "asset",
          fileName: "data/rail-stations.index.json",
          source: readFileSync(RAIL_FILE),
        });
      } else {
        this.warn("data/rail-stations.index.json missing — run `npm run index:rail` before building.");
      }
    },
  };
}

/**
 * Dev-only relay: the same rules the Cloudflare Worker applies in production, so
 * `getRelayedJson` and `/api/stop-eta` behave identically in both. Needed because Citybus
 * does not send CORS headers on successful responses.
 *
 * The rules themselves (allowlist, limits, query parsing, the fan-out pool) live in
 * `packages/core/src/relay.ts` and are imported above — this function is only the Node
 * transport: no edge cache, no `ctx.waitUntil`, and a `Buffer` copy of the body.
 */
function devRelayPlugin(): Plugin {
  return {
    name: "hkbus-dev-relay",
    configureServer(server) {
      const send = (res: any, status: number, body: unknown) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(body));
      };

      // Batched Citybus stop lookup: mirrors the Worker's /api/stop-eta so the
      // stop-detail view behaves identically in dev and production — including the
      // overall deadline, the skipped-route reporting and the all-failed 502.
      server.middlewares.use("/api/stop-eta", (req, res) => {
        void (async () => {
          if (req.method !== "GET" && req.method !== "HEAD") {
            res.setHeader("allow", "GET, HEAD");
            return send(res, 405, { error: "method_not_allowed" });
          }
          const parsed = new URL(req.url ?? "", "http://localhost");
          const query = ctbStopEtaQuery(parsed.searchParams);
          if ("error" in query) return send(res, 400, { error: query.error });
          const { stop, routes } = query;

          const rows: unknown[] = [];
          const failures: string[] = [];
          const deadline = Date.now() + CTB_BATCH_DEADLINE_MS;
          await pool(routes, CTB_BATCH_CONCURRENCY, async (route) => {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
              failures.push(`${route}:skipped`);
              return;
            }
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), Math.min(UPSTREAM_TIMEOUT_MS, remaining));
            try {
              const r = await fetch(ctbEtaUrl(stop, route), {
                signal: controller.signal,
                headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1 (dev)" },
              });
              if (r.ok) {
                const payload = (await r.json()) as { data?: unknown[] };
                if (Array.isArray(payload.data)) rows.push(...payload.data);
              } else if (r.status !== 404) {
                failures.push(`${route}:${r.status}`);
              }
            } catch {
              failures.push(`${route}:timeout`);
            } finally {
              clearTimeout(timer);
            }
          });

          if (failures.length === routes.length) {
            return send(res, 502, { error: "upstream_error", stop, requested: routes.length, failures });
          }
          send(res, 200, { stop, requested: routes.length, failures, data: rows });
        })();
      });

      server.middlewares.use("/__relay", (req, res) => {
        void (async () => {
          if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
            res.setHeader("allow", "GET, HEAD, OPTIONS");
            return send(res, 405, { error: "method_not_allowed" });
          }
          if (req.method === "OPTIONS") {
            res.statusCode = 204;
            res.setHeader("access-control-allow-methods", "GET, HEAD, OPTIONS");
            return res.end();
          }
          const parsed = new URL(req.url ?? "", "http://localhost");
          const target = relayTarget(parsed.searchParams.get("url"));
          if ("error" in target) return send(res, target.error === "host_not_allowed" ? 403 : 400, { error: target.error });

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
          try {
            const r = await fetch(target.upstream, {
              signal: controller.signal,
              headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1 (dev relay)" },
            });
            if (r.ok && !isRelayableContentType(r.headers.get("content-type"))) {
              return send(res, 502, { error: "upstream_not_json" });
            }
            const declared = Number(r.headers.get("content-length") ?? "0");
            if (Number.isFinite(declared) && declared > RELAY_MAX_BODY_BYTES) {
              return send(res, 502, { error: "upstream_too_large" });
            }
            const body = Buffer.from(await r.arrayBuffer());
            if (body.byteLength > RELAY_MAX_BODY_BYTES) {
              return send(res, 502, { error: "upstream_too_large" });
            }
            res.statusCode = r.status;
            res.setHeader("content-type", r.headers.get("content-type") ?? "application/json");
            res.setHeader("x-dev-relay", "1");
            res.end(req.method === "HEAD" ? undefined : body);
          } catch (err) {
            send(res, err instanceof Error && err.name === "AbortError" ? 504 : 502, {
              error: "upstream_unreachable",
            });
          } finally {
            clearTimeout(timer);
          }
        })();
      });
    },
  };
}

/**
 * Cache key for the stop directory: a hash of its CONTENT.
 *
 * `data/stops.index.json` keeps a stable filename but its bytes change whenever the
 * index is rebuilt, and Cloudflare serves assets with `max-age=86400`. A browser — or an
 * edge node — that fetched the file before a rebuild therefore keeps handing back the
 * old copy for a day, which is exactly how a v2 payload outlived the v3 build and left
 * the UI showing "version 2, but this build needs version 3".
 *
 * Hashing the bytes means the URL changes if and only if the data changes, so the
 * Worker can mark the response `immutable` and stale copies can never be picked up.
 */
/**
 * `version.json` — which bundle this deployment is serving.
 *
 * Written beside the assets with the entry chunk's own file name. The running page compares
 * it with the script it is executing, which is how an installed copy or a tab left open for
 * a day finds out that a newer build exists (see `src/version.ts`).
 */
function buildVersionPlugin(): Plugin {
  let entryFile = "";
  return {
    name: "hkbus-build-version",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === "chunk" && chunk.isEntry) entryFile = chunk.fileName;
      }
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({
          version: entryFile ? `/${entryFile}` : null,
          builtAt: new Date().toISOString(),
        }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stopIndexPlugin(), buildVersionPlugin(), devRelayPlugin()],
  define: {
    __INDEX_TAG__: JSON.stringify(INDEX_TAG),
    __ROUTES_TAG__: JSON.stringify(ROUTES_TAG),
    __RAIL_TAG__: JSON.stringify(RAIL_TAG),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/")) return "vendor";
        },
      },
    },
  },
  server: {
    // Bind all interfaces so the sandbox preview proxy can reach the dev server.
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
});
