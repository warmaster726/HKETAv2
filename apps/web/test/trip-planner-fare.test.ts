import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlannedJourney } from "@hkbus/core";
import { LanguageProvider } from "../src/i18n.js";
import { FareBreakdown } from "../src/views/TripPlannerView.js";

function journey(partial: Partial<PlannedJourney>): PlannedJourney {
  return {
    id: "j",
    legs: [],
    rides: 2,
    transfers: 1,
    totalMin: 40,
    walkMin: 5,
    waitMin: 8,
    rideMin: 20,
    bufferMin: 4,
    fareParts: [],
    fareHkd: 20.1,
    discountHkd: 0.5,
    fareCaveats: [],
    serviceUnchecked: [],
    ...partial,
  };
}

afterEach(() => vi.unstubAllGlobals());

/** The language provider reads the stored choice, so the wanted language is stored for the test. */
function render(value: PlannedJourney, lang: "en" | "tc" = "en") {
  vi.stubGlobal("localStorage", { getItem: () => lang, setItem: () => undefined });
  return renderToStaticMarkup(
    createElement(LanguageProvider, null, createElement(FareBreakdown, { journey: value })),
  );
}

describe("trip planner fare breakdown", () => {
  it("shows the payable total, the modelled discount and each part", () => {
    const html = render(
      journey({
        fareParts: [
          { label: "GMB 1", fareHkd: 9.9, discountHkd: 0 },
          { label: "MTR TST→CEN", fareHkd: 9.6, discountHkd: 0.5 },
        ],
      }),
    );
    expect(html).toContain("$20.1");
    expect(html).toContain("interchange discount −$0.5");
    expect(html).toContain("MTR TST→CEN:");
    expect(html).toContain("(−$0.5)");
  });

  it("shows unknown as unknown, never as a zero fare", () => {
    const html = render(journey({ fareHkd: null, discountHkd: 0 }));
    expect(html).not.toContain("$0.0");
    expect(html).toContain("Fare not published");
  });

  it("lists each caveat that limits the fare", () => {
    const html = render(
      journey({
        fareHkd: 16.6,
        discountHkd: 0,
        fareCaveats: ["adultFullFare", "franchisedInterchange", "busTransfer"],
      }),
    );
    expect(html).toContain("Adult full fares are shown");
    expect(html).toContain("designated routes and stations");
    expect(html).toContain("bus-to-bus interchange discount");
  });

  it("renders a Traditional Chinese caveat, not the English wording", () => {
    const html = render(journey({ fareCaveats: ["busTransfer"] }), "tc");
    expect(html).toContain("未計巴士與巴士之間的轉乘優惠");
    expect(html).not.toContain("No bus-to-bus");
  });

  it("renders nothing for a walk-only journey", () => {
    expect(render(journey({ rides: 0, fareHkd: 0, discountHkd: 0 }))).toBe("");
  });
});
