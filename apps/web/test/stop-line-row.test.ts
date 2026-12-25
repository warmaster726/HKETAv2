import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  expandRouteRow,
  names,
  type Arrival,
  type Operator,
  type RouteEntry,
  type ServiceRef,
} from "@hkbus/core";
import { mergePoleLines, type LineGroup } from "../src/data/lines.js";
import { LanguageProvider } from "../src/i18n.js";
import { StopLineRow } from "../src/views/StopDetailView.js";

const bus = (operator: "KMB" | "CTB", minute: string): Arrival => ({
  service:
    operator === "KMB"
      ? { kind: "kmb", operator, route: "101", direction: "O", serviceType: 1 }
      : { kind: "ctb", operator, route: "101", direction: "I" },
  stop: { operator, stopId: operator },
  etaIso: `2026-11-01T19:${minute}:00+08:00`,
  etaSeq: 1,
  destination: { en: "Kennedy Town", tc: "堅尼地城", sc: null },
  remark: null,
  state: "live",
  seq: 1,
  dataTimestamp: null,
});
const withRemark = (arrival: Arrival, en: string): Arrival => ({
  ...arrival,
  remark: { en, tc: "", sc: null },
});
const pole = (arrival: Arrival): LineGroup => ({
  key: arrival.service.operator,
  service: arrival.service,
  operator: arrival.service.operator,
  stop: arrival.stop,
  destination: arrival.destination,
  description: null,
  arrivals: [arrival],
  state: "live",
  operators: [arrival.service.operator],
});
const line = mergePoleLines([
  [pole(bus("KMB", "02")), pole(bus("CTB", "05")), pole(bus("KMB", "10"))],
])[0]!;
const render = (
  expanded: boolean,
  row: LineGroup = line,
  stopOperator: Operator = "KMB",
  now = Date.parse("2026-11-01T19:00:00+08:00"),
  catalogue?: readonly RouteEntry[],
) =>
  renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(StopLineRow, {
        line: row,
        stopOperator,
        now,
        expanded,
        pinned: false,
        alternate: null,
        catalogue,
        patternAt: () => null,
        onToggle: () => {},
        onPin: () => {},
        onTraceDeparture: () => {},
      }),
    ),
  );
const badgeCount = (html: string) =>
  (html.match(/inline-flex items-center rounded-md font-medium/g) ?? []).length;

describe("joint stop-row operator tags", () => {
  it("tags the nearest bus only in the collapsed row, leaving later times untagged", () => {
    const html = render(false);
    expect(html).toContain("19:05");
    expect(html).toContain("19:10");
    expect(badgeCount(html)).toBe(1);
  });
  it("retains operator tags on all expanded departures and the two operator-specific summaries", () => {
    const html = render(true);
    expect(html).toContain("Follow this departure down the route");
    expect(badgeCount(html)).toBe(6); // Nearest + two company summaries + three departures.
  });
});

describe("expanded stop-row text", () => {
  it("shows the full destination in the details panel below the compact summary", () => {
    const destination = "Kowloon Bay (Zero Carbon Building and nearby interchange)";
    const names = { en: destination, tc: destination, sc: null };
    const row = {
      ...line,
      destination: names,
      // The heading names the first upcoming departure's terminus, in full, at panel width.
      arrivals: line.arrivals.map((arrival) => ({ ...arrival, destination: names })),
    };
    const html = render(true, row);
    expect(html).toContain(
      `class="break-words text-[13px] font-semibold leading-snug text-text">${destination}</p>`,
    );
  });

  it("shows long departure remarks in full in the expanded list", () => {
    const note =
      "Traffic is heavy along the route, so journey times may be longer than usual near Central and the interchange today";
    const arrival = withRemark(bus("KMB", "02"), note);
    const html = render(true, { ...line, arrivals: [arrival] });
    expect(html).toContain(
      `class="basis-full min-w-0 break-words text-[11px] font-normal leading-snug text-muted">${note}</span>`,
    );
  });
});

describe("patterns of one direction in a single stop row", () => {
  const names = (en: string) => ({ en, tc: en, sc: null });
  const typed = (minute: string, serviceType: number, destination: string): Arrival => ({
    ...bus("KMB", minute),
    service: { kind: "kmb", operator: "KMB", route: "101", direction: "O", serviceType } as const,
    destination: names(destination),
  });

  it("groups patterns with different termini into one row naming the next departure's terminus", () => {
    const shortWorking = typed("02", 2, "Short Terminus");
    const ordinary = typed("10", 1, "Main Terminus");
    const rows = mergePoleLines([[pole(shortWorking), pole(ordinary)]]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.destination?.en).toBe("Short Terminus");

    const html = render(false, rows[0]!);
    expect(html).toContain("Short Terminus");
    expect(html).not.toContain("Main Terminus");
    // The difference between the patterns rides on the departure as a violet label.
    expect(html).toContain("bg-special-soft text-special");
    expect(html).toContain("Special trip");
  });

  it("re-reads the row destination from the first upcoming departure as earlier ones expire", () => {
    const gone = typed("50", 1, "Main Terminus");
    const row = {
      ...line,
      destination: names("Main Terminus"),
      arrivals: [
        { ...gone, etaIso: "2026-11-01T18:50:00+08:00" },
        typed("02", 2, "Short Terminus"),
      ],
    };
    const html = render(false, row);
    expect(html).toContain("Short Terminus");
    expect(html).not.toContain("Main Terminus");
  });

  it("names a later departure's own terminus on its opened row, beside its violet label", () => {
    const row = {
      ...line,
      destination: names("Main Terminus"),
      arrivals: [typed("02", 1, "Main Terminus"), typed("10", 2, "Short Terminus")],
    };
    const html = render(true, row);
    const rows = html.match(/<li><button\b[\s\S]*?<\/button><\/li>/g) ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toContain("Short Terminus");
    expect(rows[0]).not.toContain("Special trip");
    expect(rows[1]).toContain("Short Terminus");
    expect(rows[1]).toContain("bg-special-soft text-special");
    expect(rows[1]).toContain("Special trip");
  });

  it("keeps opposite directions on separate rows", () => {
    const outbound = typed("02", 1, "Main Terminus");
    const inbound: Arrival = {
      ...typed("05", 1, "Main Terminus"),
      service: {
        kind: "kmb",
        operator: "KMB",
        route: "101",
        direction: "I",
        serviceType: 1,
      } as const,
    };
    expect(mergePoleLines([[pole(outbound), pole(inbound)]])).toHaveLength(2);
  });
});

describe("operator remarks on stop rows", () => {
  it("uses only the next departure’s remark in the collapsed row", () => {
    const next = withRemark(bus("KMB", "02"), "Moving slowly");
    const later = withRemark(bus("CTB", "05"), "Later run note");
    const html = render(false, { ...line, arrivals: [next, later] });

    expect(html).toContain("Moving slowly");
    expect(html).not.toContain("Operator remark");
    expect(html).not.toContain("Later run note");
    // A status-style note remains ordinary text, never a derived special-service mark.
    expect(html).not.toContain("bg-special-soft text-special");
  });

  it("shows each departure’s own remark in its expanded row as plain, attributed text", () => {
    const next = withRemark(bus("KMB", "02"), "Moving slowly");
    const later = withRemark(bus("CTB", "05"), "Later run note");
    const html = render(true, { ...line, arrivals: [next, later] });
    const rows = html.match(/<li><button\b[\s\S]*?<\/button><\/li>/g) ?? [];

    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("Moving slowly");
    expect(rows[0]).not.toContain("Operator remark");
    expect(rows[0]).not.toContain("Later run note");
    expect(rows[1]).toContain("Later run note");
    expect(rows[1]).not.toContain("Operator remark");
    expect(rows[1]).not.toContain("Moving slowly");
    expect(rows[0]).not.toContain("bg-special-soft text-special");
  });

  it("does not repeat a remark already carried by a violet tag in either row layout", () => {
    const noted = withRemark(bus("KMB", "02"), "Departs from Exchange Square");
    const expanded = render(true, { ...line, arrivals: [noted] });
    const rows = expanded.match(/<li><button\b[\s\S]*?<\/button><\/li>/g) ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("Departs from Exchange Square");
    expect(rows[0]).toContain("bg-special-soft text-special");
    expect(rows[0]).not.toContain("Operator remark:");
    expect(rows[0]!.match(/Departs from Exchange Square/g)).toHaveLength(1);

    const collapsed = render(false, { ...line, arrivals: [noted] });
    expect(collapsed).toContain("Departs from Exchange Square");
    expect(collapsed).not.toContain("Operator remark:");
    expect(collapsed.match(/Departs from Exchange Square/g)).toHaveLength(1);
  });
});

describe("joint stop-row colour without a predicted bus", () => {
  it("retains both operator-specific summaries when an empty joint row is expanded", () => {
    const html = render(true, { ...line, arrivals: [] }, "CTB");
    expect(html).toContain("No prediction");
    expect(badgeCount(html)).toBe(2);
  });
  const styles = { KMB: "bg-danger-soft text-danger", CTB: "bg-ctb-soft text-ctb" };
  for (const stopOperator of ["KMB", "CTB"] as const) {
    for (const mode of ["empty", "no-time", "expired"] as const) {
      it(`uses ${stopOperator}'s stop colour and no collapsed operator tag for ${mode} arrivals`, () => {
        const other = stopOperator === "CTB" ? "KMB" : "CTB";
        const arrival = bus(other, "02");
        const arrivals =
          mode === "empty"
            ? []
            : [
                mode === "no-time"
                  ? {
                      ...arrival,
                      etaIso: null,
                      state: "no-signal" as const,
                      remark: { en: `${other} Cycle`, tc: "", sc: null },
                    }
                  : arrival,
              ];
        const html = render(
          false,
          { ...line, operator: other, arrivals },
          stopOperator,
          Date.parse("2026-11-01T19:10:00+08:00"),
        );
        expect(html).toContain("No prediction");
        const plate = html.match(/<span class="relative flex w-16[^>]+>/)?.[0];
        expect(plate).toContain(styles[stopOperator]);
        expect(badgeCount(html)).toBe(0);
        expect(html).toContain("absolute inset-x-0 bottom-0 flex h-[3px]");
      });
    }
    it(`follows the next bus instead of the ${stopOperator} stop colour when a time exists`, () => {
      const other = stopOperator === "CTB" ? "KMB" : "CTB";
      const arrival = bus(other, "05");
      const html = render(false, { ...line, arrivals: [arrival] }, stopOperator);
      expect(html.match(/<span class="relative flex w-16[^>]+>/)?.[0]).toContain(styles[other]);
      expect(badgeCount(html)).toBe(1);
    });
  }
});

describe("NLB route variants in the line view", () => {
  it("keeps the special per-departure observation on its bus after routeId resolves", () => {
    const raw = JSON.parse(
      readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
    );
    const catalogue: RouteEntry[] = raw.routes.map(expandRouteRow);
    // Route 11 via Shui Hau is a published special-observing journey. A routeVariantName on
    // only one bus must remain attached to that departure after the native routeId resolves.
    const entry = catalogue.find(
      (row) =>
        row.operator === "NLB" && row.code === "11" && row.routeId === 18 && row.direction === "I",
    )!;
    expect(entry.special).toBe(true);
    const stopId = entry.stops[0]!;

    const service: ServiceRef = {
      kind: "nlb",
      operator: "NLB",
      route: entry.code,
      direction: entry.direction,
      routeId: entry.routeId!,
    };
    const stop = { operator: "NLB" as const, stopId: stopId! };
    const named: Arrival = {
      service,
      stop,
      etaIso: "2026-11-01T19:02:00+08:00",
      etaSeq: 1,
      seq: null,
      dataTimestamp: null,
      destination: entry.destination,
      remark: null,
      state: "live",
      routeDescription: names("Special Departure", "特別班次"),
    };
    const ordinary: Arrival = {
      service,
      stop,
      etaIso: "2026-11-01T19:05:00+08:00",
      etaSeq: 2,
      seq: null,
      dataTimestamp: null,
      destination: entry.destination,
      remark: null,
      state: "live",
      routeDescription: null,
    };
    const catalogueNamed: Arrival = {
      ...ordinary,
      etaIso: "2026-11-01T19:08:00+08:00",
      etaSeq: 3,
      routeDescription: entry.description ?? null,
    };
    const routeLine: LineGroup = {
      key: "NLB:11:I",
      service,
      operator: "NLB",
      stop,
      destination: entry.destination,
      description: null,
      arrivals: [named, ordinary, catalogueNamed],
      state: "live",
      operators: ["NLB"],
    };
    const html = render(true, routeLine, "NLB", Date.parse("2026-11-01T19:00:00+08:00"), catalogue);
    const departureRows = html
      .split("</li>")
      .filter((fragment) => fragment.includes("<li><button"))
      .map((fragment) => `${fragment}</li>`);

    expect(departureRows).toHaveLength(3);
    expect(departureRows[0]).toContain("Special Departure");
    expect(departureRows[0]).toContain("bg-special-soft");
    expect(departureRows[1]).not.toContain("Special Departure");
    expect(departureRows[2]?.split("Tai O (from Shui Hau)").length).toBe(2);
  });
});
