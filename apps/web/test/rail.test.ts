import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  groupMtrArrivalsByDirection,
  lightRailArrivals,
  matchMtrTraceArrival,
  mtrTracePath,
  lightRailNextTrainUrl,
  mtrArrivalsFor,
  mtrNextTrainUrl,
  selectNearbyRailLocations,
  type RailStationIndex,
} from "../src/data/rail.js";

const officialIndex = JSON.parse(
  readFileSync(new URL("../../../data/rail-stations.index.json", import.meta.url), "utf8"),
) as RailStationIndex;

const name = (en: string, tc = en) => ({ en, tc });

function testIndex(): RailStationIndex {
  return {
    schemaVersion: 2,
    sources: {},
    mtrStations: [
      { stationCode: "A", name: name("Nearest interchange"), lat: 22.3002, lng: 114.1, lines: ["TWL", "ISL"] },
      { stationCode: "B", name: name("Same lines"), lat: 22.3005, lng: 114.1, lines: ["TWL"] },
      { stationCode: "C", name: name("New line"), lat: 22.301, lng: 114.1, lines: ["TML"] },
      { stationCode: "D", name: name("Outside radius"), lat: 22.3, lng: 114.11, lines: ["TKL"] },
    ],
    mtrLinePaths: [],
    lightRailStops: [
      { stationId: "1", name: name("Nearest"), lat: 22.3002, lng: 114.1, routes: ["505", "507"] },
      { stationId: "2", name: name("Same routes"), lat: 22.3003, lng: 114.1, routes: ["505", "507"] },
      { stationId: "3", name: name("Adds 614"), lat: 22.3004, lng: 114.1, routes: ["614"] },
      { stationId: "4", name: name("Adds 614P"), lat: 22.3005, lng: 114.1, routes: ["614", "614P"] },
      { stationId: "5", name: name("Adds 615"), lat: 22.3006, lng: 114.1, routes: ["615"] },
      { stationId: "6", name: name("Outside radius"), lat: 22.3, lng: 114.11, routes: ["610"] },
    ],
  };
}

describe("official rail coordinate index", () => {
  it("contains unique, in-Hong-Kong coordinates for every current ETA identifier", () => {
    expect(officialIndex.schemaVersion).toBe(2);
    expect(officialIndex.mtrStations).toHaveLength(97);
    expect(officialIndex.mtrLinePaths).toHaveLength(24);
    expect(officialIndex.lightRailStops).toHaveLength(68);
    expect(new Set(officialIndex.mtrStations.map((station) => station.stationCode)).size).toBe(97);
    expect(new Set(officialIndex.lightRailStops.map((stop) => stop.stationId)).size).toBe(68);
    for (const location of [...officialIndex.mtrStations, ...officialIndex.lightRailStops]) {
      expect(location.lat).toBeGreaterThan(22.1);
      expect(location.lat).toBeLessThan(22.6);
      expect(location.lng).toBeGreaterThan(113.7);
      expect(location.lng).toBeLessThan(114.5);
    }
    expect(officialIndex.sources.coordinates).toMatchObject({
      publisher: "Lands Department, Government of the Hong Kong Special Administrative Region",
      dataset: "GeoCommunity Database (iGeoCom)",
    });
    expect(officialIndex.sources.stationAndRouteIds).toMatchObject({
      publisher: "MTR Corporation Limited",
    });
  });

  it("uses the current official name and ID for Light Rail stop 250", () => {
    expect(officialIndex.lightRailStops.find((stop) => stop.stationId === "250")).toMatchObject({
      name: { en: "Hoi Wong Road", tc: "海皇路" },
      routes: ["507", "614", "614P"],
    });
  });
});

describe("approximate MTR train tracing", () => {
  it("uses the official ordered route and resolves East Rail's Lo Wu and Lok Ma Chau branches", () => {
    expect(mtrTracePath(officialIndex, "EAL", "ADM", "LOW")).toEqual([
      "ADM", "EXC", "HUH", "MKK", "KOT", "TAW", "SHT", "FOT", "UNI", "TAP", "TWO", "FAN", "SHS", "LOW",
    ]);
    expect(mtrTracePath(officialIndex, "EAL", "ADM", "LMC")).toEqual([
      "ADM", "EXC", "HUH", "MKK", "KOT", "TAW", "SHT", "FOT", "UNI", "TAP", "TWO", "FAN", "SHS", "LMC",
    ]);
  });

  it("keeps a short-turn at Sheung Shui and follows the Tseung Kwan O branch", () => {
    expect(mtrTracePath(officialIndex, "EAL", "ADM", "SHS")).toEqual([
      "ADM", "EXC", "HUH", "MKK", "KOT", "TAW", "SHT", "FOT", "UNI", "TAP", "TWO", "FAN", "SHS",
    ]);
    expect(mtrTracePath(officialIndex, "TKL", "TKO", "LHP")).toEqual(["TKO", "LHP"]);
    expect(mtrTracePath(officialIndex, "TKL", "TKO", "TIK")).toEqual(["TKO", "TIK"]);
    expect(mtrTracePath(officialIndex, "TKL", "TKO", "UNKNOWN")).toBeNull();
  });

  it("matches only the same API direction and destination, advancing by ETA and sequence order", () => {
    const arrivals = [
      { direction: "UP", sequence: 1, destinationCode: "TSW", platform: "2", etaMinutes: 3, time: "10:03" },
      { direction: "UP", sequence: 2, destinationCode: "TSW", platform: "2", etaMinutes: 7, time: "10:07" },
      { direction: "UP", sequence: 3, destinationCode: "TSW", platform: "2", etaMinutes: 7, time: "10:07" },
      { direction: "DOWN", sequence: 1, destinationCode: "TSW", platform: "1", etaMinutes: 8, time: "10:08" },
      { direction: "UP", sequence: 1, destinationCode: "CEN", platform: "2", etaMinutes: 9, time: "10:09" },
    ] as const;
    expect(matchMtrTraceArrival(arrivals, { direction: "UP", destinationCode: "TSW" }, 5)).toMatchObject({
      direction: "UP",
      sequence: 2,
      etaMinutes: 7,
    });
    expect(matchMtrTraceArrival(arrivals, { direction: "DOWN", destinationCode: "TSW" }, 4)).toMatchObject({
      direction: "DOWN",
      sequence: 1,
    });
    expect(matchMtrTraceArrival(arrivals, { direction: "UP", destinationCode: "TSW" }, 9)).toBeNull();
  });
});

describe("nearby rail location selection", () => {
  it("keeps the nearest MTR stations and Light Rail stops that add new services", () => {
    const result = selectNearbyRailLocations(testIndex(), { lat: 22.3, lng: 114.1 });
    expect(result.mtr.map((station) => station.stationCode)).toEqual(["A", "C"]);
    expect(result.mtr[0]!.lines).toEqual(["TWL", "ISL"]);
    expect(result.lightRail.map((stop) => stop.stationId)).toEqual(["1", "3", "4"]);
    expect(result.lightRail.map((stop) => stop.distanceM)).toEqual(
      [...result.lightRail.map((stop) => stop.distanceM)].sort((a, b) => a - b),
    );
    expect(result.mtr.every((station) => station.distanceM <= 1_000)).toBe(true);
    expect(result.lightRail.every((stop) => stop.distanceM <= 1_000)).toBe(true);
  });
});

describe("official rail ETA API adapters", () => {
  it("builds MTR line/station requests and requests Light Rail special routes", () => {
    const mtr = new URL(mtrNextTrainUrl("TWL", "TSW", "tc"));
    expect(mtr.hostname).toBe("rt.data.gov.hk");
    expect(mtr.searchParams.get("line")).toBe("TWL");
    expect(mtr.searchParams.get("sta")).toBe("TSW");
    expect(mtr.searchParams.get("lang")).toBe("tc");

    const lightRail = new URL(lightRailNextTrainUrl("250"));
    expect(lightRail.searchParams.get("station_id")).toBe("250");
    expect(lightRail.searchParams.get("with_special")).toBe("1");
  });

  it("keeps valid upcoming MTR trains from both directions and drops invalid rows", () => {
    const arrivals = mtrArrivalsFor(
      {
        status: 1,
        data: {
          "TWL-TSW": {
            UP: [
              { seq: "1", dest: "CEN", plat: "2", ttnt: "0", time: "2026-01-01 10:00:00", valid: "Y" },
              { seq: "2", dest: "CEN", plat: "2", ttnt: "6", time: "2026-01-01 10:06:00", valid: "N" },
            ],
            DOWN: [
              { seq: "1", dest: "TSW", plat: "1", ttnt: "4", time: "2026-01-01 10:04:00", valid: "Y" },
            ],
          },
        },
      },
      "TWL",
      "TSW",
    );
    expect(arrivals).toHaveLength(2);
    expect(arrivals[0]).toMatchObject({ direction: "UP", destinationCode: "CEN", etaMinutes: 0 });
    expect(arrivals[1]).toMatchObject({ direction: "DOWN", destinationCode: "TSW", etaMinutes: 4 });
    expect(mtrArrivalsFor({ status: 0, data: {} }, "TWL", "TSW")).toEqual([]);
  });

  it("groups MTR arrivals by direction while keeping different destinations in the same group", () => {
    const groups = groupMtrArrivalsByDirection([
      { direction: "DOWN", sequence: 1, destinationCode: "CEN", platform: "1", etaMinutes: 3, time: "10:03" },
      { direction: "UP", sequence: 1, destinationCode: "LOW", platform: "2", etaMinutes: 2, time: "10:02" },
      { direction: "UP", sequence: 2, destinationCode: "LMC", platform: "2", etaMinutes: 4, time: "10:04" },
    ]);
    expect(groups.map(({ direction, arrivals }) => ({
      direction,
      destinations: arrivals.map((arrival) => arrival.destinationCode),
    }))).toEqual([
      { direction: "UP", destinations: ["LOW", "LMC"] },
      { direction: "DOWN", destinations: ["CEN"] },
    ]);
  });

  it("retains Light Rail platform, route, times, and special-service annotations", () => {
    const arrivals = lightRailArrivals({
      status: 1,
      platform_list: [
        {
          platform_id: 1,
          route_list: [
            {
              route_no: "614P",
              dest_en: "Yuen Long",
              dest_ch: "元朗",
              time_en: "4 mins",
              time_ch: "4 分鐘",
              special: 1,
              arrival_departure: "A",
              routeRemarkEng2: "Special trip",
              routeRemarkChi2: "特別班次",
            },
            {
              route_no: "505",
              dest_en: "Tin King",
              dest_ch: "田景",
              time_en: "-",
              time_ch: "-",
              special: 0,
              arrival_departure: "D",
            },
          ],
        },
      ],
    });
    expect(arrivals).toHaveLength(2);
    expect(arrivals[0]).toMatchObject({
      platformId: "1",
      routeNo: "614P",
      destinationTc: "元朗",
      timeEn: "4 mins",
      special: true,
      arrivalDeparture: "A",
      remarkTc: "特別班次",
    });
    expect(arrivals[1]!.timeEn).toBe("-");
  });
});
