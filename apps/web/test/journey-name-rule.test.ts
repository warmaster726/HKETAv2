// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteEntry, RouteSearchHit } from "@hkbus/core";
import type { StopIndex } from "../src/data/stopIndex.js";
import { LanguageProvider } from "../src/i18n.js";
import { entryMarks } from "../src/lineLabels.js";
import { journeyName } from "../src/ui.js";
import { RouteView } from "../src/views/RouteView.js";
import { SearchBox } from "../src/views/StopSearch.js";

/*
 * One journey, one name, in every place the app says which journey it is (§5.6/§5.6b).
 *
 * The operator's own description where it published one, the variant's own label where it did
 * not, nothing at all for the bound's standard journey. A Citybus special departure is published
 * as a description on a row with no service type and no pattern number: asking `isSpecialVariant`
 * used to leave it out of the line view's switch and unmarked in search, while the same row's
 * words appeared on the stop board. A timetable description that only says when the route runs is
 * the opposite case: it was wrongly painted violet and left its bound with no standard.
 */

vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn() }));
beforeEach(() => {
  vi.mocked(useQuery).mockReset();
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: unknown[] }) =>
    options.queryKey[0] === "route-running"
      ? { data: { standard: true, specials: [] }, isLoading: false, isError: false }
      : { data: undefined, isLoading: false, isError: false }) as typeof useQuery);
});

const names = (en: string, tc = en) => ({ en, tc, sc: null });
const noop = () => {};
const index = {
  gmbByKey: new Map(),
  ctbByRoute: new Map(),
  nlbByRouteId: new Map(),
  stops: [],
  byKey: new Map(),
} as unknown as StopIndex;

const ordinary = (patch: Partial<RouteEntry> = {}): RouteEntry => ({
  operator: "CTB",
  code: "15C",
  direction: "I",
  origin: names("Central (Hong Kong Observation Wheel)"),
  destination: names("Central (Hong Kong Observation Wheel)"),
  ...patch,
});

const described: RouteEntry = ordinary({
  description: names(
    "Sundays & public holidays, not via Ice House St",
    "星期日及公眾假期，不經雪廠街",
  ),
});

const searchHtml = (
  entry: RouteEntry,
  lang: "en" | "tc" = "en",
  catalogue: RouteEntry[] = [entry],
) => {
  vi.stubGlobal("localStorage", { getItem: () => lang });
  const hits: RouteSearchHit[] = [{ entry, score: 1, match: "code", operators: [entry.operator] }];
  return renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(SearchBox, {
        query: entry.code,
        onQueryChange: noop,
        open: true,
        onOpenChange: noop,
        routeHits: hits,
        stopHits: [],
        ready: true,
        error: null,
        onSelectRoute: noop,
        onSelectStop: noop,
        onRetry: noop,
        onClearCache: noop,
        regionOf: () => null,
        catalogue,
      }),
    ),
  );
};

const routeHtml = (
  variants: RouteEntry[],
  lang: "en" | "tc" = "en",
  entry: RouteEntry = variants[0]!,
) => {
  vi.stubGlobal("localStorage", { getItem: () => lang });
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
        operators: [entry.operator],
        directions: { O: entry, I: null },
        anchor: null,
        backLabel: "Stops",
        onBack: noop,
        onSwitchDirection: noop,
        onSwitchVariant: noop,
        onOpenStop: noop,
        onClearAnchor: noop,
      }),
    ),
  );
};

const boxOf = (html: string): HTMLElement => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box;
};
const textOf = (html: string, selector: string): string[] =>
  [...boxOf(html).querySelectorAll(selector)].map((node) => node.textContent?.trim() ?? "");
const captionOf = (html: string): string => {
  const caption = boxOf(html).querySelector('[role="option"] p:nth-of-type(2)');
  caption?.querySelector("span.bg-special-soft.text-special")?.remove();
  return caption?.textContent?.trim() ?? "";
};

afterEach(() => vi.unstubAllGlobals());

describe("one name for one journey", () => {
  it("uses the operator's words where published and the variant's label where not", () => {
    expect(journeyName(ordinary(), [ordinary()], "en")).toBe("");
    expect(journeyName(described, [ordinary(), described], "en")).toBe(
      "Sundays & public holidays, not via Ice House St",
    );
    expect(journeyName(described, [ordinary(), described], "tc")).toBe(
      "星期日及公眾假期，不經雪廠街",
    );
    const special: RouteEntry = ordinary({ operator: "KMB", code: "5C", serviceType: 2 });
    expect(
      journeyName(
        special,
        [ordinary({ operator: "KMB", code: "5C", serviceType: 1 }), special],
        "en",
      ),
    ).toBe("Special trip");
  });

  it("marks a Citybus special departure that only a description distinguishes", () => {
    expect(entryMarks(ordinary(), [ordinary()], "en")).toEqual([]);
    expect(entryMarks(described, [ordinary(), described], "en")).toEqual([
      { reason: "service", text: "Sundays & public holidays, not via Ice House St", special: true },
    ]);
  });
});

describe("search results", () => {
  it("draw one violet pill with the journey's words, not coloured prose", () => {
    const html = searchHtml(described, "en", [ordinary(), described]);
    expect(textOf(html, "span.bg-special-soft.text-special")).toEqual([
      "Sundays & public holidays, not via Ice House St",
    ]);
    // The pill wraps rather than truncating: the whole description is readable.
    expect(
      boxOf(html).querySelector("span.bg-special-soft.text-special span")?.className,
    ).toContain("break-words");
    expect(html).not.toContain("font-semibold text-special");
    // The words are not printed a second time in the grey caption.
    expect(captionOf(html)).not.toContain("Sundays");
  });

  it("keeps long destinations and route notes visible in the open result list", () => {
    const destination = "Kai Tak Cruise Terminal (Public Transport Interchange East)";
    const note = "This service operates via Kowloon Bay and additional stops on selected days";
    const html = searchHtml(
      ordinary({
        destination: names(destination),
        description: names(note),
      }),
    );
    const option = boxOf(html).querySelector('[role="option"]');
    expect(option?.textContent).toContain(destination);
    expect(option?.textContent).toContain(note);
    expect(option?.querySelector(".truncate, .line-clamp-2")).toBeNull();
  });

  it("keeps the ordinary journey unnamed and leaves route notes grey", () => {
    expect(searchHtml(ordinary())).not.toContain("text-special");
    const express = ordinary({ patterns: [{ note: "Express", noteTc: "特快" }] });
    const html = searchHtml(express);
    expect(html).toContain("Express");
    expect(html).not.toContain("text-special");
    expect(
      searchHtml(ordinary({ patterns: [{ note: "Circular", noteTc: "循環" }] })),
    ).not.toContain("text-special");
  });

  it("uses the minibus run's own name and the Chinese words on a Chinese screen", () => {
    const plain = ordinary({ operator: "GMB", code: "54", routeId: 1, routeSeq: 1 });
    const gmb = ordinary({
      operator: "GMB",
      code: "54",
      routeId: 1,
      routeSeq: 1,
      description: names("Short working", "短程班次"),
    });
    expect(searchHtml(gmb, "en", [plain, gmb]).includes("Short working")).toBe(true);
    expect(
      textOf(searchHtml(gmb, "tc", [plain, gmb]), "span.bg-special-soft.text-special"),
    ).toEqual(["短程班次"]);
  });

  it("keeps a schedule description grey and does not call the ordinary journey special", () => {
    const plain = ordinary({ operator: "GMB", code: "54", routeId: 1, routeSeq: 1 });
    const busy = ordinary({
      operator: "GMB",
      code: "54",
      routeId: 1,
      routeSeq: 1,
      description: names("Busy Hour", "繁忙時間"),
    });
    const html = searchHtml(busy, "en", [plain, busy]);
    expect(textOf(html, "span.bg-special-soft.text-special")).toEqual([]);
    expect(captionOf(html)).toContain("Busy Hour");
    expect(html).not.toContain("Standard");
  });

  it("elects a lone published special row as its bound's standard, without a stand-in name", () => {
    const lone = ordinary({
      operator: "GMB",
      code: "22S",
      routeId: 1,
      routeSeq: 1,
      description: names("Special departure", "特別班次"),
    });
    const html = searchHtml(lone, "en", [lone]);
    expect(textOf(html, "span.bg-special-soft.text-special")).toEqual([]);
    // The operator's words remain as a grey route note, not a violet journey name.
    expect(captionOf(html)).toContain("Special departure");
    expect(html).not.toContain("Standard");
    // A single published row has no selector choice to make.
    expect(routeHtml([lone])).not.toContain('aria-label="Service option"');
  });
});

describe("the line view", () => {
  it("uses compact numbered CTB pattern pills and reveals the selected pattern's full label", () => {
    const base = ordinary();
    const routeVariant = { ...described, variant: 1 };
    // Open the described row while keeping the published order standard-first.
    const html = routeHtml([base, routeVariant], "en", routeVariant);
    const group =
      html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
    expect(textOf(html, '[role="group"][aria-label="Service option"] button')).toEqual([
      "Pattern 1",
      "Pattern 2",
    ]);
    expect(html).toContain("Selected pattern · Pattern 2");
    expect(html).toContain("Sundays &amp; public holidays, not via Ice House St");
    // The compact header badge and pill retain the special-pattern styling without the long text.
    expect(textOf(html, "span.bg-special-soft.text-special")).toEqual(["Pattern 2"]);
    expect(textOf(html, "button.bg-special-soft.text-special").join(" ")).toContain("Pattern 2");
    expect(group).toContain(
      'aria-label="Pattern 2: Sundays &amp; public holidays, not via Ice House St"',
    );
  });

  it("keeps a one-journey line simple and numbers KMB choices with the selected original label", () => {
    expect(routeHtml([ordinary()])).not.toContain('aria-label="Service option"');

    const base: RouteEntry = ordinary({ operator: "KMB", code: "5C", serviceType: 1 });
    const special: RouteEntry = { ...base, serviceType: 2 };
    const html = routeHtml([base, special], "en", special);
    expect(html).toContain('aria-label="Service option"');
    expect(textOf(html, '[role="group"][aria-label="Service option"] button')).toEqual([
      "Pattern 1",
      "Pattern 2",
    ]);
    expect(html).toContain("Selected pattern · Pattern 2");
    expect(html).toContain("Special trip");
    expect(textOf(html, "button.bg-special-soft.text-special").join(" ")).toContain("Pattern 2");
    expect(routeHtml([base, special], "tc", special)).toContain("走線 2");
  });
});
