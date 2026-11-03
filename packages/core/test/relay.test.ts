import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The relay contract.
 *
 * These functions are shared by the Worker and the dev middleware, so a change here changes
 * production behaviour — which is exactly why the rules are pinned rather than described.
 */
import {
  CTB_MAX_ROUTES,
  ctbEtaUrl,
  ctbStopEtaQuery,
  pool,
  relayTarget,
  UPSTREAM_HOSTS,
} from "../src/relay.js";

test("the allowlist is the three feeds the adapters read, and nothing else", () => {
  assert.deepEqual([...UPSTREAM_HOSTS], [
    "data.etabus.gov.hk",
    "rt.data.gov.hk",
    "data.etagmb.gov.hk",
  ]);
});

test("a relay target must be https on an allowlisted host", () => {
  const ok = relayTarget("https://data.etabus.gov.hk/v1/transport/kmb/stop/1");
  assert.ok("upstream" in ok);
  assert.equal(ok.upstream.hostname, "data.etabus.gov.hk");

  assert.deepEqual(relayTarget(null), { error: "missing_url" });
  assert.deepEqual(relayTarget(""), { error: "missing_url" });
  assert.deepEqual(relayTarget("not a url"), { error: "invalid_url" });
  assert.deepEqual(relayTarget("http://data.etabus.gov.hk/v1"), { error: "host_not_allowed" });
  assert.deepEqual(relayTarget("https://example.com/x"), { error: "host_not_allowed" });
  // A subdomain is a different host: the allowlist is exact, not a suffix match.
  assert.deepEqual(relayTarget("https://evil.data.etabus.gov.hk/v1"), { error: "host_not_allowed" });
});

test("the query string of a relayed URL survives", () => {
  const target = relayTarget("https://rt.data.gov.hk/v2/transport/citybus/route/CTB/6?x=1");
  assert.ok("upstream" in target);
  assert.equal(target.upstream.search, "?x=1");
});

test("a stop-eta request needs six-digit stop and at least one route", () => {
  const good = ctbStopEtaQuery(new URLSearchParams("stop=001145&routes=1,%2011,,"));
  assert.deepEqual(good, { stop: "001145", routes: ["1", "11"] });

  assert.deepEqual(ctbStopEtaQuery(new URLSearchParams("routes=1")), { error: "bad_stop" });
  assert.deepEqual(ctbStopEtaQuery(new URLSearchParams("stop=1145&routes=1")), { error: "bad_stop" });
  assert.deepEqual(ctbStopEtaQuery(new URLSearchParams("stop=001145")), { error: "no_routes" });
  assert.deepEqual(ctbStopEtaQuery(new URLSearchParams("stop=001145&routes=,,")), { error: "no_routes" });
});

test("a route list longer than the cap is cut, not refused", () => {
  const routes = Array.from({ length: CTB_MAX_ROUTES + 10 }, (_, i) => String(100 + i)).join(",");
  const parsed = ctbStopEtaQuery(new URLSearchParams(`stop=001145&routes=${routes}`));
  assert.ok("routes" in parsed);
  assert.equal(parsed.routes.length, CTB_MAX_ROUTES);
});

test("the upstream ETA URL escapes the route but not the stop", () => {
  assert.equal(ctbEtaUrl("001145", "6X"), "https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/001145/6X");
  assert.equal(ctbEtaUrl("001145", "A/B"), "https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/001145/A%2FB");
});

test("the pool never exceeds its limit, runs every item, and survives a failure", async () => {
  let inFlight = 0;
  let peak = 0;
  const seen: number[] = [];

  await pool([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlight -= 1;
    seen.push(item);
  });

  assert.equal(peak, 3);
  assert.equal(seen.length, 7);
  assert.deepEqual([...seen].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);

  // A rejected task must not leave the pool hanging: this is what a dead route looks like.
  await assert.rejects(
    pool([1, 2], 2, async (item) => {
      if (item === 1) throw new Error("boom");
    }),
  );
});
