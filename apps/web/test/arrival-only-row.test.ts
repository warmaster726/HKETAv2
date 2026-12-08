import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FareBook, RouteEntry, ServiceRef } from "@hkbus/core";
import { markArrivalOnly, mergePoleLines, type LineGroup } from "../src/data/lines.js";
import * as catalogue from "../src/data/stopIndex.js";
import { LanguageProvider } from "../src/i18n.js";
import { StopLineRow } from "../src/views/StopDetailView.js";

const name = { en: "Destination", tc: "目的地", sc: null };
const service: ServiceRef = {
  kind: "kmb",
  operator: "KMB",
  route: "101",
  direction: "O",
  serviceType: 1,
};
const entry: RouteEntry = {
  operator: "KMB",
  code: "101",
  direction: "O",
  serviceType: 1,
  origin: name,
  destination: name,
  endCall: ["END", false],
};
function row(): LineGroup {
  const arrival = {
    service,
    stop: { operator: "KMB" as const, stopId: "END" },
    etaIso: "2026-11-01T19:05:00+08:00",
    etaSeq: 1,
    seq: 2,
    dataTimestamp: null,
    state: "live" as const,
    destination: name,
    remark: null,
  };
  return {
    key: "test",
    service,
    operator: "KMB",
    stop: arrival.stop,
    arrivals: [arrival],
    destination: name,
    description: null,
    state: "live",
    operators: ["KMB"],
  };
}
const render = (line: LineGroup, expanded: boolean, lang: "en" | "tc" = "en") => {
  vi.stubGlobal("localStorage", { getItem: () => lang });
  return renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(StopLineRow, {
        line,
        expanded,
        stopOperator: "KMB",
        now: Date.parse("2026-11-01T19:00:00+08:00"),
        pinned: false,
        alternate: null,
        patternAt: () => null,
        onToggle: () => {},
        onPin: () => {},
        onTraceDeparture: () => {},
      }),
    ),
  );
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("arrival-only text without hiding rows", () => {
  it.each([true, false])(
    "shows the destination suffix with a published fare=%s and retains the ETA",
    (priced) => {
      const book: FareBook = priced ? { "KMB:101:O": { full: 12.5 } } : {};
      vi.spyOn(catalogue, "stopFareBook").mockReturnValue(book);
      const [line] = markArrivalOnly([row()], book, [entry]);
      for (const expanded of [false, true]) {
        const html = render(line!, expanded);
        expect(html).toMatch(/Destination<\/span><span[^>]*> · Arrival Only<\/span>/);
        expect(html).toContain("5 min");
        expect(html.includes("$12.5")).toBe(priced);
        if (expanded) expect(html).not.toContain("Board here");
      }
    },
  );

  it.each(["KMB", "LWB", "CTB", "NLB", "GMB"] as const)(
    "%s renders Arrival Only in both languages, collapsed and expanded",
    (operator) => {
      const service: ServiceRef =
        operator === "KMB" || operator === "LWB"
          ? { kind: "kmb", operator, route: "1", direction: "O", serviceType: 1 }
          : operator === "CTB"
            ? { kind: "ctb", operator, route: "1", direction: "O" }
            : operator === "NLB"
              ? { kind: "nlb", operator, route: "1", direction: "O", routeId: 1 }
              : { kind: "gmb", operator, region: "HKI", routeCode: "1", routeId: 1, routeSeq: 1 };
      const native: RouteEntry = {
        ...entry,
        operator: operator === "LWB" ? "KMB" : operator,
        code: "1",
        routeId: 1,
        routeSeq: 1,
        stops: ["START", "END"],
      };
      const source = row();
      source.service = service;
      source.operator = operator;
      source.operators = [operator];
      source.stop = { operator, stopId: "END" };
      source.arrivals = source.arrivals.map((arrival) => ({
        ...arrival,
        service,
        stop: source.stop,
      }));
      for (const predicted of [true, false]) {
        const [line] = markArrivalOnly(
          [{ ...source, arrivals: predicted ? source.arrivals : [] }],
          {},
          [native],
        );
        for (const lang of ["en", "tc"] as const)
          for (const expanded of [true, false]) {
            expect(render(line!, expanded, lang)).toContain(
              lang === "en" ? "Arrival Only" : "只供落客",
            );
          }
      }
    },
  );

  it("translates the same suffix and expanded call labels into Traditional Chinese", () => {
    const [line] = markArrivalOnly([row()], {}, [entry]);
    for (const expanded of [false, true]) {
      const html = render(line!, expanded, "tc");
      expect(html).toContain("只供落客");
      expect(html).not.toContain("Arrival Only");
      expect(html).toContain("目的地");
    }
  });

  it("keeps a listed/no-prediction arrival-only row visible", () => {
    const [line] = markArrivalOnly([{ ...row(), arrivals: [], state: "no-signal" }], {}, [entry]);
    const html = render(line!, false);
    expect(html).toContain("Arrival Only");
    expect(html).toContain("No prediction");
  });

  it("does not label an unknown-price nonterminal row", () => {
    const [line] = markArrivalOnly([row()], {}, [{ ...entry, endCall: ["LATER", false] }]);
    expect(render(line!, false)).not.toContain("Arrival Only");
  });

  it("labels only the ending arrival in a mixed joint row, not the whole destination", () => {
    const partner = row();
    const ctb: ServiceRef = { kind: "ctb", operator: "CTB", route: "101", direction: "I" };
    partner.service = ctb;
    partner.operator = "CTB";
    partner.operators = ["CTB"];
    partner.stop = { operator: "CTB", stopId: "PARTNER" };
    partner.arrivals = partner.arrivals.map((a) => ({
      ...a,
      service: ctb,
      stop: partner.stop,
      etaIso: "2026-11-01T19:06:00+08:00",
    }));
    const calls = markArrivalOnly([row(), partner], {}, [
      entry,
      { ...entry, operator: "CTB", direction: "I", stops: ["START", "PARTNER", "LATER"] },
    ]);
    const merged = mergePoleLines([calls])[0]!;
    expect(merged.arrivalOnly).toBe(false);
    expect(merged.arrivals.map((a) => a.arrivalOnly)).toEqual([true, false]);
    const html = render(merged, true);
    expect(html).not.toMatch(/Destination<\/span><span[^>]*> · Arrival Only/);
    expect(html).toContain("Arrival Only"); // Ending bus and its operator summary.
    expect(html).toContain("19:06");
  });

  it("a silent through joint partner prevents a whole-row arrival-only claim", () => {
    const annotated = markArrivalOnly([row()], {}, [entry])[0]!;
    const ctb: ServiceRef = { kind: "ctb", operator: "CTB", route: "101", direction: "I" };
    const silent: LineGroup = {
      ...row(),
      service: ctb,
      operator: "CTB",
      operators: ["CTB"],
      stop: { operator: "CTB", stopId: "PARTNER" },
      arrivals: [],
      state: "no-signal",
      arrivalOnly: false,
    };
    const merged = mergePoleLines([[annotated, silent]])[0]!;
    expect(merged.arrivalOnly).toBe(false);
    expect(render(merged, false)).not.toMatch(/Destination<\/span><span[^>]*> · Arrival Only/);
  });
});
