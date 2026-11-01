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

export default defineConfig({
  plugins: [react(), tailwindcss(), stopIndexPlugin()],
  server: {
    // Bind all interfaces so the sandbox preview proxy can reach the dev server.
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
});
