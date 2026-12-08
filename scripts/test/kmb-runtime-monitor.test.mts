import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runKmbRuntimeDuplicateMonitor,
  notifyKmbRuntimeMonitor,
  type KmbRuntimeMonitorReport,
} from "../../workers/api/src/kmbRuntimeMonitor.ts";

const profile = (serviceType: number, startSeconds: number) => ({
  source: "td-pt-headway-gtfs" as const,
  revisionDate: "2026-11-18",
  routeId: `gtfs-${serviceType}`,
  directionId: "0",
  origin: { operator: "KMB" as const, stopId: "S", sequence: 1 },
  calls: [
    { sequence: 1, stopId: "S" },
    { sequence: 2, stopId: "T" },
  ],
  terminalSequence: 2,
  toleranceSeconds: 0,
  services: [
    {
      serviceId: `weekdays-${serviceType}`,
      days: [1, 2, 3, 4, 5],
      startDate: "20260101",
      endDate: "20271231",
      windows: [
        {
          startSeconds,
          endSeconds: startSeconds + 3600,
          headwaySeconds: 900,
          journeyDurationSeconds: 600,
        },
      ],
      maxJourneyDurationSeconds: 600,
    },
  ],
});
const index = {
  generatedAt: "2026-11-29T15:00:00Z",
  routes: [1, 2].map((serviceType) => ({
    o: "KMB",
    code: "TEST",
    dir: "O",
    st: serviceType,
    orig: ["Origin", "起點", "起点"],
    dest: ["Terminal", "終點", "终点"],
    stops: ["S", "T"],
    gtfs: profile(serviceType, 6 * 3600),
  })),
};
const row = (serviceType: number) => ({
  co: "KMB",
  route: "TEST",
  dir: "O",
  service_type: serviceType,
  seq: 1,
  eta_seq: 1,
  eta: "2026-11-30T06:30:00+08:00",
  data_timestamp: "2026-11-30T06:00:00+08:00",
  dest_en: "Terminal",
  dest_tc: "終點",
  dest_sc: "终点",
  rmk_en: "",
  rmk_tc: "",
  rmk_sc: "",
});

test("Worker monitor runs the production resolver over fetched duplicate KMB route ETAs", async () => {
  const env = {
    ASSETS: {
      fetch: async (request: Request) => {
        assert.equal(new URL(request.url).pathname, "/data/routes.index.json");
        return new Response(JSON.stringify(index), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
  };
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    const type = Number(url.pathname.split("/").at(-1));
    return new Response(
      JSON.stringify({
        type: "KMBETA",
        version: "1.0",
        generated_timestamp: "2026-11-30T06:00:00+08:00",
        data: [row(type)],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  let clock = 0;
  const report = await runKmbRuntimeDuplicateMonitor(env, fetcher, () => (clock += 1000));
  assert.equal(report.status, "complete");
  assert.equal(report.targetRouteTypes, 2);
  assert.equal(report.routeEtaQueries.succeeded, 2);
  assert.equal(report.routeStopFallbackQueries.succeeded, 0);
  assert.equal(report.unresolvedDuplicateCount, 1);
  assert.equal(report.gtfsOverlapCount, 1);
  assert.equal(report.events[0]!.resolutionStatus, "ambiguous");
  assert.deepEqual(report.events[0]!.observedServiceTypes, [1, 2]);
});

test("monitor notification posts only for findings or incomplete scans and requires HTTPS", async () => {
  let called = 0;
  const clean = { status: "complete", unresolvedDuplicateCount: 0 } as KmbRuntimeMonitorReport;
  await notifyKmbRuntimeMonitor(clean, "https://hooks.example/test", async () => {
    called++;
    return new Response(null, { status: 200 });
  });
  assert.equal(called, 0);
  await assert.rejects(
    () => notifyKmbRuntimeMonitor({ ...clean, status: "partial" }, "http://hooks.example/test"),
    /HTTPS/,
  );
  await notifyKmbRuntimeMonitor(
    { ...clean, status: "partial" },
    "https://hooks.example/test",
    async () => {
      called++;
      return new Response(null, { status: 202 });
    },
  );
  assert.equal(called, 1);
});
