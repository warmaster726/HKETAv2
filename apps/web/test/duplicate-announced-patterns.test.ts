// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expandRouteRow,
  parseKmbStopEta,
  patternSeqIndex,
  type Arrival,
  type Pin,
  type RawRouteRow,
  type RouteEntry,
} from "@hkbus/core";
import { buildLines } from "@hkbus/domain";
import { markArrivalOnly, presentArrivals } from "../src/data/lines.js";
import { savedLineState } from "../src/data/savedLines.js";
import { lineMarks } from "../src/lineLabels.js";
import { StopLineRow } from "../src/views/StopDetailView.js";
import { LanguageProvider } from "../src/i18n.js";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const catalogue: RouteEntry[] = read("../../../data/routes.index.json").routes.map(
  (r: RawRouteRow) => expandRouteRow(r),
);
const samples = read("../../../packages/core/test/fixtures/journey-evidence.json").samples;
const sample = (name: string) => samples.find((s: { case: string }) => s.case === name).payload;

const names = (en: string) => ({ en, tc: en, sc: null });
const routes: RouteEntry[] = [
  {
    operator: "KMB",
    code: "DUP",
    direction: "O",
    serviceType: 1,
    origin: names("A"),
    destination: names("Z"),
    stops: ["A", "P", "Z"],
  },
  {
    operator: "KMB",
    code: "DUP",
    direction: "O",
    serviceType: 2,
    origin: names("A"),
    destination: names("Z"),
    stops: ["A", "P", "Z"],
  },
];
const etaIso = "2026-11-10T09:50:00+08:00";
const make = (serviceType: number): Arrival => ({
  service: { kind: "kmb", operator: "KMB", route: "DUP", direction: "O", serviceType },
  stop: { operator: "KMB", stopId: "P" },
  seq: 2,
  etaSeq: 1,
  etaIso,
  destination: names("Z"),
  remark: null,
  state: "live",
  dataTimestamp: null,
});

describe("unresolved duplicate ETA presentation", () => {
  it("restores every announced pattern instead of one ambiguous row", () => {
    const line = markArrivalOnly(
      buildLines({ departures: [make(1), make(2)] }),
      undefined,
      routes,
    )[0]!;
    // The old presentation folded the copies into one row.
    expect(line.arrivals).toHaveLength(1);
    expect(line.arrivals[0]!.resolution?.status).toBe("ambiguous");

    const presented = presentArrivals(line.arrivals, routes);
    expect(presented).toHaveLength(2);
    expect(
      presented.map((arrival) =>
        arrival.service.kind === "kmb" ? arrival.service.serviceType : null,
      ),
    ).toEqual([1, 2]);
    expect(presented.every((arrival) => arrival.announcedPattern === true)).toBe(true);
    // The group's unresolved evidence stays attached, so following cannot pick a pattern.
    expect(presented.every((arrival) => arrival.resolution?.status === "ambiguous")).toBe(true);
    expect(presented.every((arrival) => arrival.alternatives?.length === 2)).toBe(true);

    const marks = lineMarks(
      { service: line.service, stop: line.stop, description: null, arrivals: presented },
      { catalogue: routes, lang: "en" },
    ).departures.map((list) => list.map((mark) => mark.text));
    expect(marks).toEqual([[], ["Special trip"]]);
  });

  it("keeps one entry per actual ETA when the duplicate pattern is resolved", () => {
    const parsed = parseKmbStopEta(sample("KMB80 copied"), "17F010FBF594E572");
    const line = markArrivalOnly(buildLines({ departures: parsed }), undefined, catalogue)[0]!;
    expect(line.arrivals).toHaveLength(3);
    expect(line.arrivals.every((arrival) => arrival.resolution?.status === "resolved")).toBe(true);

    const presented = presentArrivals(line.arrivals, catalogue);
    expect(presented).toHaveLength(3);
    expect(presented.every((arrival) => arrival.announcedPattern === undefined)).toBe(true);
  });

  it("restores each Citybus pattern announced at a shared ETA", () => {
    const ctbRoutes: RouteEntry[] = [
      {
        operator: "CTB",
        code: "C",
        direction: "O",
        origin: names("A"),
        destination: names("B"),
        stops: ["A", "P", "B"],
      },
      {
        operator: "CTB",
        code: "C",
        direction: "O",
        variant: 1,
        origin: names("A"),
        destination: names("B"),
        stops: ["A", "Q", "P", "B"],
      },
    ];
    const at = (seq: number): Arrival => ({
      service: { kind: "ctb", operator: "CTB", route: "C", direction: "O" },
      stop: { operator: "CTB", stopId: "P" },
      seq,
      etaSeq: 1,
      etaIso,
      destination: names("B"),
      remark: null,
      state: "live",
      dataTimestamp: null,
    });
    const line = markArrivalOnly(
      buildLines({ departures: [at(2), at(3)] }),
      undefined,
      ctbRoutes,
    )[0]!;
    const presented = presentArrivals(line.arrivals, ctbRoutes);
    expect(presented).toHaveLength(2);
    expect(presented.map((arrival) => arrival.seq)).toEqual([2, 3]);
    expect(presented.every((arrival) => arrival.announcedPattern === true)).toBe(true);
    const marks = lineMarks(
      { service: line.service, stop: line.stop, description: null, arrivals: presented },
      { catalogue: ctbRoutes, lang: "en" },
    ).departures.map((list) => list.map((mark) => mark.text));
    expect(marks).toEqual([[], ["Alternate route"]]);
  });

  it("does not expand a single NLB record that merely has several possible journeys", () => {
    const nlbRoutes: RouteEntry[] = [
      {
        operator: "NLB",
        code: "11",
        direction: "O",
        routeId: 14,
        origin: names("A"),
        destination: names("B"),
        stops: ["A", "P", "B"],
      },
      {
        operator: "NLB",
        code: "11",
        direction: "O",
        routeId: 17,
        origin: names("A"),
        destination: names("B"),
        stops: ["A", "P", "B"],
      },
    ];
    const base: Arrival = {
      service: { kind: "nlb", operator: "NLB", route: "11", direction: "O", routeId: 14 },
      stop: { operator: "NLB", stopId: "P" },
      seq: 2,
      etaSeq: 1,
      etaIso,
      destination: names("B"),
      remark: null,
      state: "scheduled",
      dataTimestamp: null,
    };
    const shared: Arrival = {
      ...base,
      alternatives: [
        base,
        { ...base, service: { ...base.service, routeId: 17 } as Arrival["service"] },
      ],
      journeyAmbiguous: true,
    };
    const presented = presentArrivals([shared], nlbRoutes);
    expect(presented).toHaveLength(1);
    expect(presented[0]!.announcedPattern).toBeUndefined();
  });

  it("gives the saved board the same unresolved duplicate entries", () => {
    const lines = buildLines({ departures: [make(1), make(2)] });
    const pin: Pin = {
      id: "dup-pin",
      service: make(1).service,
      stop: make(1).stop,
      stopName: names("P"),
      destination: names("Z"),
      createdAt: "2026-11-01",
    };
    const state = savedLineState(
      pin,
      {
        data: { lines, failedRoutes: [] },
        isPending: false,
        isError: false,
        failureReason: null,
        error: null,
      },
      true,
      false,
      routes,
    );
    expect(state.line).not.toBeNull();
    const line = markArrivalOnly([state.line!], undefined, routes)[0]!;
    const presented = presentArrivals(line.arrivals, routes);
    expect(presented).toHaveLength(2);
    expect(presented.every((arrival) => arrival.announcedPattern === true)).toBe(true);
    expect(
      presented.map((arrival) =>
        arrival.service.kind === "kmb" ? arrival.service.serviceType : null,
      ),
    ).toEqual([1, 2]);
  });

  it("renders every announced entry in the expanded stop row without enabling following", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.setItem("hkbus.lang", "en");
    document.body.innerHTML = '<div id="root"></div>';
    const root = createRoot(document.getElementById("root")!);
    const line = markArrivalOnly(
      buildLines({ departures: [make(1), make(2)] }),
      undefined,
      routes,
    )[0]!;
    act(() =>
      root.render(
        createElement(
          LanguageProvider,
          null,
          createElement(StopLineRow, {
            line,
            catalogue: routes,
            stopOperator: "KMB",
            now: Date.parse("2026-11-10T09:45:00+08:00"),
            expanded: true,
            pinned: false,
            alternate: null,
            patternAt: patternSeqIndex(routes),
            onToggle: () => {},
            onPin: () => {},
            onTraceDeparture: () => {},
          }),
        ),
      ),
    );
    try {
      const items = [...document.querySelectorAll("ul.space-y-1\\.5 > li")];
      expect(items).toHaveLength(2);
      expect(items[0]!.textContent).toContain("09:50");
      expect(items[0]!.textContent).not.toContain("Special trip");
      expect(items[1]!.textContent).toContain("09:50");
      expect(items[1]!.textContent).toContain("Special trip");
      expect(document.querySelector('button[aria-label^="Follow this departure"]')).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });
});
