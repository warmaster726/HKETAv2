import { describe, expect, it } from "vitest";
import type { GtfsPatternSchedule, RouteEntry } from "@hkbus/core";
import { departuresFor } from "../src/data/planner.js";
import { hongKongClockMin, hongKongDay } from "../src/data/planner-time.js";

// 2027-01-04 08:00 in Hong Kong (Monday) is 00:00 UTC that day.
const MON_0800_HK = Date.UTC(2027, 0, 4, 0, 0);

const schedule: GtfsPatternSchedule = {
  source: "td-pt-headway-gtfs",
  revisionDate: "2026-11-18",
  routeId: "1",
  directionId: "1",
  origin: { operator: "KMB", stopId: "S0", sequence: 1 },
  services: [
    {
      serviceId: "weekday",
      days: [1, 2, 3, 4, 5],
      startDate: "20200101",
      endDate: "20991231",
      windows: [{ startSeconds: 21600, endSeconds: 25200, headwaySeconds: 1200 }],
    },
  ],
};

function entry(extra: Partial<RouteEntry>): RouteEntry {
  return { operator: "KMB", code: "1", direction: "O", ...extra } as RouteEntry;
}

describe("Hong Kong calendar day", () => {
  it("reads the date and weekday in Hong Kong, not UTC", () => {
    // 00:00 UTC is 08:00 Monday in Hong Kong, so the day is Monday 4 January.
    expect(hongKongDay(MON_0800_HK)).toEqual({ date: "20270104", weekday: 1 });
  });

  it("moves to the next day once it passes Hong Kong midnight, even before UTC midnight", () => {
    // 17:00 UTC on Sunday 3 January is 01:00 Monday 4 January in Hong Kong.
    expect(hongKongDay(Date.UTC(2027, 0, 3, 17, 0))).toEqual({ date: "20270104", weekday: 1 });
  });

  it("gives the clock in minutes after midnight, with its fraction", () => {
    expect(hongKongClockMin(MON_0800_HK)).toBe(480);
  });
});

describe("departuresFor: a route's published timing for the day", () => {
  const day = { date: "20270104", weekday: 1 };

  it("reads the route's timing and gives its departures for that day", () => {
    expect(departuresFor(entry({ gtfsSchedule: schedule }), day)).toEqual([360, 380, 400]);
  });

  it("reads the plural profile list when it is present", () => {
    expect(departuresFor(entry({ gtfsSchedules: [schedule] }), day)).toEqual([360, 380, 400]);
  });

  it("is undefined, not empty, when the route has no published timing", () => {
    expect(departuresFor(entry({}), day)).toBeUndefined();
  });

  it("is an empty list when the route has timing but no service that day", () => {
    expect(
      departuresFor(entry({ gtfsSchedule: schedule }), { date: "20270103", weekday: 0 }),
    ).toEqual([]);
  });
});
