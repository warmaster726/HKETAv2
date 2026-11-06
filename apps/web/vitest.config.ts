import { defineConfig } from "vitest/config";

/**
 * The app's own tests.
 *
 * `apps/web` had none: the rules that decide what a row says — the violet, its words, which
 * bus owns a remark — were checked by opening the app and looking. They are pure functions
 * over the feed, so they can be checked here instead, and the browser check goes back to
 * being what it is good at (layout, loading, language).
 *
 * No plugins: these tests import no component that is rendered, and Vite's own esbuild pass
 * already compiles the `.tsx` files the helpers live beside.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
