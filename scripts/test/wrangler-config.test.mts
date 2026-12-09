import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * The deployment configuration is code.
 *
 * `wrangler.jsonc` decides what the deployed Worker actually receives, and two of its settings
 * have already caused a silent outage class:
 *
 *   - Wrangler treats the file as the source of truth for plain vars and deletes every dashboard
 *     var it does not find here. `keep_vars` was added after a deploy from `main` removed the
 *     dashboard copy of `GITHUB_REPOSITORY`, which stops the Citybus pattern schedule.
 *   - An enabled KV binding with an unresolved id makes `wrangler deploy` fail outright, which
 *     blocks Workers Builds. The production reference-data namespace id is therefore pinned here.
 *
 * These assertions are about the committed file, so a future edit that reintroduces either
 * failure fails `npm test` instead of the deploy.
 */

interface WranglerConfig {
  name: string;
  main: string;
  assets: { binding: string; run_worker_first: boolean };
  cache: { enabled: boolean };
  keep_vars: boolean;
  vars?: Record<string, string>;
  kv_namespaces?: Array<{ binding: string; id: string }>;
  r2_buckets?: unknown;
  r2_dev_domain?: unknown;
  unsafe?: unknown;
  ratelimits?: Array<{
    name: string;
    namespace_id: string;
    simple?: { limit: number; period: number };
  }>;
  triggers?: { crons?: string[] };
}

const raw = readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8");

/** Strip `//` line comments, respecting string literals, so the file can be parsed as JSON. */
function parseJsonc(text: string): WranglerConfig {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    out += char;
  }
  // JSONC permits trailing commas; strip only commas outside strings that precede a closer.
  let json = "";
  inString = false;
  escaped = false;
  for (let i = 0; i < out.length; i += 1) {
    const char = out[i];
    if (inString) {
      json += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      json += char;
      continue;
    }
    if (char === ",") {
      let next = i + 1;
      while (next < out.length && /\s/.test(out[next] ?? "")) next += 1;
      if (out[next] === "}" || out[next] === "]") continue;
    }
    json += char;
  }
  return JSON.parse(json) as WranglerConfig;
}

const config = parseJsonc(raw);

test("the configuration parses and keeps the documented deploy entry point", () => {
  assert.equal(config.name, "hketa");
  assert.equal(config.main, "workers/api/src/index.ts");
  assert.equal(config.assets.binding, "ASSETS");
  // The Hong Kong gate depends on every request reaching the Worker first.
  assert.equal(config.assets.run_worker_first, true);
  assert.equal(config.cache.enabled, false);
});

test("keep_vars is enabled so a deploy cannot delete dashboard variables", () => {
  // Without this, `npx wrangler deploy` deletes any plain var it does not find in this file.
  // `GITHUB_REPOSITORY` is set in the dashboard, so a deploy would silently stop the schedule.
  assert.equal(config.keep_vars, true);
});

test("dispatch variables are pinned without a redundant Citybus workflow filename", () => {
  assert.equal(config.vars?.GITHUB_REPOSITORY, "warmaster726/HKETAv2");
  assert.equal(Object.hasOwn(config.vars ?? {}, "GITHUB_WORKFLOW_FILE"), false);
  assert.equal(config.vars?.GITHUB_WORKFLOW_REF, "main");
  // The token is a dashboard secret. A committed value would be published to every reader.
  assert.equal(Object.hasOwn(config.vars ?? {}, "GITHUB_DISPATCH_TOKEN"), false);
  assert.doesNotMatch(raw, /GITHUB_DISPATCH_TOKEN\s*:/);
  assert.doesNotMatch(raw, /github_pat_|ghp_[A-Za-z0-9]{20,}/);
});

test("reference snapshots use the configured private KV namespace and no R2 bucket", () => {
  const namespaces = config.kv_namespaces ?? [];
  const reference = namespaces.find((binding) => binding.binding === "REFERENCE_DATA");
  assert.ok(reference, "REFERENCE_DATA KV binding must exist");
  assert.equal(reference.id, "68a88d6990b54e7a9d659d4a29aab273");
  assert.match(reference.id, /^[0-9a-f]{32}$/);
  assert.equal(config.r2_buckets, undefined);
  assert.equal(config.r2_dev_domain, undefined);
});

test("the relay abuse backstop is a rate-limit binding, generous enough for carrier NAT", () => {
  // The Worker reads env.API_RATE_LIMITER and fails open without it; this asserts the
  // deployed configuration actually provides it, with the reviewed shape.
  assert.equal(
    config.unsafe,
    undefined,
    "rate limiting must not require experimental unsafe bindings",
  );
  const bindings = config.ratelimits ?? [];
  const limiter = bindings.find((binding) => binding.name === "API_RATE_LIMITER");
  assert.ok(limiter, "API_RATE_LIMITER binding must exist");
  assert.equal(limiter.namespace_id, "1001");
  assert.deepEqual(limiter.simple, { limit: 600, period: 60 });
  // The Workers rate-limiting API only accepts these two periods.
  assert.ok([10, 60].includes(limiter.simple?.period ?? 0));
  // A per-user quota would lock out riders behind carrier NAT; this is a scraper backstop.
  assert.ok(
    (limiter.simple?.limit ?? 0) >= 300,
    "limit must stay generous for shared carrier addresses",
  );
});

test("the Worker is the only clock, and its cron list matches the routing table", () => {
  // Every standing cadence lives here. The tabular check — each expression is routed by name,
  // the day gates, and the dispatch inputs — is `scripts/test/scheduled-jobs.test.mts`; this
  // assertion is the cheap guard that the deployed config was not edited on its own.
  assert.deepEqual(config.triggers?.crons, ["0 * * * *", "5,45 1,2 * * SUN,MON"]);
  const worker = readFileSync(new URL("../../workers/api/src/index.ts", import.meta.url), "utf8");
  // Routing is data, not a chain of string comparisons: the handler asks the table.
  assert.match(worker, /scheduledJobs\(controller\.cron/);
  assert.doesNotMatch(worker, /controller\.cron\s*!==/);
});

test("the reference-data KV id is concrete and the configuration has no unresolved namespace placeholders", () => {
  const namespaces = config.kv_namespaces ?? [];
  assert.equal(namespaces.length, 1);
  assert.equal(namespaces[0]!.binding, "REFERENCE_DATA");
  assert.match(namespaces[0]!.id, /^[0-9a-f]{32}$/, "KV namespace id must be a real 32-hex id");
  assert.doesNotMatch(raw, /REPLACE_WITH_/);
});

test("the file does not point the second source of truth at a branch", () => {
  // GITHUB_WORKFLOW_REF is pinned to main. A branch name here would ship a testing setting to
  // production; testing a branch is a dashboard-only override.
  assert.equal(config.vars?.GITHUB_WORKFLOW_REF, "main");
});
