import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RouteEntry, RouteSearchHit } from "@hkbus/core";
import { LanguageProvider } from "../src/i18n.js";
import { SearchBox } from "../src/views/StopSearch.js";

/*
 * The panel says what the field understood.
 *
 * A company word is a filter, not a term: "NT GMB 69" narrows the list to the New Territories
 * minibus's 69, and the caption says so because the rows themselves only name their company.
 * A company on its own is not a search yet, so the panel asks for the missing half instead of
 * claiming that nothing matches at a rider who has not finished typing.
 */

const names = (en: string) => ({ en, tc: en, sc: null });
const gmb69: RouteEntry = {
  operator: "GMB",
  code: "69",
  direction: "O",
  routeId: 9001,
  routeSeq: 1,
  origin: names("Sheung Shui"),
  destination: names("Tai Po"),
};

const render = (query: string, entries: RouteEntry[] = []) => {
  const hits: RouteSearchHit[] = entries.map((entry) => ({
    entry,
    score: 0,
    match: "code",
    operators: [entry.operator],
  }));
  return renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(SearchBox, {
        query,
        onQueryChange: () => {},
        open: true,
        onOpenChange: () => {},
        routeHits: hits,
        stopHits: [],
        ready: true,
        error: null,
        onSelectRoute: () => {},
        onSelectStop: () => {},
        onRetry: () => {},
        onClearCache: () => {},
        regionOf: () => "NT",
      }),
    ),
  );
};

describe("the search panel and combined queries", () => {
  it("names the company a query narrowed the list to", () => {
    const html = render("NT GMB 69", [gmb69]);
    expect(html).toContain("Showing NT Minibus only");
    expect(html).toContain("Sheung Shui");
  });

  it("shows the English caption for a company without a region", () => {
    const ctb: RouteEntry = {
      ...gmb69,
      operator: "CTB",
      code: "69",
      routeId: undefined,
      routeSeq: undefined,
    };
    expect(render("citybus 69", [ctb])).toContain("Showing Citybus only");
  });

  it("asks for the missing number or place instead of reporting no result", () => {
    const html = render("citybus");
    expect(html).toContain("Add a route number or a destination");
    expect(html).not.toContain("Nothing matches");
  });
});
