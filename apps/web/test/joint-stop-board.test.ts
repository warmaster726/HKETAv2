import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPoleEvidence, clusterForStop, stopPoleQueries, type StopInfo } from "@hkbus/core";
import * as api from "../src/api.js";
import { fetchPoleLines, scopedStopLines } from "../src/data/lines.js";
import type { StopIndex } from "../src/data/stopIndex.js";
import { LanguageProvider } from "../src/i18n.js";
import { StopLineRow } from "../src/views/StopDetailView.js";

const name = (en: string) => ({ en, tc: en, sc: null });
const eta = "2026-11-01T20:05:00+08:00";
const generated = "2026-11-01T20:00:00+08:00";

function directory(): StopIndex {
  const stops: StopInfo[] = (["KMB", "CTB"] as const).flatMap((operator, company) =>
    ["Origin", "Test Street", "Destination"].map((label, call) => ({
      operator,
      stopId: `${operator}-${call}`,
      name: name(label),
      lat: 22.3 + call * 0.001,
      lng: 114.17 + company * 0.00001,
    })),
  );
  const evidence = buildPoleEvidence(stops, [
    { operator: "KMB", code: "101", direction: "O", stops: ["KMB-0", "KMB-1", "KMB-2"] },
    { operator: "CTB", code: "101", direction: "I", stops: ["CTB-0", "CTB-1", "CTB-2"] },
  ]);
  for (const stop of stops) stop.pole = evidence.get(`${stop.operator}:${stop.stopId}`);
  return {
    generatedAt: generated,
    counts: {},
    stops,
    byKey: new Map(stops.map((s) => [`${s.operator}:${s.stopId}`, s])),
    ctbStopRoutes: { "CTB-1": [{ route: "101", dir: "I" }] },
    ctbByRoute: new Map([
      [
        "101",
        { code: "101", orig: ["Destination", "Destination", ""], dest: ["Origin", "Origin", ""] },
      ],
    ]),
    gmbRoutes: [],
    gmbByKey: new Map(),
    nlbStopRoutes: {},
    nlbByRouteId: new Map(),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("verified joint stop board with only the other company operating", () => {
  it.each([
    { opened: "KMB" as const, fails: false },
    { opened: "KMB" as const, fails: true },
    { opened: "CTB" as const, fails: false },
    { opened: "CTB" as const, fails: true },
  ])(
    "renders partner departures from the published query plan: $opened, own failure=$fails",
    async ({ opened, fails }) => {
      const index = directory();
      vi.spyOn(api, "getJson").mockImplementation(async (url) => {
        const operator = url.includes("etabus.gov.hk") ? "KMB" : "CTB";
        if (operator === opened && fails) throw new Error("Own feed unavailable");
        const data =
          operator === opened
            ? []
            : [
                {
                  co: operator,
                  stop: `${operator}-1`,
                  route: "101",
                  dir: operator === "KMB" ? "O" : "I",
                  service_type: 1,
                  seq: 2,
                  eta_seq: 1,
                  eta,
                  dest_en: "Destination",
                  dest_tc: "Destination",
                },
              ];
        return { type: "ETA", version: "2.0", generated_timestamp: generated, data };
      });
      const stop = index.byKey.get(`${opened}:${opened}-1`)!;
      const plan = stopPoleQueries(clusterForStop(index.stops, stop)!, index.stops);
      expect(plan).toHaveLength(2);
      expect(plan.find((q) => !q.own)?.jointKeys).toEqual(["101:O"]);
      const answers = await Promise.all(plan.map((q) => fetchPoleLines(q.pole, index)));
      const rows = scopedStopLines(plan, answers);
      expect(rows).toHaveLength(1);
      expect(
        rows[0]!.arrivals
          .filter((a) => a.etaIso)
          .map((a) => [a.service.operator, a.stop.stopId, a.etaIso]),
      ).toEqual([[opened === "KMB" ? "CTB" : "KMB", opened === "KMB" ? "CTB-1" : "KMB-1", eta]]);
      for (const expanded of [false, true]) {
        const html = renderToStaticMarkup(
          createElement(
            LanguageProvider,
            null,
            createElement(StopLineRow, {
              line: rows[0]!,
              stopOperator: opened,
              now: Date.parse(generated),
              expanded,
              pinned: false,
              alternate: null,
              patternAt: () => null,
              onToggle: () => {},
              onPin: () => {},
              onTraceDeparture: () => {},
            }),
          ),
        );
        expect(html).toContain("20:05");
        if (!expanded) expect(html).not.toContain("No prediction");
        else expect(html).toContain("Follow this departure down the route");
      }
    },
  );
});
