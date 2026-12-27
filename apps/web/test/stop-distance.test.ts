import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useQueries, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteEntry, StopCluster, StopInfo } from "@hkbus/core";
import { gmbFareBook, type StopIndex } from "../src/data/stopIndex.js";
import { LanguageProvider } from "../src/i18n.js";
import { StopDetailView } from "../src/views/StopDetailView.js";
import { RouteView } from "../src/views/RouteView.js";

vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn(), useQueries: vi.fn() }));

const origin = { lat: 22.3, lng: 114.17 };
/** The 1.2 km stop the distance assertions below are measured to. */
const farCoord = { lat: origin.lat + 1200 / 111_195, lng: origin.lng };

const noop = () => {};

const render = (child: ReturnType<typeof createElement>) => {
  vi.stubGlobal("localStorage", { getItem: () => "en" });
  return renderToStaticMarkup(createElement(LanguageProvider, null, child));
};

beforeEach(() => {
  Object.assign(gmbFareBook(), { flat: {}, lowest: {}, full: {}, byStop: {} });
  vi.mocked(useQuery).mockReset();
  vi.mocked(useQueries).mockReset();
  vi.mocked(useQuery).mockImplementation((() => ({
    data: undefined,
    isLoading: false,
    isError: false,
  })) as typeof useQuery);
  vi.mocked(useQueries).mockImplementation(((options: { queries: unknown[] }) =>
    options.queries.map(() => ({
      data: undefined,
      isError: false,
      dataUpdatedAt: 0,
    }))) as typeof useQueries);
});
afterEach(() => vi.unstubAllGlobals());

const pole: StopInfo & { distanceM: number } = {
  operator: "KMB",
  stopId: "far-pole",
  name: { en: "Faraway Road", tc: "", sc: null },
  ...farCoord,
  distanceM: 0,
};

/*
 * The header used to print the cluster's own distance, and a cluster rebuilt for the
 * opened stop was projected from that stop — so it always read "0 m away" however far
 * the stop was. With the rider's origin handed down, the distance is measured from the
 * rider to the nearest pole instead.
 */
describe("distance away in the stop view", () => {
  const cluster: StopCluster = {
    id: "KMB:far-pole",
    name: pole.name,
    ...farCoord,
    distanceM: 0,
    members: [pole],
    poles: [pole],
    operators: ["KMB"],
  };
  const index = {
    generatedAt: "",
    counts: {},
    stops: [pole],
    gmbRoutes: [],
    ctbStopRoutes: {},
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbStopRoutes: {},
    nlbByRouteId: new Map(),
    byKey: new Map([["KMB:far-pole", pole]]),
  } satisfies StopIndex;

  const renderStop = (extra: { origin?: { lat: number; lng: number } }) =>
    render(
      createElement(StopDetailView, {
        cluster,
        index,
        routes: [],
        now: 0,
        backLabel: "Back",
        onBack: noop,
        hasPin: () => false,
        pinIdFor: () => "",
        onTogglePin: noop,
        onTraceDeparture: noop,
        ...extra,
      }),
    );

  it("measures the header distance from the rider, not from the stop", () => {
    const html = renderStop({ origin });
    expect(html).toContain("1.2 km away");
    expect(html).not.toContain("0 m away");
  });

  it("keeps the cluster's own distance when no origin is handed down", () => {
    const html = render(
      createElement(StopDetailView, {
        cluster: { ...cluster, distanceM: 250 },
        index,
        routes: [],
        now: 0,
        backLabel: "Back",
        onBack: noop,
        hasPin: () => false,
        pinIdFor: () => "",
        onTogglePin: noop,
        onTraceDeparture: noop,
      }),
    );
    expect(html).toContain("250 m away");
  });
});

/*
 * A route row's baked-in distance was measured when its stop list was fetched and then
 * cached under a key without the rider's position, so it went stale as the rider moved.
 * The row prints a distance re-measured from the current origin instead.
 */
describe("distance away in the route stop list", () => {
  it("re-measures each stop from the current origin, not the fetched snapshot", () => {
    vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) =>
      options.queryKey[0] === "route-stops"
        ? {
            data: {
              rows: [
                {
                  seq: 1,
                  distanceM: 0,
                  stop: {
                    operator: "KMB",
                    stopId: "far-pole",
                    name: pole.name,
                    ...farCoord,
                  },
                },
              ],
              published: 1,
            },
            isLoading: false,
            isError: false,
          }
        : { data: undefined, isLoading: false, isError: false }) as typeof useQuery);

    const entry: RouteEntry = {
      operator: "KMB",
      code: "1",
      direction: "O",
      serviceType: 1,
      origin: { en: "Origin", tc: "", sc: null },
      destination: { en: "Destination", tc: "", sc: null },
    };
    const index = {
      gmbByKey: new Map(),
      ctbByRoute: new Map(),
      nlbByRouteId: new Map(),
      stops: [],
      byKey: new Map(),
    } as unknown as StopIndex;
    const html = render(
      createElement(RouteView, {
        entry,
        index,
        now: Date.parse("2026-11-01T20:00:00+08:00"),
        origin,
        variants: [entry],
        operators: ["KMB"],
        directions: { O: entry, I: null },
        anchor: null,
        backLabel: "Stops",
        onBack: noop,
        onSwitchDirection: noop,
        onSwitchVariant: noop,
        onOpenStop: noop,
        onClearAnchor: noop,
      }),
    );
    expect(html).toContain("Faraway Road");
    expect(html).toContain("1.2 km away");
    expect(html).not.toContain("0 m away");
  });
});
