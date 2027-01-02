import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlannedJourney, TripPlan } from "../src/data/planner.js";
import { LanguageProvider } from "../src/i18n.js";
import { JourneyCard } from "../src/views/TripPlannerView.js";

const plan = {
  baseMs: Date.UTC(2027, 0, 2, 1, 30),
  nodeNames: new Map([
    ["KMB:A", { en: "Wellington Street", tc: "威靈頓街" }],
    ["KMB:B", { en: "Queen's Road Central", tc: "皇后大道中" }],
  ]),
} as unknown as TripPlan;

function transferJourney(from: string, to: string, metres: number): PlannedJourney {
  return {
    id: "j0",
    legs: [
      {
        kind: "ride",
        pattern: {
          id: "KMB:1",
          mode: "bus",
          operator: "KMB",
          label: "1",
          destination: { en: "End", tc: "終" },
          stops: ["KMB:A", from],
          cumMin: [0, 1],
          waitMin: 3,
          fareHkd: 5,
        },
        boardNode: "KMB:A",
        alightNode: from,
        boardIndex: 0,
        alightIndex: 1,
        waitMin: 3,
        rideMin: 1,
        segments: 1,
      },
      {
        kind: "walk",
        purpose: "transfer",
        from,
        to,
        metres,
        minutes: metres / 75,
        bufferMin: 2,
      },
    ],
    rides: 2,
    transfers: 1,
    departMin: 0,
    arriveMin: 8,
    totalMin: 8,
    walkMin: metres / 75,
    waitMin: 0,
    rideMin: 0,
    bufferMin: 2,
    fareParts: [],
    fareHkd: null,
    discountHkd: 0,
    fareCaveats: [],
    serviceUnchecked: [],
  };
}

function render(journey: PlannedJourney, lang: "en" | "tc" = "en") {
  vi.stubGlobal("localStorage", { getItem: () => lang, setItem: () => undefined });
  return renderToStaticMarkup(
    createElement(LanguageProvider, null, createElement(JourneyCard, { journey, plan })),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("trip planner transfer walk copy", () => {
  it("names the stop walked to when the transfer is between different stops", () => {
    const html = render(transferJourney("KMB:A", "KMB:B", 400));
    expect(html).toContain("Walk about 5 min to Queen&#x27;s Road Central to change");
    expect(html).not.toContain("Change here");
    const tc = render(transferJourney("KMB:A", "KMB:B", 400), "tc");
    expect(tc).toContain("步行約 5 分鐘至");
    expect(tc).toContain("皇后大道中");
    expect(tc).not.toContain("在此轉乘");
  });

  it("keeps the short 'Change here' wording for a transfer at the same stop", () => {
    const html = render(transferJourney("KMB:A", "KMB:A", 0));
    expect(html).toContain("Change here");
    expect(html).not.toContain("Walk about");
  });
});
