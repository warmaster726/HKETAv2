import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  expandRouteRow,
  parseKmbStopEta,
  parseCtbStopEta,
  parseGmbStopEta,
  parseNlbStopEta,
  patternSeqIndex,
  resolveDeparture,
  arrivalServiceTypes,
  type Arrival,
  type RawRouteRow,
} from "@hkbus/core";
import { buildLines, dropCopies, onePerTime } from "@hkbus/domain";
import { markArrivalOnly, presentArrivals, scopedStopLines } from "../src/data/lines.js";
import { entryForDeparture, departurePredictionWindow } from "../src/data/departure.js";
import { savedLineState } from "../src/data/savedLines.js";
import { gmbResolver, nlbJourneysAt, type StopIndex } from "../src/data/stopIndex.js";
import { lineMarks } from "../src/lineLabels.js";
import { StopLineRow } from "../src/views/StopDetailView.js";
import { LanguageProvider } from "../src/i18n.js";
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const routes = read("../../../data/routes.index.json").routes.map((r: RawRouteRow) =>
  expandRouteRow(r),
);
const rawIndex = read("../../../data/stops.index.json");
const index = {
  ...rawIndex,
  gmbByKey: new Map(rawIndex.gmbRoutes.map((r: any) => [`${r.routeId}:${r.routeSeq}`, r])),
  nlbByRouteId: new Map(rawIndex.nlbJourneys.map((r: any) => [r.routeId, r])),
} as StopIndex;
const samples = read("../../../packages/core/test/fixtures/journey-evidence.json").samples;
const sample = (name: string) => samples.find((s: { case: string }) => s.case === name).payload;
const kmb = (name: string, id: string) => parseKmbStopEta(sample(name), id);
const ctb = (name: string, id: string, code: string) => parseCtbStopEta(sample(name), id, code);
function board(arrivals: Arrival[]) {
  const stop = arrivals[0]!.stop;
  return scopedStopLines(
    [{ pole: stop, own: true, jointKeys: [] }],
    [buildLines({ departures: arrivals })],
    undefined,
    routes,
  );
}

describe("official-response journey and call evidence", () => {
  it("80 resolves a unique fit for copied origin ETAs while retaining every native observation", () => {
    const parsed = kmb("KMB80 copied", "17F010FBF594E572");
    const lines = board(parsed);
    const line = lines[0]!;
    const bus = line.arrivals[0]!;
    expect(line.arrivals).toHaveLength(3);
    expect(bus.alternatives?.length).toBeGreaterThan(1);
    expect(bus.journeyAmbiguous).toBe(true);
    expect(bus.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "td-gtfs",
      entry: { serviceType: 1 },
      gtfsEvidence: { recommended: { serviceType: 1 } },
    });
    expect(resolveDeparture(bus, routes).status).toBe("resolved");
    expect(arrivalServiceTypes(line.arrivals)).toEqual([1, 2]);
    expect(entryForDeparture(bus, routes, null)?.serviceType).toBe(1);
    expect(dropCopies(line.arrivals)).toEqual(line.arrivals);
  });
  it("resolves an R8 copied origin ETA from mapped GTFS candidates while retaining an unmapped KMB type", () => {
    const etaIso = "2026-12-01T15:00:00+08:00";
    const arrivals = [1, 2, 3].map((serviceType) => ({
      service: {
        kind: "kmb" as const,
        operator: "KMB" as const,
        route: "R8",
        direction: "O" as const,
        serviceType,
      },
      stop: { operator: "KMB" as const, stopId: "E0A5FA73176D78A8" },
      seq: 1,
      etaSeq: 1,
      etaIso,
      destination: { en: "Lantau Link BBI (Circular)", tc: "青嶼幹線轉車站(循環線)", sc: null },
      remark: { en: "Scheduled Bus", tc: "原定班次", sc: null },
      state: "scheduled" as const,
      dataTimestamp: "2026-12-01T14:44:48+08:00",
    }));
    const line = board(arrivals)[0]!;
    const bus = line.arrivals.find((row) => row.etaIso === etaIso)!;
    expect(
      bus.alternatives?.map((row) => (row.service.kind === "kmb" ? row.service.serviceType : null)),
    ).toEqual([1, 2, 3]);
    expect(bus.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "td-gtfs",
      entry: { serviceType: 2 },
      candidates: [{ serviceType: 1 }, { serviceType: 2 }, { serviceType: 3 }],
      gtfsEvidence: { recommended: { serviceType: 2 }, unmapped: [{ serviceType: 3 }] },
    });
    expect(entryForDeparture(bus, routes, null)?.serviceType).toBe(2);
    const presented = presentArrivals(line.arrivals, routes);
    const presentedBus = presented.find((row) => row.etaIso === etaIso)!;
    expect(
      presentedBus.alternatives?.map((row) =>
        row.service.kind === "kmb" ? row.service.serviceType : null,
      ),
    ).toEqual([1, 2, 3]);
    expect(presentedBus.resolution?.candidates.map((row) => row.serviceType)).toEqual([1, 2, 3]);
  });
  it("84M preserves different destinations in one direction row instead of dropping the ordinary return under circular type 2", () => {
    const lines = board(kmb("KMB84M Lok Fu", "8569ED53DDB3A570"));
    // One direction, two patterns, two termini: a single row whose departures keep every
    // destination the feed announced. Copy reconciliation must still not fold the type-3
    // return into the type-2 circular pattern merely because their times coincide.
    expect(lines).toHaveLength(1);
    const row = lines[0]!;
    expect(row.arrivals.some((a) => a.service.kind === "kmb" && a.service.serviceType === 3)).toBe(
      true,
    );
    expect(new Set(row.arrivals.map((a) => a.destination.en))).toEqual(
      new Set(["LOK FU, KWONG YUEN & CHEVALIER GARDEN", "CHEVALIER GARDEN"]),
    );
    expect(row.destination?.en).toBe("LOK FU, KWONG YUEN & CHEVALIER GARDEN");
    expect(
      lineMarks(row)
        .departures.flat()
        .some((m) => m.special),
    ).toBe(true);
  });
  it("84M distinguishes the starting and final calls, even when the terminal ID repeats", () => {
    const lines = board(kmb("KMB84M repeated", "36D7B643B6B5680A"));
    const buses = lines.flatMap((l) => l.arrivals);
    // At this time the circular type-2 terminal reports the same ETA as type 3, but its own
    // timetable window is outside service. The retained type-3 call is the true final arrival.
    expect(buses.filter((a) => a.seq === 18).every((a) => a.arrivalOnly)).toBe(true);
    expect(buses.filter((a) => a.seq === 1).every((a) => !a.arrivalOnly)).toBe(true);
    expect(buses.filter((a) => a.seq === 18).length).toBeGreaterThan(0);
    expect(onePerTime(buses).filter((a) => a.seq === 18)).toHaveLength(
      buses.filter((a) => a.seq === 18).length,
    );
  });
  it("969 uses published sequence to select the same native journey for labels and following", () => {
    const parsed = ctb("CTB969 shared", "001992", "969");
    const bus = parsed[0]!;
    expect(resolveDeparture(bus, routes).entry?.variant).toBeUndefined();
    expect(resolveDeparture(bus, routes).status).toBe("resolved");
    for (const [seq, variant] of [
      [4, 1],
      [16, 2],
    ] as const) {
      const test = { ...bus, seq }; // Controlled counterfactual using published catalogue call positions.
      expect(resolveDeparture(test, routes).entry?.variant).toBe(variant);
      expect(entryForDeparture(test, routes, null)?.variant).toBe(variant);
    }
  });
  it("12A resolves the final occurrence natively and uses a unique supported schedule fit at the shared start", () => {
    const parsed = ctb("CTB12A repeated", "001157", "12A");
    const lines = board(parsed);
    const final = lines.flatMap((l) => l.arrivals).find((a) => a.seq === 12)!;
    expect(final.arrivalOnly).toBe(true);
    expect(final.resolution?.entry?.variant).toBe(2);
    expect(
      patternSeqIndex(routes)({ operator: "CTB", route: "12A", direction: "O" }, "001157", 12)
        ?.entry.variant,
    ).toBe(2);
    expect(entryForDeparture(final, routes, null)?.variant).toBe(2);
    const start = resolveDeparture(
      parsed.find((a) => a.seq === 1)!,
      routes,
    );
    expect(start.status).toBe("resolved");
    expect(start.resolutionSource).toBe("td-gtfs");
    expect(start.candidates.map((entry) => entry.variant)).toEqual([undefined, 1, 2]);
    expect(start.entry?.variant).toBeUndefined();
    expect(start.gtfsEvidence).toMatchObject({
      status: "mixed",
      basis: "origin-window",
      candidateCount: 3,
      evaluatedCount: 3,
      recommended: start.entry,
    });
  });
  it("103 equal timestamps do not collapse consecutive poles or cross the selected-call window", () => {
    const a = ctb("CTB103 call1", "001115", "103").filter(
      (a) => a.service.kind === "ctb" && a.service.direction === "O",
    );
    const b = ctb("CTB103 call2", "001111", "103");
    expect(a.map((a) => a.etaIso)).toEqual(b.map((a) => a.etaIso));
    expect(onePerTime([...a, ...b])).toHaveLength(6);
    expect(
      departurePredictionWindow(a[0]!, [{ ...a[0]!, etaIso: "2026-11-10T10:40:00+08:00" }, ...b]),
    ).toEqual([Date.parse("2026-11-10T10:40:00+08:00")]);
  });
  it("NLB11 retains all same-destination journeys without asserting that baseline routeId 14 is the actual bus", () => {
    const journeys = nlbJourneysAt(index, "240");
    const parsed = parseNlbStopEta(sample("NLB11 shared"), "240", journeys, [...journeys.keys()], {
      includeArrivalOnly: true,
    });
    const bus = parsed.find((a) => a.etaIso)!;
    const result = resolveDeparture(bus, routes);
    expect(result.status).toBe("ambiguous");
    expect(result.candidates.map((c) => c.routeId).sort()).toEqual([14, 17, 18]);
    expect(bus.state).toBe("scheduled");
    expect(entryForDeparture(bus, routes, null)).toBeNull();
    expect(parsed.every((a) => a.remark === null)).toBe(true);
  });
  it("GMB621 retains separate intermediate visits to the hospital and separate prediction windows", () => {
    const parsed = parseGmbStopEta(
      sample("GMB621 repeated hospital"),
      "20007365",
      gmbResolver(index),
    ).filter((a) => a.service.kind === "gmb" && a.service.routeId === 2009774);
    const lines = board(parsed);
    const buses = lines.flatMap((l) => l.arrivals);
    expect(new Set(buses.map((a) => a.seq))).toEqual(new Set([12, 22]));
    expect(onePerTime(buses)).toHaveLength(6);
    const first = buses.find((a) => a.seq === 12)!;
    expect(departurePredictionWindow(first, buses)).toEqual(
      parsed
        .filter((a) => a.seq === 12)
        .map((a) => Date.parse(a.etaIso!))
        .sort((a, b) => a - b),
    );
  });
  it("GMB69 marks call43 as arrival-only without marking call1 at the same terminal", () => {
    const parsed = parseGmbStopEta(
      sample("GMB69 repeated terminal"),
      "20003337",
      gmbResolver(index),
    );
    const buses = board(parsed).flatMap((l) => l.arrivals);
    expect(buses.find((a) => a.seq === 43)?.arrivalOnly).toBe(true);
    expect(buses.find((a) => a.seq === 1)?.arrivalOnly).toBe(false);
  });
  it("GMB54 keeps a named busy-hour native journey distinct from the enabled but empty normal journey", () => {
    const parsed = parseGmbStopEta(sample("GMB54 terminal"), "20000284", gmbResolver(index));
    expect(
      parsed
        .filter((a) => a.service.kind === "gmb" && a.service.routeId === 2003636)
        .some((a) => a.etaIso),
    ).toBe(true);
    expect(
      parsed
        .filter((a) => a.service.kind === "gmb" && a.service.routeId === 2003637)
        .some((a) => a.state === "no-signal"),
    ).toBe(true);
    expect(board(parsed)).toHaveLength(2);
  });
  it("107 does not turn an untimed KMB Cycle remark into a partner prediction", () => {
    const buses = ctb("CTB107 shared", "002347", "107");
    const cycle = buses.find((a) => a.remark?.en === "KMB Cycle")!;
    expect(cycle.etaIso).toBe("");
    expect(cycle.service.operator).toBe("CTB");
    expect(buses.filter((a) => a.etaIso)).toHaveLength(2);
  });
  it("saved copied-pattern rows retain candidates after a pattern fit without asserting vehicle identity", () => {
    const line = board(kmb("KMB80 copied", "17F010FBF594E572"))[0]!;
    const copy = line.arrivals
      .flatMap((a) => a.alternatives ?? [a])
      .find((a) => a.service.kind === "kmb" && a.service.serviceType === 2)!;
    const pin = {
      id: "fixture",
      service: copy.service,
      stop: copy.stop,
      destination: copy.destination,
      stopName: copy.destination,
      createdAt: "2026-11-01",
    };
    const state = savedLineState(
      pin,
      {
        data: { lines: [line], failedRoutes: [] },
        isPending: false,
        isError: false,
        failureReason: null,
        error: null,
      },
      true,
    );
    expect(state.line).toBe(line);
    expect(state.line!.arrivals).toHaveLength(3);
    expect(
      state.line!.arrivals.some((a) =>
        (a.alternatives ?? [a]).some(
          (candidate) => candidate.service.kind === "kmb" && candidate.service.serviceType === 2,
        ),
      ),
    ).toBe(true);
    expect(state.line!.arrivals.find((a) => a.etaIso)?.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "td-gtfs",
      entry: { serviceType: 1 },
    });
  });
  it("renders a GTFS-resolved copied pattern as followable while preserving native labels", () => {
    const line = board(kmb("KMB80 copied", "17F010FBF594E572"))[0]!;
    const html = renderToStaticMarkup(
      createElement(
        LanguageProvider,
        null,
        createElement(StopLineRow, {
          line,
          stopOperator: "KMB",
          now: Date.parse(sample("KMB80 copied").generated_timestamp),
          expanded: true,
          pinned: false,
          alternate: null,
          patternAt: patternSeqIndex(routes),
          onToggle: () => {},
          onPin: () => {},
          onTraceDeparture: () => {},
        }),
      ),
    );
    expect(html).not.toContain("Choose a service to follow");
    expect(html).not.toContain("選擇要追蹤的班次");
    const marks = lineMarks(line).departures;
    expect(marks.some((row) => row.some((mark) => mark.special))).toBe(false);
    expect(html.match(/Follow this departure down the route/g) ?? []).toHaveLength(3);
    const returning = board(kmb("KMB84M repeated", "36D7B643B6B5680A")).find((l) =>
      l.arrivals.some((a) => a.seq === 18),
    )!;
    const finalHtml = renderToStaticMarkup(
      createElement(
        LanguageProvider,
        null,
        createElement(StopLineRow, {
          line: returning,
          stopOperator: "KMB",
          now: Date.parse(sample("KMB84M repeated").generated_timestamp),
          expanded: true,
          pinned: false,
          alternate: null,
          patternAt: patternSeqIndex(routes),
          onToggle: () => {},
          onPin: () => {},
          onTraceDeparture: () => {},
        }),
      ),
    );
    expect(finalHtml).toContain("Arrival Only");
  });
});
