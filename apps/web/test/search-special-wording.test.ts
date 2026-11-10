// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RouteEntry, RouteSearchHit } from "@hkbus/core";
import { LanguageProvider } from "../src/i18n.js";
import { SearchBox } from "../src/views/StopSearch.js";

/*
 * A search row is where a rider chooses between journeys of one number, so the words that say
 * *which* journey this is wear the same violet as the marks on the board and the line page.
 *
 * The ordinary journey has no such words (§5.6a), and a Citybus note that only says "Circular"
 * describes the route's shape rather than a journey that differs, so both stay grey. No row
 * gets two labels: when the words are printed in violet, the unnamed-journey pill is not.
 */

const names = (en: string, tc = en) => ({ en, tc, sc: null });
const row = (patch: Partial<RouteEntry> = {}): RouteEntry => ({
  operator: "CTB",
  code: "780",
  direction: "O",
  origin: names("Central (Ferry Piers)"),
  destination: names("Chai Wan (East)"),
  ...patch,
});

const noop = () => {};
const htmlOf = (entry: RouteEntry, lang: "en" | "tc" = "en") => {
  vi.stubGlobal("localStorage", { getItem: () => lang });
  const hits: RouteSearchHit[] = [
    { entry, score: 1, match: "code", operators: [entry.operator] },
  ];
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
      }),
    ),
  );
};

const violet = (html: string): string[] => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return [...box.querySelectorAll("span.text-special")].map(
    (span) => span.textContent?.trim() ?? "",
  );
};
const ariaLabel = (html: string): string => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box.querySelector('[role="option"]')?.getAttribute("aria-label") ?? "";
};

afterEach(() => vi.unstubAllGlobals());

describe("a search row's words for a journey that differs", () => {
  it("is violet for a minibus run the operator named, in both languages", () => {
    const en = htmlOf(
      row({ operator: "GMB", code: "54", description: names("Busy Hour", "繁忙時間") }),
    );
    expect(violet(en)).toEqual(["✦ Busy Hour"]);
    const tc = htmlOf(
      row({ operator: "GMB", code: "54", description: names("Busy Hour", "繁忙時間") }),
      "tc",
    );
    expect(violet(tc)).toEqual(["✦ 繁忙時間"]);
    // One name, not a violet word plus a second violet pill.
    expect(ariaLabel(en)).toContain("Busy Hour");
    expect(ariaLabel(en)).not.toContain("✦");
  });

  it("is violet for a Citybus alternate-pattern note, in both languages", () => {
    const entry = row({
      patterns: [{ note: "Express, Mon–Fri only, peak only", noteTc: "特快，只限星期一至五繁忙時間" }],
    });
    expect(violet(htmlOf(entry))).toEqual(["✦ Express, Mon–Fri only, peak only"]);
    expect(violet(htmlOf(entry, "tc"))).toEqual(["✦ 特快，只限星期一至五繁忙時間"]);
  });

  it("is violet for the operator's own description of a special departure", () => {
    const entry = row({ description: names("Morning peak departure", "上午繁忙時間班次") });
    expect(violet(htmlOf(entry))).toEqual(["✦ Morning peak departure"]);
    expect(violet(htmlOf(entry, "tc"))).toEqual(["✦ 上午繁忙時間班次"]);
  });

  it("is violet for a named NLB alternate journey", () => {
    const entry = row({
      operator: "NLB",
      code: "3M",
      special: true,
      description: names("Mui Wo (from Pui O) > Tung Chung Station", "梅窩 (貝澳開) > 東涌站"),
    });
    expect(violet(htmlOf(entry))[0]).toContain("Mui Wo (from Pui O)");
    expect(violet(htmlOf(entry, "tc"))[0]).toContain("梅窩 (貝澳開)");
  });

  it("keeps an unnamed special journey's violet pill", () => {
    const entry = row({ operator: "KMB", code: "5C", serviceType: 2 });
    const html = htmlOf(entry);
    expect(html).toContain("bg-special-soft text-special");
    expect(violet(html).join(" ")).toContain("Special trip");
  });
});

describe("what is not an exception stays grey", () => {
  it("draws no violet for the ordinary journey", () => {
    expect(violet(htmlOf(row({ operator: "KMB", serviceType: 1 })))).toEqual([]);
    expect(violet(htmlOf(row({ operator: "GMB", code: "54" })))).toEqual([]);
    expect(violet(htmlOf(row()))).toEqual([]);
  });

  it("leaves a bare Circular shape note as a grey caption", () => {
    const entry = row({ patterns: [{ note: "Circular", noteTc: "循環" }] });
    expect(violet(htmlOf(entry))).toEqual([]);
    expect(htmlOf(entry)).toContain("Circular");
    expect(violet(htmlOf(entry, "tc"))).toEqual([]);
    expect(htmlOf(entry, "tc")).toContain("循環");
  });
});
