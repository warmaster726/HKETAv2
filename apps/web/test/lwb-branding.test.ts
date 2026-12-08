import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SearchBox } from "../src/views/StopSearch.js";
import { StopsView } from "../src/views/StopsView.js";
import type { StopIndex } from "../src/data/stopIndex.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Operator, ServiceRef, StopCluster } from "@hkbus/core";
import {
  RouteBadge,
  OperatorBadge,
  operatorNames,
  operatorName,
  lineOperatorName,
} from "../src/ui.js";
import { LanguageProvider } from "../src/i18n.js";
import { StopDetailView, StopLineRow } from "../src/views/StopDetailView.js";
import type { LineGroup } from "../src/data/lines.js";

const render = (child: ReturnType<typeof createElement>, lang: "en" | "tc" = "en") => {
  vi.stubGlobal("localStorage", { getItem: () => lang });
  return renderToStaticMarkup(createElement(LanguageProvider, null, child));
};
afterEach(() => vi.unstubAllGlobals());
const service: ServiceRef = {
  kind: "kmb",
  operator: "KMB",
  route: "A31",
  direction: "O",
  serviceType: 1,
};

describe("LWB presentation without changing native identities", () => {
  it("shows LWB in amber while ordinary KMB remains red", () => {
    const lwb = render(createElement(RouteBadge, { label: "A31", operator: "KMB" }));
    expect(lwb).toContain("bg-warn-soft text-warn");
    expect(lwb).toContain("A31 · LWB");
    expect(render(createElement(RouteBadge, { label: "1", operator: "KMB" }))).toContain(
      "bg-danger-soft text-danger",
    );
    expect(render(createElement(RouteBadge, { label: "A31", operator: "CTB" }))).toContain(
      "bg-ctb-soft text-ctb",
    );
  });

  it.each(["en", "tc"] as const)(
    "uses paired company wording in %s for search, route and stop captions",
    (lang) => {
      const label = lang === "en" ? "LWB" : "龍運";
      expect(operatorNames(["KMB"], false, lang, "A31")).toBe(label);
      expect(operatorName(service, false, lang)).toBe(label);
      expect(lineOperatorName(["KMB"], service, false, lang)).toBe(label);
      expect(
        render(createElement(OperatorBadge, { operator: "KMB", route: "A31" }), lang),
      ).toContain(label);
      // A physical shared pole has no route-specific ownership: do not relabel its namespace.
      expect(operatorNames(["KMB"], false, lang)).toBe(lang === "en" ? "KMB" : "九巴");
    },
  );

  it("keeps both joint partners, with an LWB amber strip and a Citybus blue strip", () => {
    expect(operatorNames(["KMB", "CTB"], false, "en", "R8")).toBe("LWB + Citybus");
    expect(operatorNames(["KMB", "LWB", "CTB"], false, "tc", "S1")).toBe("龍運 + 城巴");
    const html = render(
      createElement(RouteBadge, { label: "R8", operator: "KMB", operators: ["KMB", "CTB"] }),
    );
    expect(html).toContain("bg-warn-soft text-warn");
    expect(html).toContain("background:var(--warn)");
    expect(html).toContain("background:var(--ctb)");
    expect(html).not.toContain("background:var(--danger)");
  });

  it("retains the opened Citybus colour for a no-info joint plate", () => {
    const html = render(
      createElement(RouteBadge, { label: "R8", operator: "CTB", operators: ["KMB", "CTB"] }),
    );
    expect(html).toContain("bg-ctb-soft text-ctb");
    expect(html).toContain("LWB + Citybus");
  });

  it.each([false, true])(
    "renders an LWB stop row with native KMB feed data, expanded=%s",
    (expanded) => {
      const row: LineGroup = {
        key: "native",
        service,
        operator: "KMB",
        operators: ["KMB"],
        stop: { operator: "KMB", stopId: "native-pole" },
        destination: { en: "Airport", tc: "機場", sc: null },
        description: null,
        state: "live",
        arrivals: [
          {
            service,
            stop: { operator: "KMB", stopId: "native-pole" },
            destination: { en: "Airport", tc: "機場", sc: null },
            etaSeq: 1,
            etaIso: "2026-11-01T19:05:00+08:00",
            state: "live",
            seq: 1,
            remark: null,
            dataTimestamp: null,
          },
        ],
      };
      const before = JSON.stringify(row);
      const html = render(
        createElement(StopLineRow, {
          line: row,
          expanded,
          stopOperator: "KMB" as Operator,
          now: Date.parse("2026-11-01T19:00:00+08:00"),
          pinned: false,
          alternate: null,
          patternAt: () => null,
          onToggle: () => {},
          onPin: () => {},
          onTraceDeparture: () => {},
        }),
      );
      expect(html).toContain("LWB");
      expect(html).toContain("bg-warn-soft text-warn");
      expect(html).toContain("5 min");
      expect(JSON.stringify(row)).toBe(before);
    },
  );
});

const sharedStop: StopCluster = {
  id: "one-shared-row",
  name: { en: "Shared Interchange", tc: "共用轉車站", sc: null },
  lat: 22.3,
  lng: 114.17,
  distanceM: 20,
  operators: ["KMB"],
  members: [],
  poles: [],
};
const ownPole = {
  operator: "KMB" as const,
  stopId: "native-pole",
  name: sharedStop.name,
  lat: 22.3,
  lng: 114.17,
  distanceM: 20,
  pole: {
    routes: {
      "KMB:1": { bounds: ["O" as const], destinations: ["Town"] },
      "KMB:A31": { bounds: ["O" as const], destinations: ["Airport"] },
    },
  },
};
sharedStop.members = [ownPole];
sharedStop.poles = [ownPole];
const noop = () => {};

it.each(["en", "tc"] as const)(
  "shows both companies on one stop search result and nearby row in %s",
  (lang) => {
    const search = render(
      createElement(SearchBox, {
        query: "Shared",
        open: true,
        onQueryChange: noop,
        onOpenChange: noop,
        routeHits: [],
        stopHits: [{ cluster: sharedStop, matchedText: "Shared Interchange" }],
        ready: true,
        error: null,
        onSelectRoute: noop,
        onSelectStop: noop,
        onRetry: noop,
        onClearCache: noop,
        regionOf: () => null,
      }),
      lang,
    );
    const nearby = render(
      createElement(StopsView, {
        clusters: [sharedStop],
        loading: false,
        error: null,
        position: { label: "Here", source: "default" },
        locationStatus: "idle",
        onTrack: noop,
        onUseDefault: noop,
        locateError: null,
        pinRows: [],
        savedCount: 0,
        onMovePin: noop,
        onRemovePin: noop,
        onSelect: noop,
        onRetry: noop,
        onClearCache: noop,
        now: 0,
        routes: [],
        onTraceDeparture: noop,
      }),
      lang,
    );
    for (const html of [search, nearby]) {
      expect(html).toContain("bg-danger-soft text-danger");
      expect(html).toContain("bg-warn-soft text-warn");
      expect(html).toContain(lang === "en" ? ">KMB<" : ">九巴<");
      expect(html).toContain(lang === "en" ? ">LWB<" : ">龍運<");
      expect(html.match(/Shared Interchange|共用轉車站/g)).toHaveLength(1);
    }
    expect(sharedStop.operators).toEqual(["KMB"]);
    expect(sharedStop.poles).toHaveLength(1);
  },
);

it.each(["en", "tc"] as const)(
  "shows both companies in the same stop detail header in %s",
  (lang) => {
    const client = new QueryClient({
      defaultOptions: { queries: { enabled: false, retry: false } },
    });
    const index: StopIndex = {
      generatedAt: "",
      counts: {},
      stops: [ownPole],
      gmbRoutes: [],
      ctbStopRoutes: {},
      gmbByKey: new Map(),
      ctbByRoute: new Map(),
      nlbStopRoutes: {},
      nlbByRouteId: new Map(),
      byKey: new Map([["KMB:native-pole", ownPole]]),
    };
    const html = render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(StopDetailView, {
          cluster: sharedStop,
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
      ),
      lang,
    );
    expect(html).toContain(lang === "en" ? ">KMB<" : ">九巴<");
    expect(html).toContain(lang === "en" ? ">LWB<" : ">龍運<");
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    client.clear();
  },
);
