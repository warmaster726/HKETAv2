import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ctbPageFetchPolicy,
  ctbPageRequestHeaders,
  ctbPatternPages,
} from "../lib/ctb-pattern-pages.mts";

const reset = () =>
  new TypeError("fetch failed", {
    cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
  });

test("legacy Citybus pages receive longer retries without changing other sources", () => {
  assert.deepEqual(ctbPageFetchPolicy("https://www.citybus.com.hk/routes/routeinfo.aspx", 4), {
    retries: 6,
    timeoutMs: 45_000,
    baseDelayMs: 3_000,
    maxDelayMs: 30_000,
  });
  assert.deepEqual(ctbPageFetchPolicy("https://rt.data.gov.hk/path", 4), {
    retries: 4,
    timeoutMs: 30_000,
    baseDelayMs: 2_000,
    maxDelayMs: 8_000,
  });
});

test("legacy Citybus HTML requests avoid compressed response streams", () => {
  assert.deepEqual(ctbPageRequestHeaders("https://www.citybus.com.hk/routes/routeinfo.aspx"), {
    "accept-encoding": "identity",
  });
  assert.deepEqual(ctbPageRequestHeaders("https://rt.data.gov.hk/v2/transport/citybus"), {});
});

test("Citybus route search reset falls back to known route-type candidates", async () => {
  const warnings = [];
  let attempts = 0;
  const candidates = await ctbPatternPages(
    "962X",
    [{ routetype: "", company: "" }],
    async () => {
      attempts++;
      throw reset();
    },
    (warning) => warnings.push(warning),
  );

  assert.equal(attempts, 1, "raw-source helper owns the configured network retries");
  assert.deepEqual(candidates, [
    { routetype: "D", company: "5" },
    { routetype: "D", company: "7" },
    { routetype: "M", company: "5" },
    { routetype: "M", company: "7" },
    { routetype: "P", company: "5" },
    { routetype: "P", company: "7" },
    { routetype: "S", company: "5" },
    { routetype: "S", company: "7" },
    { routetype: "T", company: "7" },
    { routetype: "E", company: "5" },
  ]);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].action, "enumerated route-type combinations");
  assert.match(warnings[0].reason, /ECONNRESET/);
});

test("Citybus search keeps known and discovered pages without speculative extra probes", async () => {
  const candidates = await ctbPatternPages(
    "A1",
    [{ routetype: "D", company: "5" }],
    async () => `<a href="?routenumber=A1&routetype=M&company=7">A1</a>`,
  );
  assert.deepEqual(candidates, [
    { routetype: "D", company: "5" },
    { routetype: "M", company: "7" },
  ]);
});

test("Citybus search with no matching rows uses the documented candidate fallback", async () => {
  const candidates = await ctbPatternPages("A1", [], async () => "<html>no matches</html>");
  assert.equal(candidates.length, 10);
  assert.deepEqual(candidates[0], { routetype: "D", company: "5" });
  assert.deepEqual(candidates.at(-1), { routetype: "E", company: "5" });
});

test("permanent Citybus search refusals are not hidden by route enumeration", async () => {
  await assert.rejects(
    ctbPatternPages("962X", [], async () => {
      throw new Error("HTTP 403 from upstream");
    }),
    /HTTP 403/,
  );
});
