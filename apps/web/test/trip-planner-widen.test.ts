import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RouteEntry, StopInfo } from "@hkbus/core";
import { TRANSFER_WALK_M } from "@hkbus/core";
import { LanguageProvider } from "../src/i18n.js";
import type { RailStationIndex } from "../src/data/railTypes.js";
import type { StopIndex } from "../src/data/stopIndex.js";

const stopRows = vi.hoisted(() => {
  const stop = (id: string, lat: number, lng: number, route: string): StopInfo =>
    ({
      operator: "KMB",
      stopId: id,
      name: { en: id, tc: id },
      lat,
      lng,
      pole: { routes: { [`KMB:${route}`]: [] } },
    }) as unknown as StopInfo;
  return {
    // Route 1 runs A0 → A1. Route 2 starts at B0, a ~900 m street walk from A1, and runs to B1.
    a0: stop("A0", 22.28, 114.15, "1"),
    a1: stop("A1", 22.28, 114.163, "1"),
    b0: stop("B0", 22.28, 114.17, "2"),
    b1: stop("B1", 22.28, 114.18, "2"),
    // Route 3 starts at A1's kerb (a different pole, no walk) and runs to a far terminus, so
    // it connects at A1 without needing any transfer radius.
    c0: stop("C0", 22.28, 114.163, "3"),
    c1: stop("C1", 22.28, 114.2, "3"),
  };
});

vi.mock("../src/data/routes.js", () => ({
  fetchRouteStops: vi.fn(async (entry: RouteEntry) => {
    const rows =
      entry.code === "1"
        ? [stopRows.a0, stopRows.a1]
        : entry.code === "2"
          ? [stopRows.b0, stopRows.b1]
          : [stopRows.c0, stopRows.c1];
    return { rows: rows.map((stop) => ({ stop })), published: rows.length };
  }),
}));

import { planTrip, TRANSFER_WALK_STEPS_M } from "../src/data/planner.js";
import { JourneyCard, TransferWidenedNotice } from "../src/views/TripPlannerView.js";

const index = {
  stops: Object.values(stopRows),
  byKey: new Map(Object.values(stopRows).map((stop) => [`${stop.operator}:${stop.stopId}`, stop])),
} as unknown as StopIndex;
const rail = { mtrStations: [] } as unknown as RailStationIndex;
const routes = ["1", "2", "3"].map(
  (code) =>
    ({
      operator: "KMB",
      code,
      direction: "O",
      destination: { en: "End", tc: "終" },
    }) as unknown as RouteEntry,
);

function trip(destination: StopInfo) {
  return planTrip({
    origin: { lat: stopRows.a0.lat, lng: stopRows.a0.lng },
    destination: { lat: destination.lat, lng: destination.lng },
    index,
    routes,
    rail,
    timing: { kind: "depart", offsetMin: 30 },
  });
}

describe("planTrip: widening the walking-transfer radius when no path connects", () => {
  it("widens past 500 m to yield a journey that a walking transfer can bridge", async () => {
    const plan = await trip(stopRows.b1);
    expect(plan.transferWalkM).toBeGreaterThan(TRANSFER_WALK_M);
    expect(TRANSFER_WALK_STEPS_M).toContain(plan.transferWalkM);
    const transfer = plan.journeys.find((journey) => journey.rides === 2);
    expect(transfer, "expected a two-ride journey after widening").toBeTruthy();
    const walk = transfer!.legs.find(
      (leg) => leg.kind === "walk" && leg.purpose === "transfer" && leg.from !== leg.to,
    );
    expect(walk, "expected an inter-stop transfer walk").toBeTruthy();
  });

  it("keeps the normal 500 m radius when the transfer needs no walk", async () => {
    const plan = await trip(stopRows.c1);
    expect(stopRows.c1.lng).toBeGreaterThan(stopRows.b1.lng);
    expect(plan.transferWalkM).toBe(TRANSFER_WALK_M);
    expect(plan.journeys.some((journey) => journey.rides === 2)).toBe(true);
  });
});

describe("JourneyCard: widened transfer notice", () => {
  function transferJourney(): PlannedJourney {
    return {
      id: "j0",
      legs: [
        {
          kind: "walk",
          purpose: "transfer",
          from: "KMB:A1",
          to: "KMB:B0",
          metres: 900,
          minutes: 12,
          bufferMin: 2,
        },
      ],
      rides: 2,
      transfers: 1,
      departMin: 0,
      arriveMin: 20,
      totalMin: 20,
      walkMin: 12,
      waitMin: 0,
      rideMin: 0,
      bufferMin: 2,
      fareParts: [],
      fareHkd: null,
      discountHkd: 0,
      fareCaveats: [],
      serviceUnchecked: [],
    };
  }

  function htmlFor(transferWalkM: number) {
    vi.stubGlobal("localStorage", { getItem: () => "en", setItem: () => undefined });
    const plan = {
      baseMs: Date.UTC(2027, 0, 2, 1, 30),
      transferWalkM,
      nodeNames: new Map([
        ["KMB:A1", { en: "Wellington Street", tc: "威靈頓街" }],
        ["KMB:B0", { en: "Queen's Road Central", tc: "皇后大道中" }],
      ]),
    } as unknown as TripPlan;
    return renderToStaticMarkup(
      createElement(
        LanguageProvider,
        null,
        createElement(JourneyCard, { journey: transferJourney(), plan, suggested: true }),
      ),
    );
  }

  it("marks the first card as suggested", () => {
    expect(htmlFor(TRANSFER_WALK_M)).toContain("Suggested");
  });

  it("shows the widened transfer notice only when the search had to widen", () => {
    vi.stubGlobal("localStorage", { getItem: () => "en", setItem: () => undefined });
    const notice = (walkM: number) =>
      renderToStaticMarkup(
        createElement(
          LanguageProvider,
          null,
          createElement(TransferWidenedNotice, { transferWalkM: walkM }),
        ),
      );
    expect(notice(TRANSFER_WALK_M)).toBe("");
    const wide = notice(1200);
    expect(wide).toContain("walking changes up to 1200 m were included");
    expect(wide).toContain("500 m of walking");
  });
});
