import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * "Is this page running an old build?"
 *
 * The comparison is between the script the page is executing and what `/version.json`
 * publishes. Getting it wrong either nags every reader forever or never reports a stale
 * installed copy, so the shape of the two strings is pinned here.
 */
import { isStale, shortVersion } from "../src/version.js";

test("the same bundle is not stale", () => {
  assert.equal(
    isStale("https://x/assets/index-8rt2f7Rv.js", "https://x/assets/index-8rt2f7Rv.js"),
    false,
  );
});

test("a newer published bundle is stale, whatever the origin", () => {
  assert.equal(isStale("http://localhost:5199/assets/index-old.js", "/assets/index-new.js"), true);
});

test("an unreadable version is never stale", () => {
  assert.equal(isStale(null, "/assets/index-new.js"), false);
  assert.equal(isStale("/assets/index-old.js", null), false);
});

test("shortVersion returns the asset hash, not a source path", () => {
  assert.equal(shortVersion("/assets/index-8rt2f7Rv.js"), "8rt2f7Rv");
  assert.equal(shortVersion("/src/main.tsx"), null);
});
