import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@tanstack/react-query";
import type { RailScheduleSnapshot, RailStationIndex } from "../src/data/rail.js";
import { LanguageProvider } from "../src/i18n.js";
import { RailEtaPanel } from "../src/views/RailEtaPanel.js";

vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn() }));

const stationIndex: RailStationIndex = {
  schemaVersion: 1,
  sources: {},
  mtrStations: [
    {
      stationCode: "TSW",
      name: { en: "Tsuen Wan", tc: "荃灣" },
      lat: 22.37352,
      lng: 114.11808,
      lines: ["TWL"],
    },
    {
      stationCode: "CEN",
      name: { en: "Central", tc: "中環" },
      lat: 22.28215,
      lng: 114.15768,
      lines: ["TWL"],
    },
  ],
  lightRailStops: [],
};

function renderPanel(snapshot: RailScheduleSnapshot): string {
  vi.mocked(useQuery).mockImplementation(((options: { queryKey: readonly unknown[] }) =>
    options.queryKey[0] === "rail-station-index"
      ? { data: stationIndex, isPending: false, isError: false, refetch: vi.fn() }
      : { data: snapshot, isPending: false, isError: false, refetch: vi.fn() }) as typeof useQuery);

  return renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(RailEtaPanel, { position: { lat: 22.37352, lng: 114.11808 } }),
    ),
  );
}

function snapshotWith(
  response: NonNullable<RailScheduleSnapshot["mtr"][number]["response"]>,
): RailScheduleSnapshot {
  return {
    mtr: [{ stationCode: "TSW", lineCode: "TWL", response, failed: false }],
    lightRail: [],
    requested: 1,
    failedRequests: 0,
  };
}

afterEach(() => vi.resetAllMocks());

describe("MTR no-ETA bounds", () => {
  it("shows current platform and destination metadata with a dash, never the invalid row's time", () => {
    const markup = renderPanel(
      snapshotWith({
        status: 1,
        data: {
          "TWL-TSW": {
            UP: [],
            DOWN: [{ seq: "1", dest: "CEN", plat: "2", time: "2026-11-01 23:59:00", valid: "N" }],
          },
        },
      }),
    );

    expect(markup).toContain("Up direction");
    expect(markup).toContain("Down direction");
    expect(markup).toContain("Platform 2");
    expect(markup).toContain("to Central");
    expect(markup).toContain('aria-label="Time unavailable"');
    expect(markup).toContain(">—</span>");
    expect(markup).not.toContain("23:59");
    expect(markup).not.toContain("No upcoming trains are listed right now.");
  });

  it("keeps both bound rows visible when the successful feed has empty arrays after service", () => {
    const markup = renderPanel(
      snapshotWith({
        status: 1,
        data: { "TWL-TSW": { UP: [], DOWN: [] } },
      }),
    );

    expect(markup).toContain("Up direction");
    expect(markup).toContain("Down direction");
    expect(markup).toContain('aria-label="Destination not provided"');
    expect(markup).toContain("Platform —");
    expect(markup).toContain('aria-label="Time unavailable"');
    expect(markup).not.toContain("No upcoming trains are listed right now.");
  });
});
