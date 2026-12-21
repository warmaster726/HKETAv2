import { defineConfig } from "vitest/config";

import {
  INDEX_TAG,
  ROUTES_TAG,
  RAIL_TAG,
  REFERENCE_TAG,
  REFERENCE_DATASET_HASHES,
} from "./tags.js";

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
  /*
   * The same build tags Vite compiles into the app.
   *
   * `src/data/stopIndex.ts` reads `__ROUTES_TAG__` at module scope, so a test that imports a
   * data module (rather than a component) fails to collect without it — which is how a rule
   * living in `data/lines.ts` went untested. Defining them here means the tests can import the
   * real builders, against the same catalogue the app ships.
   */
  define: {
    __INDEX_TAG__: JSON.stringify(INDEX_TAG),
    __ROUTES_TAG__: JSON.stringify(ROUTES_TAG),
    __RAIL_TAG__: JSON.stringify(RAIL_TAG),
    __REFERENCE_TAG__: JSON.stringify(REFERENCE_TAG),
    __REFERENCE_DATASET_HASHES__: JSON.stringify(REFERENCE_DATASET_HASHES),
    __SOURCE_REPO_URL__: JSON.stringify("https://github.com/warmaster726/HKETAv2"),
  },
  test: {
    environment: "node",
    // .tsx for the tests that render real components (the error boundary); they opt into
    // jsdom with a per-file `@vitest-environment` docblock. esbuild reads the app tsconfig's
    // `jsx: react-jsx`, so no React plugin is needed here either.
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
