import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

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

function stopIndexPlugin(): Plugin {
  const serve = (url: string, file: string, missing: string) => {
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
      server.middlewares.use(DATA_URL, serve(DATA_URL, DATA_FILE, "stops.index.json missing — run `npm run index:stops`"));
      server.middlewares.use(ROUTES_URL, serve(ROUTES_URL, ROUTES_FILE, "routes.index.json missing — run `npm run index:stops`"));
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
    },
  };
}

/**
 * Dev-only relay: the same allowlisted proxy the Cloudflare Worker provides in
 * production, so `getRelayedJson` works identically in both. Needed because
 * Citybus does not send CORS headers on successful responses.
 */
function devRelayPlugin(): Plugin {
  const ALLOWED_HOSTS = new Set(["data.etabus.gov.hk", "rt.data.gov.hk", "data.etagmb.gov.hk"]);
  const TIMEOUT_MS = 8_000;

  return {
    name: "hkbus-dev-relay",
    configureServer(server) {
      // Batched Citybus stop lookup: mirrors the Worker's /api/stop-eta so the
      // stop-detail view behaves identically in dev and production.
      server.middlewares.use("/api/stop-eta", (req, res) => {
        void (async () => {
          const parsed = new URL(req.url ?? "", "http://localhost");
          const stop = parsed.searchParams.get("stop");
          const routes = (parsed.searchParams.get("routes") ?? "")
            .split(",")
            .map((r) => r.trim())
            .filter(Boolean)
            .slice(0, 60);
          const fail = (status: number, error: string) => {
            res.statusCode = status;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error }));
          };
          if (!stop || !/^\d{6}$/.test(stop)) return fail(400, "bad_stop");
          if (routes.length === 0) return fail(400, "no_routes");

          const rows: unknown[] = [];
          const failures: string[] = [];
          let i = 0;
          const runner = async () => {
            for (;;) {
              const route = routes[i++];
              if (!route) return;
              try {
                const r = await fetch(
                  `https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/${stop}/${encodeURIComponent(route)}`,
                  { headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1 (dev)" } },
                );
                if (r.ok) {
                  const payload = (await r.json()) as { data?: unknown[] };
                  if (Array.isArray(payload.data)) rows.push(...payload.data);
                } else if (r.status !== 404) failures.push(`${route}:${r.status}`);
              } catch {
                failures.push(`${route}:timeout`);
              }
            }
          };
          await Promise.all(Array.from({ length: Math.min(6, routes.length) }, runner));
          res.statusCode = 200;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ stop, requested: routes.length, failures, data: rows }));
        })();
      });

      server.middlewares.use("/__relay", (req, res) => {
        void (async () => {
          const parsed = new URL(req.url ?? "", "http://localhost");
          const target = parsed.searchParams.get("url");
          const fail = (status: number, error: string) => {
            res.statusCode = status;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error }));
          };

          if (!target) return fail(400, "missing_url");

          let upstream: URL;
          try {
            upstream = new URL(target);
          } catch {
            return fail(400, "invalid_url");
          }
          if (upstream.protocol !== "https:" || !ALLOWED_HOSTS.has(upstream.hostname)) {
            return fail(403, "host_not_allowed");
          }

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
          try {
            const r = await fetch(upstream, {
              signal: controller.signal,
              headers: { accept: "application/json", "user-agent": "hkbus-eta-widget/0.1 (dev relay)" },
            });
            const body = Buffer.from(await r.arrayBuffer());
            res.statusCode = r.status;
            res.setHeader("content-type", r.headers.get("content-type") ?? "application/json");
            res.setHeader("x-dev-relay", "1");
            res.end(body);
          } catch (err) {
            fail(err instanceof Error && err.name === "AbortError" ? 504 : 502, "upstream_unreachable");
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
const hashOf = (file: string) => {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);
  } catch {
    return "missing";
  }
};

/** Tag for the stop directory… */
const INDEX_TAG = hashOf(DATA_FILE);
/**
 * …and its own tag for the route catalogue.
 *
 * They are separate files with separate caches: rebuilding the catalogue must change the
 * catalogue's URL, or a phone that fetched the previous one keeps serving it for 12 hours
 * and never sees the new service variants. Hashing the two together would work too, but
 * would make every route refresh re-download the 3 MB stop directory.
 */
const ROUTES_TAG = hashOf(ROUTES_FILE);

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
  },
  server: {
    // Bind all interfaces so the sandbox preview proxy can reach the dev server.
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
});
