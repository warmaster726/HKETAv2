// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useQuery } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { RouteView } from "../src/views/RouteView.js";
import { LanguageProvider } from "../src/i18n.js";
import type { RouteEntry } from "@hkbus/core";
import type { StopIndex } from "../src/data/stopIndex.js";
vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn() }));
it("never carries a remembered time to a different native pole when a stop list refreshes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const now = Date.parse("2026-11-01T20:00:00+08:00");
  const at = (n: number) => now + n * 60000;
  let changed = false;
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) => {
    const ids = changed ? ["a", "replacement", "c"] : ["a", "b", "c"];
    return options.queryKey[0] === "route-stops"
      ? {
          data: {
            rows: ids.map((id, i) => ({
              seq: i + 1,
              distanceM: 0,
              stop: {
                operator: "KMB",
                stopId: id,
                name: { en: id, tc: id, sc: null },
                lat: 22.3,
                lng: 114.17,
              },
            })),
            published: 3,
          },
          isLoading: false,
          isError: false,
        }
      : {
          data: {
            byCall: new Map(
              changed
                ? [
                    ["KMB:a:1", [at(5), at(15)]],
                    ["KMB:c:3", [at(13), at(23)]],
                  ]
                : [
                    ["KMB:a:1", [at(5), at(15)]],
                    ["KMB:b:2", [at(9), at(19)]],
                    ["KMB:c:3", [at(13), at(23)]],
                  ],
            ),
          },
          isLoading: false,
          isError: false,
          dataUpdatedAt: now,
        };
  }) as typeof useQuery);
  const entry: RouteEntry = {
    operator: "KMB",
    code: "TEST",
    direction: "O",
    serviceType: 1,
    origin: { en: "a", tc: "a", sc: null },
    destination: { en: "c", tc: "c", sc: null },
  };
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    byKey: new Map(),
  } as unknown as StopIndex;
  const view = () =>
    createElement(
      LanguageProvider,
      null,
      createElement(RouteView, {
        entry,
        index,
        now,
        origin: { lat: 22.3, lng: 114.17 },
        variants: [entry],
        operators: ["KMB"],
        directions: { O: entry, I: null },
        anchor: { stopKey: "KMB:a", seq: 1, atMs: at(5), ordinal: "Next" },
        backLabel: "Stops",
        onBack: () => {},
        onSwitchDirection: () => {},
        onSwitchVariant: () => {},
        onOpenStop: () => {},
        onClearAnchor: () => {},
      }),
    );
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() => root.render(view()));
    expect(host.textContent).toContain("20:09");
    changed = true;
    act(() => root.render(view()));
    expect(host.textContent).toContain("replacement");
    expect(host.textContent).not.toContain("20:09");
    expect(host.textContent).toContain("20:13");
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(useQuery).mockReset();
  }
});

it("carries an origin-confirmed local departure ID into an exact matched mid-stop context", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const now = Date.parse("2026-11-01T20:00:00+08:00");
  const at = (n: number) => now + n * 60000;
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) => {
    if (options.queryKey[0] === "route-stops")
      return {
        data: {
          rows: ["a", "b", "c"].map((id, i) => ({
            seq: i + 1,
            distanceM: 0,
            stop: {
              operator: "KMB",
              stopId: id,
              name: { en: id, tc: id, sc: null },
              lat: 22.3,
              lng: 114.17,
            },
          })),
          published: 3,
        },
        isLoading: false,
        isError: false,
      };
    return {
      data: {
        byCall: new Map([
          ["KMB:a:1", [at(5), at(15)]],
          ["KMB:b:2", [at(9), at(19)]],
          ["KMB:c:3", [at(13), at(23)]],
        ]),
      },
      isLoading: false,
      isError: false,
      dataUpdatedAt: now,
    };
  }) as typeof useQuery);
  const entry: RouteEntry = {
    operator: "KMB",
    code: "SHORT",
    direction: "O",
    serviceType: 2,
    stops: ["a", "b", "c"],
    origin: { en: "a", tc: "a", sc: null },
    destination: { en: "c", tc: "c", sc: null },
  };
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    byKey: new Map(),
  } as unknown as StopIndex;
  const openStop = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        createElement(
          LanguageProvider,
          null,
          createElement(RouteView, {
            entry,
            index,
            now,
            origin: { lat: 22.3, lng: 114.17 },
            variants: [entry],
            operators: ["KMB"],
            directions: { O: entry, I: null },
            anchor: {
              stopKey: "KMB:a",
              seq: 1,
              atMs: at(5),
              ordinal: "Next",
              times: [at(5), at(15)],
            },
            backLabel: "Stops",
            onBack: () => {},
            onSwitchDirection: () => {},
            onSwitchVariant: () => {},
            onOpenStop: openStop,
            onClearAnchor: () => {},
          }),
        ),
      ),
    );
    const middle = [...host.querySelectorAll<HTMLButtonElement>("li > button")].find(
      (button) => button.querySelector("span.num")?.textContent?.trim() === "2",
    );
    expect(middle).toBeDefined();
    act(() => middle!.click());
    expect(openStop).toHaveBeenCalledTimes(1);
    expect(openStop.mock.calls[0]?.[1]).toMatchObject({
      entry,
      departureInstanceId: expect.stringMatching(/^local-departure:/),
      stop: { operator: "KMB", stopId: "b" },
      seq: 2,
      callOrdinal: 2,
      atMs: at(9),
    });
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(useQuery).mockReset();
  }
});
