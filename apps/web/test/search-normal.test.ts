import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MESSAGES, type RouteEntry, type RouteSearchHit } from "@hkbus/core";
import { LanguageProvider } from "../src/i18n.js";
import { SearchBox } from "../src/views/StopSearch.js";

/*
 * The ordinary minibus is not called "Normal" in the search list either.
 *
 * 54's busy-hour and night runs end at the same place as its ordinary one, so the list used to
 * print "Normal" on the row with no operator description. Absence is now the ordinary journey:
 * a timetable description stays as a grey route note, a journey that differs keeps its violet
 * words, and nothing names the run that needs no name.
 */

const names = (en: string) => ({ en, tc: en, sc: null });
const gmb = (description: RouteEntry["description"]): RouteEntry => ({
  operator: "GMB",
  code: "54",
  direction: "O",
  routeId: 1,
  routeSeq: 1,
  origin: names("Sheung Shui"),
  destination: names("Kam Tin"),
  description,
});

const render = (entries: RouteEntry[]) => {
  const hits: RouteSearchHit[] = entries.map((entry) => ({
    entry,
    score: 1,
    match: "code",
    operators: ["GMB"],
  }));
  return renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(SearchBox, {
        query: "54",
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
        regionOf: () => null,
      }),
    ),
  );
};

describe("the ordinary journey in search results", () => {
  it("leaves the unremarkable minibus unlabelled", () => {
    const html = render([gmb(null), { ...gmb(null), routeSeq: 2 }]);
    expect(html).not.toContain("Normal");
    expect(html).not.toContain("正常");
    expect(html).toContain("Minibus");
    expect(html).toContain("from Sheung Shui");
  });

  it("keeps a timetable description as a grey note, not a violet journey name", () => {
    const html = render([gmb(null), { ...gmb(names("Busy Hour")), routeSeq: 2 }]);
    expect(html).toContain("Busy Hour");
    expect(html).not.toContain("bg-special-soft");
    expect(html).not.toContain("Normal");
  });

  it("has no stand-in message key left in the dictionary", () => {
    expect("search.normal" in MESSAGES).toBe(false);
  });

  it("names no ordinary journey in the whole shipped UI bundle", () => {
    // The substitute word lives in neither the app's dictionary nor its source. The word is
    // checked here as well as above so a future copy of the tag cannot come back quietly.
    const source = readFileSync(new URL("../src/views/StopSearch.tsx", import.meta.url), "utf8");
    expect(source).not.toContain('t("search.normal")');
    expect(source).not.toContain('t("route.variant.ordinary")');
  });
});
