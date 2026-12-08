// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Arrival, RouteEntry } from "@hkbus/core";
import { StopsView, type PinRow } from "../src/views/StopsView.js";
import { LanguageProvider } from "../src/i18n.js";
afterEach(() => vi.unstubAllGlobals());
it("shows complete saved-line destination and stop names when a row is expanded", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("hkbus.lang", "en");
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById("root")!);
  const noop = () => {};
  const destination = "Kowloon Bay (Zero Carbon Building and nearby interchange)";
  const stopName = "Two International Finance Centre, Man Yiu Street";
  const service = {
    kind: "kmb",
    operator: "KMB",
    route: "TEST",
    direction: "O",
    serviceType: 1,
  } as const;
  const line = {
    service,
    operator: "KMB",
    operators: ["KMB"],
    stop: { operator: "KMB", stopId: "A" },
    destination: { en: destination, tc: destination, sc: null },
    description: null,
    arrivals: [],
  } as NonNullable<PinRow["line"]>;
  const row: PinRow = {
    pinId: "long-name",
    line,
    stopName,
    marks: { row: [], departures: [] },
    fare: null,
    loading: false,
  };
  try {
    act(() =>
      root.render(
        createElement(
          LanguageProvider,
          null,
          createElement(StopsView, {
            clusters: [],
            loading: false,
            error: null,
            position: { label: "Here", source: "default" },
            locationStatus: "ready",
            onTrack: noop,
            onUseDefault: noop,
            locateError: null,
            pinRows: [row],
            savedCount: 1,
            onMovePin: noop,
            onRemovePin: noop,
            onSelect: noop,
            onRetry: noop,
            onClearCache: noop,
            now: 0,
            routes: [],
            onTraceDeparture: noop,
          }),
        ),
      ),
    );
    act(() =>
      document
        .querySelector<HTMLButtonElement>('button[aria-controls="saved-line-long-name"]')!
        .click(),
    );
    const panel = document.getElementById("saved-line-long-name");
    expect(panel?.textContent).toContain(destination);
    expect(panel?.textContent).toContain(stopName);
    expect(panel?.querySelector(".truncate, .line-clamp-2")).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it.each(["live", "scheduled"] as const)(
  "allows following a resolved %s departure from a saved line",
  (state) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.setItem("hkbus.lang", "en");
    document.body.innerHTML = '<div id="root"></div>';
    const root = createRoot(document.getElementById("root")!);
    const follow = vi.fn();
    const names = { en: "Test destination", tc: "Test destination", sc: null };
    const service = {
      kind: "kmb",
      operator: "KMB",
      route: "TEST",
      direction: "O",
      serviceType: 1,
    } as const;
    const arrival: Arrival = {
      service,
      stop: { operator: "KMB", stopId: "P" },
      seq: 2,
      etaSeq: 1,
      etaIso: "2026-11-10T10:05:00+08:00",
      destination: names,
      remark: null,
      state,
      dataTimestamp: null,
    };
    const line = {
      key: "KMB:TEST:O:Test destination",
      service,
      operator: "KMB",
      operators: ["KMB"],
      stop: arrival.stop,
      destination: names,
      description: null,
      state,
      arrivals: [arrival],
    } as NonNullable<PinRow["line"]>;
    const route: RouteEntry = {
      operator: "KMB",
      code: "TEST",
      direction: "O",
      serviceType: 1,
      origin: names,
      destination: names,
      stops: ["A", "P", "B"],
    };
    const row: PinRow = {
      pinId: "follow-pin",
      line,
      stopName: "Test stop",
      marks: { row: [], departures: [[]] },
      fare: null,
      loading: false,
    };
    try {
      act(() =>
        root.render(
          createElement(
            LanguageProvider,
            null,
            createElement(StopsView, {
              clusters: [],
              loading: false,
              error: null,
              position: { label: "Here", source: "default" },
              locationStatus: "ready",
              onTrack: () => {},
              onUseDefault: () => {},
              locateError: null,
              pinRows: [row],
              savedCount: 1,
              onMovePin: () => {},
              onRemovePin: () => {},
              onSelect: () => {},
              onRetry: () => {},
              onClearCache: () => {},
              now: Date.parse("2026-11-10T10:00:00+08:00"),
              routes: [route],
              onTraceDeparture: follow,
            }),
          ),
        ),
      );
      act(() =>
        document
          .querySelector<HTMLButtonElement>('button[aria-controls="saved-line-follow-pin"]')!
          .click(),
      );
      const button = document.querySelector<HTMLButtonElement>(
        'button[aria-label^="Follow this departure down the route"]',
      );
      expect(button).not.toBeNull();
      expect(button!.getAttribute("aria-label")).toContain("10:05");
      act(() => button!.click());
      expect(follow).toHaveBeenCalledOnce();
      expect(follow.mock.calls[0]?.[0]).toBe(line);
      expect(follow.mock.calls[0]?.[1]).toBe(arrival);
    } finally {
      act(() => root.unmount());
    }
  },
);

it("does not offer saved-line following when the published pattern is still ambiguous", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("hkbus.lang", "en");
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById("root")!);
  const follow = vi.fn();
  const names = { en: "Test destination", tc: "Test destination", sc: null };
  const service = { kind: "ctb", operator: "CTB", route: "TEST", direction: "O" } as const;
  const arrival: Arrival = {
    service,
    stop: { operator: "CTB", stopId: "P" },
    seq: 2,
    etaSeq: 1,
    etaIso: "2026-11-10T10:05:00+08:00",
    destination: names,
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  const line = {
    key: "CTB:TEST:O:Test destination",
    service,
    operator: "CTB",
    operators: ["CTB"],
    stop: arrival.stop,
    destination: names,
    description: null,
    state: "live",
    arrivals: [arrival],
  } as NonNullable<PinRow["line"]>;
  const routes: RouteEntry[] = [
    {
      operator: "CTB",
      code: "TEST",
      direction: "O",
      origin: names,
      destination: names,
      stops: ["A", "P", "B"],
    },
    {
      operator: "CTB",
      code: "TEST",
      direction: "O",
      variant: 1,
      origin: names,
      destination: names,
      stops: ["A", "P", "B"],
    },
  ];
  const row: PinRow = {
    pinId: "ambiguous-pin",
    line,
    stopName: "Test stop",
    marks: { row: [], departures: [[]] },
    fare: null,
    loading: false,
  };
  try {
    act(() =>
      root.render(
        createElement(
          LanguageProvider,
          null,
          createElement(StopsView, {
            clusters: [],
            loading: false,
            error: null,
            position: { label: "Here", source: "default" },
            locationStatus: "ready",
            onTrack: () => {},
            onUseDefault: () => {},
            locateError: null,
            pinRows: [row],
            savedCount: 1,
            onMovePin: () => {},
            onRemovePin: () => {},
            onSelect: () => {},
            onRetry: () => {},
            onClearCache: () => {},
            now: Date.parse("2026-11-10T10:00:00+08:00"),
            routes,
            onTraceDeparture: follow,
          }),
        ),
      ),
    );
    act(() =>
      document
        .querySelector<HTMLButtonElement>('button[aria-controls="saved-line-ambiguous-pin"]')!
        .click(),
    );
    expect(
      document.querySelector('button[aria-label^="Follow this departure down the route"]'),
    ).toBeNull();
    expect(follow).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

it.each(["en", "tc"] as const)(
  "shows dependency waiting, failed loading and genuine no prediction distinctly in %s",
  (lang) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.setItem("hkbus.lang", lang);
    document.body.innerHTML = '<div id="root"></div>';
    const root = createRoot(document.getElementById("root")!);
    const noop = () => {};
    const base: PinRow = {
      pinId: "test-pin",
      line: null,
      stopName: "Test Stop",
      marks: { row: [], departures: [] },
      fare: null,
      loading: true,
      error: false,
    };
    const show = (row: PinRow) =>
      act(() =>
        root.render(
          createElement(
            LanguageProvider,
            null,
            createElement(StopsView, {
              clusters: [],
              loading: false,
              error: null,
              position: { label: "Here", source: "default" },
              locationStatus: "ready",
              onTrack: noop,
              onUseDefault: noop,
              locateError: null,
              pinRows: [row],
              savedCount: 1,
              onMovePin: noop,
              onRemovePin: noop,
              onSelect: noop,
              onRetry: noop,
              onClearCache: noop,
              now: 0,
              routes: [],
              onTraceDeparture: noop,
            }),
          ),
        ),
      );
    try {
      show(base);
      act(() =>
        document
          .querySelector<HTMLButtonElement>('button[aria-controls="saved-line-test-pin"]')!
          .click(),
      );
      expect(document.body.textContent).toContain(lang === "en" ? "Refreshing" : "正在更新");
      expect(document.body.textContent).not.toContain(
        lang === "en" ? "No prediction for this line" : "此路線暫時沒有預測",
      );
      show({ ...base, loading: false, error: true });
      expect(document.body.textContent).toContain(
        lang === "en" ? "Could not update this saved line" : "未能更新此已儲存路線",
      );
      expect(document.body.textContent).not.toContain(
        lang === "en" ? "No prediction for this line" : "此路線暫時沒有預測",
      );
      show({ ...base, loading: false, error: false });
      expect(document.body.textContent).toContain(
        lang === "en" ? "No prediction for this line" : "此路線暫時沒有預測",
      );
      expect(document.body.textContent).not.toContain(
        lang === "en" ? "Could not update this saved line" : "未能更新此已儲存路線",
      );
    } finally {
      act(() => root.unmount());
    }
  },
);

it.each(["en", "tc"] as const)(
  "labels saved final calls without labelling boarding calls in %s",
  (lang) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.setItem("hkbus.lang", lang);
    document.body.innerHTML = '<div id="root"></div>';
    const root = createRoot(document.getElementById("root")!);
    const noop = () => {};
    const service = {
      kind: "kmb",
      operator: "KMB",
      route: "TEST",
      direction: "O",
      serviceType: 2,
    } as const;
    const names = { en: "Test destination", tc: "Test destination", sc: null };
    const base = {
      service,
      stop: { operator: "KMB", stopId: "A" } as const,
      etaSeq: 1,
      etaIso: "2026-11-01T10:01:00+08:00",
      seq: 42,
      arrivalOnly: true,
      destination: names,
      remark: null,
      state: "live",
      dataTimestamp: null,
    } as const;
    const line = {
      service,
      operator: "KMB",
      operators: ["KMB"],
      stop: base.stop,
      destination: names,
      description: null,
      state: "live",
      arrivals: [
        base,
        { ...base, seq: 1, arrivalOnly: false, etaSeq: 2, etaIso: "2026-11-01T10:05:00+08:00" },
      ],
    } as NonNullable<PinRow["line"]>;
    const row: PinRow = {
      pinId: "final",
      line,
      stopName: "Test stop",
      marks: { row: [], departures: [] },
      fare: { amount: 7.5, kind: "boarding" },
      loading: false,
    };
    try {
      act(() =>
        root.render(
          createElement(
            LanguageProvider,
            null,
            createElement(StopsView, {
              clusters: [],
              loading: false,
              error: null,
              position: { label: "Here", source: "default" },
              locationStatus: "ready",
              onTrack: noop,
              onUseDefault: noop,
              locateError: null,
              pinRows: [row],
              savedCount: 1,
              onMovePin: noop,
              onRemovePin: noop,
              onSelect: noop,
              onRetry: noop,
              onClearCache: noop,
              now: Date.parse("2026-11-01T10:00:00+08:00"),
              routes: [],
              onTraceDeparture: noop,
            }),
          ),
        ),
      );
      const finalLabel = lang === "en" ? "Arrival Only" : "只供落客";
      expect(document.body.textContent).toContain(finalLabel);
      expect(document.body.textContent).not.toContain(
        lang === "en" ? "Fare to board here" : "此站上車收費",
      );
      act(() =>
        document
          .querySelector<HTMLButtonElement>('button[aria-controls="saved-line-final"]')!
          .click(),
      );
      const departures = document.querySelectorAll("#saved-line-final li");
      expect(departures).toHaveLength(2);
      expect(departures[0]!.textContent).toContain(finalLabel);
      expect(departures[1]!.textContent).not.toContain(finalLabel);
    } finally {
      act(() => root.unmount());
    }
  },
);
