import { readFileSync } from "node:fs";
import { expandRouteRow, type StopInfo } from "@hkbus/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { useQuery } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { RouteEntry } from "@hkbus/core";
import { gmbFareBook, type StopIndex } from "../src/data/stopIndex.js";
import { LanguageProvider } from "../src/i18n.js";
import { RouteView } from "../src/views/RouteView.js";
import type { JointLineChoices } from "../src/data/jointLine.js";

const textOf = (markup: string) => (JSDOM.fragment(markup).textContent ?? "").trim();

vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn() }));
beforeEach(() => {
  Object.assign(gmbFareBook(), { flat: {}, lowest: {}, full: {}, byStop: {} });
  vi.mocked(useQuery).mockReset();
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) =>
    options.queryKey[0] === "route-running"
      ? { data: { standard: true, specials: [] }, isLoading: false, isError: false }
      : { data: undefined, isLoading: false, isError: false }) as typeof useQuery);
});

it.each(["KMB", "LWB", "CTB", "NLB", "GMB"] as const)(
  "uses compact numbered journeys for %s without running-state polling",
  (operator) => {
    const entry: RouteEntry = {
      operator,
      code: "5C",
      direction: "O",
      serviceType: 1,
      ...(operator === "NLB" || operator === "GMB" ? { routeId: 1 } : {}),
      ...(operator === "GMB" ? { routeSeq: 1 } : {}),
      origin: { en: "Origin", tc: "Origin", sc: null },
      destination: { en: "Destination", tc: "Destination", sc: null },
    };
    const alternate: RouteEntry = {
      ...entry,
      ...(operator === "KMB" || operator === "LWB" ? { serviceType: 2 } : { variant: 2 }),
      ...(operator === "NLB" ? { special: true, routeId: 2 } : {}),
      description: { en: "Test alternate", tc: "Test alternate", sc: null },
    };
    const selectedEntry = alternate;
    const index = {
      gmbByKey: new Map(),
      ctbByRoute: new Map(),
      nlbByRouteId: new Map(),
      stops: [],
      byKey: new Map(),
    } as unknown as StopIndex;
    const html = renderToStaticMarkup(
      createElement(
        LanguageProvider,
        null,
        createElement(RouteView, {
          entry: selectedEntry,
          index,
          now: Date.parse("2026-11-01T20:00:00+08:00"),
          origin: { lat: 22.3, lng: 114.17 },
          variants: [entry, alternate],
          operators: [operator],
          directions: { O: entry, I: null },
          anchor: null,
          backLabel: "Stops",
          onBack: () => {},
          onSwitchDirection: () => {},
          onSwitchVariant: () => {},
          onOpenStop: () => {},
          onClearAnchor: () => {},
        }),
      ),
    );
    expect(html).not.toContain("Running now:");
    expect(html).toContain('aria-label="Service option"');
    // Both operators use compact numbered choices; the selected item's full label remains below.
    const variantGroup =
      html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
    const visibleChoices = [...variantGroup.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(
      ([, content]) => textOf(content!),
    );
    expect(visibleChoices).toEqual(["Pattern 1", "Pattern 2"]);
    expect(variantGroup).toContain('aria-label="Pattern 2: Test alternate"');
    expect(html).toContain("Selected pattern · Pattern 2");
    expect(html).toContain("Test alternate");
    expect(variantGroup).toContain("rounded-2xl");
    expect(
      vi.mocked(useQuery).mock.calls.some(([options]) => options.queryKey[0] === "route-running"),
    ).toBe(false);
  },
);

it("shows exact GMB boarding fares beside route stops like franchised routes", () => {
  const routeId = 2000410,
    routeSeq = 1,
    fareKey = `${routeId}|${routeSeq}`;
  Object.assign(gmbFareBook(), {
    flat: {},
    lowest: { [fareKey]: 8 },
    full: { [fareKey]: 14.5 },
    byStop: { [fareKey]: { ids: ["gmb-a", "gmb-b", "gmb-c"], f: [14.5, 8, null] } },
  });
  const stop = (stopId: string, seq: number) => ({
    seq,
    distanceM: 0,
    stop: {
      operator: "GMB",
      stopId,
      name: { en: `GMB stop ${seq}`, tc: `小巴站${seq}`, sc: null },
      lat: 22.3,
      lng: 114.17,
    },
  });
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) =>
    options.queryKey[0] === "route-stops"
      ? {
          data: { rows: [stop("gmb-a", 1), stop("gmb-b", 2), stop("gmb-c", 3)], published: 3 },
          isLoading: false,
          isError: false,
        }
      : { data: undefined, isLoading: false, isError: false }) as typeof useQuery);
  const entry: RouteEntry = {
    operator: "GMB",
    code: "69",
    direction: "O",
    routeId,
    routeSeq,
    fare: 14.5,
    origin: { en: "Cyberport", tc: "數碼港", sc: null },
    destination: { en: "Quarry Bay", tc: "鰂魚涌", sc: null },
  };
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    stops: [],
    byKey: new Map(),
  } as unknown as StopIndex;
  const html = renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(RouteView, {
        entry,
        index,
        now: referenceNow,
        origin: { lat: 22.3, lng: 114.17 },
        variants: [entry],
        operators: ["GMB"],
        directions: { O: entry, I: null },
        anchor: null,
        backLabel: "Stops",
        onBack: () => {},
        onSwitchDirection: () => {},
        onSwitchVariant: () => {},
        onOpenStop: () => {},
        onClearAnchor: () => {},
      }),
    ),
  );
  expect(html).toContain("Full fare $14.5");
  expect(html).toContain("from $8.0");
  expect(html).toContain('title="Fare when boarding here">$14.5</span>');
  expect(html).toContain('title="Fare when boarding here">$8.0</span>');
  expect(html).toContain("GMB stop 3");
  expect([...html.matchAll(/title="Fare when boarding here"/g)]).toHaveLength(2);
});

const referenceNow = Date.parse("2026-11-01T20:00:00+08:00");
const minute = (n: number) => referenceNow + n * 60_000;
function followingHtml({
  upstream = [minute(1), minute(11)],
  anchorWindow = [minute(5), minute(15)],
  downstream = [minute(9), minute(19)],
  now = referenceNow,
  updatedAt = now,
  failed = false,
  anchorKey = "KMB:b",
  anchorSeq = 2 as number | null,
  loading = false,
  fetching = false,
  duplicate = false,
  selectedWindow = undefined as number[] | undefined,
  scheduledAnchor = false,
  scheduledByCall = undefined as Map<string, number[]> | undefined,
  stopNames = ["a", "b", "c"],
  failedCalls = new Set<string>(),
} = {}) {
  const rows = ["a", "b", duplicate ? "b" : "c"].map((id, i) => ({
    seq: i + 1,
    distanceM: 0,
    stop: {
      operator: "KMB",
      stopId: id,
      name: { en: stopNames[i]!, tc: stopNames[i]!, sc: null },
      lat: 22.3,
      lng: 114.17,
    },
  }));
  const byCall = new Map([
    ["KMB:a:1", upstream],
    ["KMB:b:2", anchorWindow],
    [duplicate ? "KMB:b:3" : "KMB:c:3", downstream],
  ]);
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) =>
    options.queryKey[0] === "route-stops"
      ? { data: { rows, published: 3 }, isLoading: false, isError: false, dataUpdatedAt: updatedAt }
      : {
          data: loading
            ? undefined
            : scheduledByCall
              ? { byCall, scheduledByCall, failedCalls }
              : { byCall, failedCalls },
          isLoading: loading,
          isFetching: fetching,
          isError: failed,
          dataUpdatedAt: updatedAt,
        }) as typeof useQuery);
  const entry: RouteEntry = {
    operator: "KMB",
    code: "1",
    direction: "O",
    serviceType: 1,
    origin: { en: "a", tc: "", sc: null },
    destination: { en: "c", tc: "", sc: null },
  };
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    byKey: new Map(),
  } as unknown as StopIndex;
  return renderToStaticMarkup(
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
          stopKey: anchorKey,
          seq: anchorSeq,
          atMs: minute(5),
          ordinal: "Next",
          times: selectedWindow,
          ...(scheduledAnchor ? { scheduled: true } : {}),
        },
        backLabel: "Stops",
        onBack: () => {},
        onSwitchDirection: () => {},
        onSwitchVariant: () => {},
        onOpenStop: () => {},
        onClearAnchor: () => {},
      }),
    ),
  );
}

it("shows future ETAs before and after a middle-stop tap when the feed uniquely matches the departure", () => {
  const html = followingHtml();
  expect(html).toContain(">20:01<");
  expect(html).toContain(">20:05<");
  expect(html).toContain(">20:09<");
  expect(html).not.toContain("There are not enough current arrival times");
});

it("shows full stop names in the detailed route stop list", () => {
  const longName = "Kowloon Bay (Zero Carbon Building and nearby interchange)";
  const html = followingHtml({ stopNames: ["Origin", longName, "Terminus"] });
  expect(html).toContain(
    `class="break-words text-[14px] font-semibold leading-tight">${longName}</p>`,
  );
  expect(html).not.toContain('class="truncate text-[14px] font-semibold leading-tight"');
});

it("covers future ETAs before and after a middle tap without borrowing another departure", () => {
  const ids = ["s1", "s2", "s3", "s4", "s5", "s6"];
  const rows = ids.map((id, i) => ({
    seq: i + 1,
    distanceM: 0,
    stop: {
      operator: "KMB" as const,
      stopId: id,
      name: { en: id, tc: id, sc: null },
      lat: 22.3,
      lng: 114.17,
    },
  }));
  const byCall = new Map(
    ids.map((id, i) => [
      `KMB:${id}:${i + 1}`,
      [minute(5 + i * 4), minute(15 + i * 4), minute(25 + i * 4)],
    ]),
  );
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) =>
    options.queryKey[0] === "route-stops"
      ? {
          data: { rows, published: rows.length },
          isLoading: false,
          isError: false,
          dataUpdatedAt: referenceNow,
        }
      : {
          data: { byCall, failedCalls: new Set<string>() },
          isLoading: false,
          isFetching: false,
          isError: false,
          dataUpdatedAt: referenceNow,
        }) as typeof useQuery);
  const entry: RouteEntry = {
    operator: "KMB",
    code: "1",
    direction: "O",
    serviceType: 1,
    origin: { en: "s1", tc: "s1", sc: null },
    destination: { en: "s6", tc: "s6", sc: null },
  };
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    byKey: new Map(),
  } as unknown as StopIndex;
  const html = renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(RouteView, {
        entry,
        index,
        now: referenceNow,
        origin: { lat: 22.3, lng: 114.17 },
        variants: [entry],
        operators: ["KMB"],
        directions: { O: entry, I: null },
        anchor: { stopKey: "KMB:s3", seq: 3, atMs: minute(23), ordinal: "2nd" },
        backLabel: "Stops",
        onBack: () => {},
        onSwitchDirection: () => {},
        onSwitchVariant: () => {},
        onOpenStop: () => {},
        onClearAnchor: () => {},
      }),
    ),
  );
  for (const followed of [15, 19, 23, 27, 31, 35])
    expect(html).toContain(`>20:${String(followed).padStart(2, "0")}<`);
  for (const other of [33, 37, 41, 45])
    expect(html).not.toContain(`>20:${String(other).padStart(2, "0")}<`);
  expect(html).not.toContain("No current prediction for this departure");
  expect(html).not.toContain("earlier");
  expect(html).not.toContain("No reliable arrival estimate");
});

it("marks an unresolved downstream call as no prediction instead of borrowing another bus", () => {
  const html = followingHtml({ downstream: [] });
  expect(html).toContain('title="No current prediction for this departure"');
  expect(html).not.toContain(">20:09<");
});

it("shows the upstream ETA without an earlier/later departure divider", () => {
  const html = followingHtml();
  expect(html).not.toContain("No reliable arrival estimate");
  expect(html).not.toContain("earlier");
  expect(html).toContain(">20:01<");
});

it("anchors a unique native stop when the ETA and route-list sequence numbers differ", () => {
  const html = followingHtml({ anchorSeq: 1 });
  expect(html).toContain("Following the 20:05 departure");
  expect(html).toContain(">20:05<");
  expect(html).toContain(">20:09<");
  expect(html).not.toContain("There are not enough current arrival times");
});

it("leaves a gap for excessive isolated-prediction drift instead of rolling to a later bus", () => {
  const html = followingHtml({ anchorWindow: [minute(7)] });
  expect(html).toContain("Following the 20:05 departure");
  expect(html).toContain("There are not enough current arrival times");
  expect(html).not.toContain(">20:05<");
  expect(html).not.toContain(">20:07<");
  expect(html).not.toContain(">20:09<");
});

it("never shows the expired original selection or another bus as an earlier departure", () => {
  const html = followingHtml({ now: minute(9) });
  expect(html).toContain("There are not enough current arrival times");
  expect(html).not.toContain(">20:05<");
  expect(html).not.toContain(">20:09<");
  expect(html).not.toContain("Earlier prediction");
  expect(html).not.toContain("earlier");
});

it.each([{ failed: true }, { updatedAt: referenceNow - 60_001 }])(
  "does not show cached ETA cells after a failed or stale refresh: %j",
  (options) => {
    const html = followingHtml(options);
    expect(html).toContain("There are not enough current arrival times");
    expect(html).not.toContain(">20:05<");
    expect(html).not.toContain(">20:09<");
  },
);

it("does not attach an absent native anchor to a coincidentally matching sequence number", () => {
  const html = followingHtml({ anchorKey: "KMB:not-on-route" });
  expect(html).toContain("There are not enough current arrival times");
  expect(html).not.toContain(">20:05<");
});

it("does not choose a lap when the tapped repeated pole has no published call sequence", () => {
  const html = followingHtml({ anchorSeq: null, duplicate: true });
  expect(html).toContain("There are not enough current arrival times");
  expect(html).not.toContain(">20:05<");
});

it("leaves a downstream call without a corroborating answer unattributed", () => {
  /*
   * The tapped window holds only this departure and the next call publishes two buses with no
   * pace reading yet: rank alone cannot tell this departure's 20:09 from the following bus's
   * 20:19, and a static timetable never drifts far enough to correct the guess. The cell stays
   * an unattributed gap rather than print the other departure's scheduled time.
   */
  const html = followingHtml({ anchorWindow: [minute(5)], downstream: [minute(9), minute(19)] });
  expect(html).toContain(">20:05<");
  expect(html).not.toContain(">20:09<");
  expect(html).not.toContain(">20:19<");
  // The call did publish times; they simply cannot be this departure's. Saying so is not the
  // same statement as "the operator has nothing here", and the blank cell keeps the difference.
  expect(html).toContain("none can be matched to this departure");
  expect(html).not.toContain("No current prediction for this departure");
});

it("updates the tapped ETA when its captured window supports a bounded prediction shift", () => {
  const html = followingHtml({
    anchorWindow: [minute(7), minute(17)],
    selectedWindow: [minute(5), minute(15)],
  });
  expect(html).toContain("Following the 20:05 departure");
  expect(html).toContain(">20:07<");
  expect(html).toContain(">20:09<");
  expect(html).toContain("Matched from arrival times");
  expect(html).not.toContain("≈");
  expect(html).not.toContain("Best-effort following:");
  expect(html).not.toContain("Hover a time for its status.");
  expect(html).not.toContain("There are not enough current arrival times");
});

it("shows upstream ETAs only while those earlier calls are still ahead of the bus", () => {
  const html = followingHtml({
    upstream: [minute(1), minute(11)],
    anchorWindow: [minute(5), minute(15)],
    downstream: [minute(9), minute(19)],
  });
  expect(html).toContain(">20:01<");
  expect(html).toContain(">20:05<");
  expect(html).toContain(">20:09<");
  expect(html).toContain("not live bus tracking");
  expect(html).not.toContain(">est.<");
  expect(html).not.toContain("Estimated");
  expect(html).not.toContain("est.");
  expect(html).toContain("Times ahead follow this departure’s current predictions.");
  expect(html).not.toContain(">20:19<");
});

it("omits approximation markers and the matching explanation without removing useful stop times", () => {
  const html = followingHtml();
  expect(html).not.toContain("≈");
  expect(html).not.toContain("Best-effort following:");
  expect(html).not.toContain("The heading keeps your original selection.");
  expect(html).toContain("Following the 20:05 departure");
  expect(html).toContain(">20:01<");
  expect(html).toContain(">20:05<");
  expect(html).toContain(">20:09<");
});

it.each(["en", "tc"] as const)(
  "renders every published NLB partial-service flag in %s using native stop IDs",
  (lang) => {
    const raw = JSON.parse(
      readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
    );
    const directory = JSON.parse(
      readFileSync(new URL("../../../data/stops.index.json", import.meta.url), "utf8"),
    );
    const entries: RouteEntry[] = raw.routes
      .filter((r: { o: string }) => r.o === "NLB")
      .map(expandRouteRow);
    const stops: StopInfo[] = directory.stops
      .filter((s: { o: string }) => s.o === "NLB")
      .map((s: { id: string; n: string[]; lat: number; lng: number }) => ({
        operator: "NLB",
        stopId: s.id,
        name: { en: s.n[0]!, tc: s.n[1]!, sc: s.n[2] ?? null },
        lat: s.lat,
        lng: s.lng,
      }));
    const byKey = new Map(stops.map((s) => [`NLB:${s.stopId}`, s]));
    const index = {
      gmbByKey: new Map(),
      ctbByRoute: new Map(),
      nlbByRouteId: new Map(directory.nlbJourneys.map((j: { routeId: number }) => [j.routeId, j])),
      byKey,
      stops,
    } as unknown as StopIndex;
    const wording = lang === "tc" ? "只限部分班次" : "Some departures only";
    let total = 0;
    vi.stubGlobal("localStorage", { getItem: () => lang });
    try {
      for (const entry of entries) {
        const rows = entry.stops!.map((id, i) => ({
          seq: i + 1,
          distanceM: 0,
          stop: byKey.get(`NLB:${id}`)!,
        }));
        vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) =>
          options.queryKey[0] === "route-stops"
            ? { data: { rows, published: rows.length }, isLoading: false, isError: false }
            : { data: undefined, isLoading: false, isError: false }) as typeof useQuery);
        const html = renderToStaticMarkup(
          createElement(
            LanguageProvider,
            null,
            createElement(RouteView, {
              entry,
              index,
              now: referenceNow,
              origin: { lat: 22.3, lng: 114.17 },
              variants: [entry],
              operators: ["NLB"],
              directions: { O: entry, I: null },
              anchor: null,
              backLabel: "Stops",
              onBack: () => {},
              onSwitchDirection: () => {},
              onSwitchVariant: () => {},
              onOpenStop: () => {},
            }),
          ),
        );
        const renderedRows = html
          .split("</li>")
          .filter((row) => row.includes('<li><button type="button"'))
          .map((row) => `${row}</li>`);
        expect(renderedRows, `NLB ${entry.code}, native journey ${entry.routeId}`).toHaveLength(
          rows.length,
        );
        for (let i = 0; i < rows.length; i++) {
          const stopId = rows[i]!.stop.stopId;
          const expected = entry.optionalStops?.includes(stopId) ?? false;
          const actual = renderedRows[i]!.includes(`>${wording}</p>`);
          expect(actual, `NLB ${entry.code}, journey ${entry.routeId}, stop ${stopId}`).toBe(
            expected,
          );
          if (actual) total++;
        }
      }
      expect(total).toBe(57);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("shows animated following loading feedback and ETA placeholders while the first timeline loads", () => {
  const html = followingHtml({ loading: true, fetching: true });
  expect(html).toContain('role="status"');
  expect(html).toContain("Tracing…");
  expect(html).toContain("animate-spin");
  expect(html).toContain("animate-pulse");
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain("motion-reduce:animate-none");
  expect(html).not.toContain("There are not enough current arrival times");
});

it("shows refresh activity without removing usable native-call times", () => {
  const html = followingHtml({ fetching: true });
  expect(html).toContain("animate-spin");
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain(">20:01<");
  expect(html).toContain(">20:05<");
  expect(html).toContain(">20:09<");
});

it("does not attach a numbered anchor to a different unique native call", () => {
  const html = followingHtml({ anchorSeq: 99 });
  expect(html).toContain("There are not enough current arrival times");
  expect(html).not.toContain(">20:05<");
});

const renderVariantSwitch = (variants: RouteEntry[]) => {
  const entry = variants[0]!;
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    stops: [],
    byKey: new Map(),
  } as unknown as StopIndex;
  return renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(RouteView, {
        entry,
        index,
        now: Date.parse("2026-11-01T20:00:00+08:00"),
        origin: { lat: 22.3, lng: 114.17 },
        variants,
        operators: ["KMB"],
        directions: { O: entry, I: null },
        anchor: null,
        backLabel: "Stops",
        onBack: () => {},
        onSwitchDirection: () => {},
        onSwitchVariant: () => {},
        onOpenStop: () => {},
        onClearAnchor: () => {},
      }),
    ),
  );
};

it("keeps a one-journey line simple and numbers KMB journey choices", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "5C",
    direction: "O",
    serviceType: 1,
    origin: { en: "Origin", tc: "Origin", sc: null },
    destination: { en: "Destination", tc: "Destination", sc: null },
  };
  expect(renderVariantSwitch([entry])).not.toContain('aria-label="Service option"');

  const special: RouteEntry = { ...entry, serviceType: 2 };
  const html = renderVariantSwitch([entry, special]);
  expect(html).toContain('aria-label="Service option"');
  const variantGroup =
    html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  const visibleChoices = [...variantGroup.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(
    ([, content]) => textOf(content!),
  );
  expect(visibleChoices).toEqual(["Pattern 1", "Pattern 2"]);
  expect(variantGroup).toContain('aria-label="Pattern 2: Special trip"');
  expect(variantGroup).toContain("bg-special-soft");
});

it("numbers KMB journey choices in Traditional Chinese too", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "5C",
    direction: "O",
    serviceType: 1,
    origin: { en: "Origin", tc: "起點", sc: null },
    destination: { en: "Destination", tc: "終點", sc: null },
  };
  const special: RouteEntry = { ...entry, serviceType: 2 };
  vi.stubGlobal("localStorage", { getItem: () => "tc" });
  try {
    const html = renderVariantSwitch([entry, special]);
    const visibleChoices = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)]
      .map(([, content]) => textOf(content!))
      .filter((label) => label.startsWith("走線 "));
    expect(visibleChoices).toEqual(["走線 1", "走線 2"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows the standard option on a joint-line selector without marking it violet", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "101",
    direction: "O",
    serviceType: 1,
    origin: { en: "Origin", tc: "Origin", sc: null },
    destination: { en: "Destination", tc: "Destination", sc: null },
  };
  const special: RouteEntry = { ...entry, serviceType: 2 };
  const joint: JointLineChoices = {
    axisKind: "bound",
    axes: [
      { id: "axis", label: "Outbound", title: "Origin → Destination", active: true, row: entry },
    ],
    journeys: [
      { id: "standard", label: "Standard", special: false, reason: null, active: true, row: entry },
      {
        id: "special",
        label: "Special trip",
        special: true,
        reason: "service",
        active: false,
        row: special,
      },
    ],
  };
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    stops: [],
    byKey: new Map(),
  } as unknown as StopIndex;
  const html = renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(RouteView, {
        entry,
        index,
        now: Date.parse("2026-11-01T20:00:00+08:00"),
        origin: { lat: 22.3, lng: 114.17 },
        variants: [entry, special],
        operators: ["KMB", "CTB"],
        directions: { O: entry, I: null },
        joint,
        anchor: null,
        backLabel: "Stops",
        onBack: () => {},
        onSwitchDirection: () => {},
        onSwitchVariant: () => {},
        onOpenStop: () => {},
        onClearAnchor: () => {},
      }),
    ),
  );
  const group =
    html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  const visibleChoices = [...group.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(
    ([, content]) => textOf(content!),
  );
  expect(visibleChoices).toEqual(["Pattern 1", "Pattern 2"]);
  expect(group).toContain('aria-label="Pattern 2: Special trip"');
  expect(group).toContain("bg-special-soft");
  const standardPill = group.match(/<button[^>]*>Pattern 1<\/button>/)?.[0] ?? "";
  expect(standardPill).not.toContain("bg-special-soft");
});

it("numbers long joint Citybus pattern labels and shows the selected wording below the selector", () => {
  const base: RouteEntry = {
    operator: "CTB",
    code: "6",
    direction: "O",
    variant: undefined,
    origin: { en: "Origin", tc: "起點", sc: null },
    destination: { en: "Destination", tc: "終點", sc: null },
  };
  const longLabel = "Sunday and public-holiday service via the scenic coastal road";
  const special: RouteEntry = {
    ...base,
    variant: 2,
    description: { en: longLabel, tc: "星期日及公眾假期經海旁路線", sc: null },
  };
  const joint: JointLineChoices = {
    axisKind: "bound",
    axes: [
      { id: "axis", label: "Outbound", title: "Origin → Destination", active: true, row: special },
    ],
    journeys: [
      { id: "standard", label: "Standard", special: false, reason: null, active: false, row: base },
      { id: "p2", label: longLabel, special: true, reason: "pattern", active: true, row: special },
    ],
  };
  const index = {
    gmbByKey: new Map(),
    ctbByRoute: new Map(),
    nlbByRouteId: new Map(),
    stops: [],
    byKey: new Map(),
  } as unknown as StopIndex;
  const html = renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(RouteView, {
        entry: special,
        index,
        now: Date.parse("2026-11-01T20:00:00+08:00"),
        origin: { lat: 22.3, lng: 114.17 },
        variants: [base, special],
        operators: ["KMB", "CTB"],
        directions: { O: special, I: null },
        joint,
        anchor: null,
        backLabel: "Stops",
        onBack: () => {},
        onSwitchDirection: () => {},
        onSwitchVariant: () => {},
        onOpenStop: () => {},
        onClearAnchor: () => {},
      }),
    ),
  );
  const group =
    html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  const buttonLabels = [...group.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(
    ([, content]) => textOf(content!),
  );
  expect(buttonLabels).toEqual(["Pattern 1", "Pattern 2"]);
  expect(html).toContain("Selected pattern · Pattern 2");
  expect(html).toContain(longLabel);
  const groupOpening = html.match(/<div role="group" aria-label="Service option"[^>]*>/)?.[0] ?? "";
  const selectedPill = group.match(/<button[^>]*aria-label="Pattern 2:[^>]*>/)?.[0] ?? "";
  expect(groupOpening).toContain("rounded-2xl");
  expect(selectedPill).toContain("rounded-2xl");
  expect(selectedPill).toContain(
    'aria-label="Pattern 2: Sunday and public-holiday service via the scenic coastal road"',
  );
});

it("shows a failed downstream lookup separately from a successful empty window", () => {
  const empty = followingHtml({ downstream: [] });
  const failed = followingHtml({ downstream: [], failedCalls: new Set(["KMB:c:3"]) });
  expect(empty).not.toContain("Update failed");
  expect(failed).toContain("Update failed");
  expect(failed).toContain(">20:05<");
  expect(failed).not.toContain(">20:09<");
});

it("never presents a timetable reprint in a followed chain as a live arrival", () => {
  /*
   * The tapped row was a timetable departure. Its downstream calls are reprinted timetable
   * minutes: the same minute at every call, in the same order. The line view shows them — they
   * are this departure's own published times — but it says a scheduled departure is not a
   * tracked bus, and the numbers are coloured as scheduled times rather than live ones. No
   * visible "timetable" wording is printed beside them on this page.
   */
  const downstreamKey = "KMB:c:3";
  const html = followingHtml({
    anchorWindow: [minute(5)],
    downstream: [minute(5)],
    scheduledAnchor: true,
    scheduledByCall: new Map([
      ["KMB:a:1", [minute(1)]],
      ["KMB:b:2", [minute(5)]],
      [downstreamKey, [minute(5)]],
    ]),
  });
  expect(html).toContain("This is a scheduled departure, not a tracked bus");
  // Each reprinted call is coloured and accessibly a scheduled time, not a live arrival,
  // and no "timetable" wording is printed beside it. Its status is the tooltip (and the
  // screen-reader text carrying the same words).
  expect(html).toContain('class="text-warn"');
  expect(html).not.toContain("timetable");
  expect(html).not.toContain("Timetable");
  expect(html).toContain("Scheduled time — not a live prediction");
  expect(html).toContain('title="Scheduled time — not a live prediction"');
});

it("keeps live predictions labelled as live in a followed chain", () => {
  const html = followingHtml();
  expect(html).toContain("Times ahead follow this departure’s current predictions");
  expect(html).not.toContain("This is a scheduled departure, not a tracked bus");
  expect(html).toContain("Matched from arrival times");
  expect(html).toContain('title="Matched from arrival times');
});

it("says when a followed call published times that cannot be this departure, not that it is empty", () => {
  /*
   * The middle call publishes two buses, neither of which can be the tapped departure without a
   * pace to corroborate it. The cell is a gap either way; the difference between "no prediction"
   * and "predictions that are not this bus" is the difference between waiting and not believing
   * the chain, so the two blanks are labelled separately.
   */
  const html = followingHtml({ anchorWindow: [minute(5)], downstream: [minute(9), minute(19)] });
  expect(html).toContain("none can be matched to this departure");
});
