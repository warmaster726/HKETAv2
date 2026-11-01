import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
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

function stopIndexPlugin(): Plugin {
  return {
    name: "hkbus-stop-index",
    configureServer(server) {
      server.middlewares.use(DATA_URL, (_req, res) => {
        if (!existsSync(DATA_FILE)) {
          res.statusCode = 404;
          res.end("stops.index.json missing — run `npm run index:stops`");
          return;
        }
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.setHeader("cache-control", "no-cache");
        res.end(readFileSync(DATA_FILE));
      });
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

export default defineConfig({
  plugins: [react(), tailwindcss(), stopIndexPlugin(), devRelayPlugin()],
  server: {
    // Bind all interfaces so the sandbox preview proxy can reach the dev server.
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
});
