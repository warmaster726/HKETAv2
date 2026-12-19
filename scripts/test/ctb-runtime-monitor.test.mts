import assert from "node:assert/strict";
import test from "node:test";
import {
  CTB_RUNTIME_SCAN_TIMEOUT_MS,
  runCtbRuntimeDuplicateMonitor,
} from "../../workers/api/src/ctbRuntimeMonitor.ts";
import { summarizeCtbUnresolvedPatterns } from "../lib/ctb-unresolved-summary.mts";

const index = {
  generatedAt: "2026-11-10T05:00:00Z",
  routes: [
    {
      o: "CTB",
      code: "TEST",
      dir: "O",
      orig: ["Origin", "Origin", "Origin"],
      dest: ["Terminal", "Terminal", "Terminal"],
      stops: ["S", "P", "T"],
    },
    {
      o: "CTB",
      code: "TEST",
      dir: "O",
      v: 1,
      orig: ["Origin", "Origin", "Origin"],
      dest: ["Terminal", "Terminal", "Terminal"],
      stops: ["Q", "S", "P", "T"],
    },
  ],
};

function envWith(routes = index.routes) {
  return {
    ASSETS: {
      fetch: async (request: Request) => {
        assert.equal(new URL(request.url).pathname, "/data/routes.index.json");
        return new Response(JSON.stringify({ ...index, routes }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
  };
}

function etaRow(stop: string, seq: number, etaSeq: number) {
  return {
    co: "CTB",
    route: "TEST",
    dir: "O",
    stop,
    seq,
    eta_seq: etaSeq,
    eta: "2026-11-10T06:30:00+08:00",
    data_timestamp: "2026-11-10T06:00:00+08:00",
    dest_en: "Terminal",
    dest_tc: "Terminal",
    dest_sc: "Terminal",
    rmk_en: "",
    rmk_tc: "",
    rmk_sc: "",
  };
}

function payload(data: unknown[]) {
  return {
    type: "ETA",
    version: "2.0",
    generated_timestamp: "2026-11-10T06:00:00+08:00",
    data,
  };
}

test("Worker monitor fetches actual Citybus stop/route ETAs and resolves their combined rows", async () => {
  const urls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    const stop = new URL(url).pathname.split("/").at(-2)!;
    return new Response(
      JSON.stringify(payload(stop === "S" ? [etaRow("S", 1, 1), etaRow("S", 2, 2)] : [])),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  let clock = Date.parse("2026-11-10T06:00:00Z");
  const report = await runCtbRuntimeDuplicateMonitor(envWith(), fetcher, () => (clock += 1000), {
    shard: 0,
    shards: 1,
  });

  assert.equal(report.status, "complete");
  assert.equal(report.shard, 0);
  assert.equal(report.shards, 1);
  assert.equal(report.availableBounds, 1);
  assert.equal(report.targetBounds, 1);
  assert.equal(report.targetStopRouteQueries, 3);
  assert.deepEqual(report.etaQueries, { succeeded: 3, failed: 0, empty: 2, skipped: 0 });
  assert.equal(report.returnedEtaRows, 2);
  assert.equal(report.timedEtaRows, 2);
  assert.equal(report.unresolvedDuplicateCount, 1);
  assert.equal(report.events[0]!.resolutionStatus, "ambiguous");
  assert.deepEqual(
    report.events[0]!.observations.map((row) => row.seq),
    [1, 2],
  );
  assert.equal(urls.length, 3);
  assert.ok(urls.every((url) => url.includes("/eta/CTB/")));
  assert.ok(urls.every((url) => !url.includes("route-stop")));

  const summary = summarizeCtbUnresolvedPatterns(report);
  assert.match(summary, /shard 0\/1 \(zero-based\)/);
  assert.match(summary, /Single rows are excluded/);
  assert.match(summary, /`seq` and destination are retained and evaluated together/);
  assert.match(summary, /no catalogue variant is copied into the feed/);
});

test("a malformed upstream row makes the shard partial instead of a complete zero-finding scan", async () => {
  const fetcher: typeof fetch = async (input) => {
    const stop = new URL(String(input)).pathname.split("/").at(-2)!;
    return new Response(
      JSON.stringify(payload(stop === "S" ? [{ co: "CTB", route: "TEST" }] : [])),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  let clock = 0;
  const report = await runCtbRuntimeDuplicateMonitor(envWith(), fetcher, () => (clock += 1000));
  assert.equal(report.status, "partial");
  assert.equal(report.etaQueries.succeeded, 2);
  assert.equal(report.etaQueries.failed, 1);
  assert.equal(report.unresolvedDuplicateCount, 0);
  assert.equal(report.failures.length, 1);
  assert.match(report.failures[0]!, /eta TEST\/S\/O/);
});

test("missing catalogue call evidence is an explicit coverage limit", async () => {
  const routes = [{ ...index.routes[0]!, stops: undefined }, index.routes[1]!];
  let called = false;
  const report = await runCtbRuntimeDuplicateMonitor(
    envWith(routes),
    async () => {
      called = true;
      return new Response(JSON.stringify(payload([])), { status: 200 });
    },
    () => 0,
  );
  assert.equal(called, false);
  assert.equal(report.status, "partial");
  assert.equal(report.targetStopRouteQueries, 0);
  assert.equal(report.coverageLimits.length, 1);
  assert.match(report.failures[0]!, /no published call list/);
});

test("disjoint pattern calls are reported out of scope without failing the shard", async () => {
  const routes = [
    { ...index.routes[0]!, stops: ["A", "B"] },
    { ...index.routes[1]!, stops: ["C", "D"] },
  ];
  let called = false;
  const report = await runCtbRuntimeDuplicateMonitor(
    envWith(routes),
    async () => {
      called = true;
      return new Response(JSON.stringify(payload([])), { status: 200 });
    },
    () => 0,
  );
  assert.equal(called, false);
  assert.equal(report.status, "complete");
  assert.deepEqual(report.failures, []);
  assert.equal(report.coverageLimits[0]!.status, "out-of-scope");
});

test("the scan deadline returns a partial report with explicit skipped queries", async () => {
  let clock = 0;
  let called = false;
  const report = await runCtbRuntimeDuplicateMonitor(
    envWith(),
    async () => {
      called = true;
      return new Response(JSON.stringify(payload([])), { status: 200 });
    },
    () => (clock += CTB_RUNTIME_SCAN_TIMEOUT_MS + 1),
  );
  assert.equal(called, false);
  assert.equal(report.status, "partial");
  assert.deepEqual(report.etaQueries, { succeeded: 0, failed: 3, empty: 0, skipped: 3 });
  assert.equal(report.failures.length, 3);
  assert.ok(report.failures.every((failure) => failure.includes("deadline exceeded")));
});
