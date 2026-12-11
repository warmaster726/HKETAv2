import { afterEach, expect, it, vi } from "vitest";
import type { Operator, RouteEntry, StopInfo } from "@hkbus/core";
import * as api from "../src/api.js";
import { fetchRouteTimeline } from "../src/data/routes.js";
import type { StopIndex } from "../src/data/stopIndex.js";

const iso = (minute: string) => `2026-11-01T20:${minute}:00+08:00`;
const envelope = (data: unknown[]) => ({
  type: "ETA",
  version: "2.0",
  generated_timestamp: iso("00"),
  data,
});
const row = (operator: Operator, stopId: string, seq: number) => ({
  seq,
  distanceM: 0,
  stop: {
    operator,
    stopId,
    name: { en: stopId, tc: "", sc: null },
    lat: 22.3,
    lng: 114.17,
  } as StopInfo,
});
const entry = (operator: Operator): RouteEntry => ({
  operator,
  code: "1",
  direction: "O",
  serviceType: 1,
  origin: { en: "A", tc: "", sc: null },
  destination: { en: "B", tc: "", sc: null },
});
const index = { gmbByKey: new Map() } as StopIndex;
afterEach(() => vi.restoreAllMocks());

it("keeps KMB predictions separate for two calls at the same native pole", async () => {
  const get = vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { co: "KMB", route: "1", dir: "O", service_type: 1, seq: 1, eta: iso("01") },
      { co: "KMB", route: "1", dir: "O", service_type: 1, seq: 3, eta: iso("11") },
      { co: "KMB", route: "1", dir: "I", service_type: 1, seq: 1, eta: iso("30") },
      { co: "KMB", route: "1", dir: "O", service_type: 2, seq: 1, eta: iso("40") },
    ]),
  );
  const result = await fetchRouteTimeline(
    entry("KMB"),
    [row("KMB", "loop", 1), row("KMB", "loop", 3)],
    index,
  );
  expect(get).toHaveBeenCalledTimes(1);
  expect(result.byCall.get("KMB:loop:1")).toEqual([Date.parse(iso("01"))]);
  expect(result.byCall.get("KMB:loop:3")).toEqual([Date.parse(iso("11"))]);
});

it("queries a repeated Citybus pole once and uses its published visit sequence", async () => {
  const get = vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { co: "CTB", route: "1", dir: "O", stop: "loop", seq: 1, eta: iso("01") },
      { co: "CTB", route: "1", dir: "O", stop: "loop", seq: 3, eta: iso("11") },
      { co: "CTB", route: "1", dir: "I", stop: "loop", seq: 1, eta: iso("30") },
      { co: "CTB", route: "1", dir: "O", stop: "wrong", seq: 1, eta: iso("40") },
    ]),
  );
  const result = await fetchRouteTimeline(
    entry("CTB"),
    [row("CTB", "loop", 1), row("CTB", "loop", 3)],
    index,
  );
  expect(get).toHaveBeenCalledTimes(1);
  expect(result.byCall.get("CTB:loop:1")).toEqual([Date.parse(iso("01"))]);
  expect(result.byCall.get("CTB:loop:3")).toEqual([Date.parse(iso("11"))]);
});

it("does not copy an unnumbered Citybus prediction to both laps", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([{ co: "CTB", route: "1", dir: "O", eta: iso("05") }]),
  );
  expect(
    (await fetchRouteTimeline(entry("CTB"), [row("CTB", "loop", 1), row("CTB", "loop", 3)], index))
      .byCall.size,
  ).toBe(0);
});

it("does not borrow another pattern’s Citybus call merely because the selected pattern visits its pole once", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([{ co: "CTB", route: "1", dir: "O", seq: 1, eta: iso("05") }]),
  );
  expect(
    (await fetchRouteTimeline(entry("CTB"), [row("CTB", "only", 2)], index)).byCall.has(
      "CTB:only:2",
    ),
  ).toBe(false);
});

it("keeps minibus routeId, routeSeq and repeated-call stop_seq distinct", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { route_id: 7, route_seq: 2, stop_seq: 1, eta: [{ eta_seq: 1, timestamp: iso("01") }] },
      { route_id: 7, route_seq: 2, stop_seq: 3, eta: [{ eta_seq: 1, timestamp: iso("11") }] },
      { route_id: 7, route_seq: 1, stop_seq: 1, eta: [{ eta_seq: 1, timestamp: iso("30") }] },
      { route_id: 8, route_seq: 2, stop_seq: 1, eta: [{ eta_seq: 1, timestamp: iso("40") }] },
    ]),
  );
  const result = await fetchRouteTimeline(
    { ...entry("GMB"), routeId: 7, routeSeq: 2 },
    [row("GMB", "loop", 1), row("GMB", "loop", 3)],
    index,
  );
  expect(result.byCall.get("GMB:loop:1")).toEqual([Date.parse(iso("01"))]);
  expect(result.byCall.get("GMB:loop:3")).toEqual([Date.parse(iso("11"))]);
});

it("keeps reachable predictions when an independent pole request fails", async () => {
  vi.spyOn(api, "getJson").mockImplementation(async (url) => {
    if (url.includes("stop=bad")) throw new Error("Unreachable");
    return envelope([{ co: "CTB", route: "1", dir: "O", seq: 2, eta: iso("05") }]);
  });
  const result = await fetchRouteTimeline(
    entry("CTB"),
    [row("CTB", "bad", 1), row("CTB", "good", 2)],
    index,
  );
  expect(result.byCall.has("CTB:bad:1")).toBe(false);
  expect(result.failedCalls).toEqual(new Set(["CTB:bad:1"]));
  expect(result.byCall.get("CTB:good:2")).toEqual([Date.parse(iso("05"))]);
});

it("retains a sole unnumbered native call as best-effort evidence without inventing a sequence", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([{ co: "CTB", route: "1", dir: "O", eta: iso("05") }]),
  );
  expect(
    (await fetchRouteTimeline(entry("CTB"), [row("CTB", "only", 2)], index)).byCall.get(
      "CTB:only:2",
    ),
  ).toEqual([Date.parse(iso("05"))]);
});

it("keeps sparse KMB native sequence positions instead of shifting timestamps by display index", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { co: "KMB", route: "1", dir: "O", service_type: 2, seq: 1, eta: iso("01") },
      { co: "KMB", route: "1", dir: "O", service_type: 2, seq: 4, eta: iso("11") },
      { co: "KMB", route: "1", dir: "O", service_type: 1, seq: 4, eta: iso("40") },
    ]),
  );
  const result = await fetchRouteTimeline(
    { ...entry("KMB"), serviceType: 2 },
    [row("KMB", "first", 1), row("KMB", "middle", 3), row("KMB", "last", 4)],
    index,
  );
  expect([...result.byCall]).toEqual([
    ["KMB:first:1", [Date.parse(iso("01"))]],
    ["KMB:last:4", [Date.parse(iso("11"))]],
  ]);
});

it("keeps only the selected Citybus pattern at a shared numbered call", async () => {
  const selected = { ...entry("CTB"), code: "TEST", stops: ["shared", "end-a"] };
  const alternate = {
    ...selected,
    variant: 1,
    stops: ["shared", "end-b"],
    destination: { en: "Different terminus", tc: "", sc: null },
  };
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { co: "CTB", route: "TEST", dir: "O", seq: 1, eta: iso("05"), dest_en: "B" },
      { co: "CTB", route: "TEST", dir: "O", seq: 1, eta: iso("10"), dest_en: "Different terminus" },
      { co: "CTB", route: "TEST", dir: "O", seq: 1, eta: iso("15") },
    ]),
  );
  const result = await fetchRouteTimeline(selected, [row("CTB", "shared", 1)], index, undefined, [
    selected,
    alternate,
  ]);
  expect(result.byCall.get("CTB:shared:1")).toEqual([Date.parse(iso("05"))]);
  expect(result.failedCalls.size).toBe(0);
});

it("reports a Citybus upstream failure carried inside a successful relay response", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue({ data: [], failures: ["1:timeout"] });
  const result = await fetchRouteTimeline(entry("CTB"), [row("CTB", "bad", 1)], index);
  expect(result.failedCalls).toEqual(new Set(["CTB:bad:1"]));
  expect(result.byCall.size).toBe(0);
});

it("does not copy a sequence-less NLB prediction to both calls at a repeated pole", async () => {
  // NLB publishes no call sequence on its batch feed, so a pole visited twice by the same
  // journey cannot have its prediction attributed to either lap; the middle call keeps it.
  const index = {
    gmbByKey: new Map(),
    nlbStopRoutes: { loop: [101], mid: [101] },
    nlbByRouteId: new Map([
      [
        101,
        {
          routeId: 101,
          code: "1S",
          first: "loop",
          last: "loop",
          dir: "O" as const,
          stops: ["loop", "mid", "loop"],
          orig: ["Mui Wo", "梅窩", ""],
          dest: ["Tung Chung", "東涌", ""],
        },
      ],
    ]),
  } as unknown as StopIndex;
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { co: "NLB", route: "1S", dest: "Tung Chung", eta: iso("30"), departed: 1, noGPS: 0 },
    ]),
  );
  const nlb = (operator: Operator): RouteEntry => ({
    ...entry(operator),
    code: "1S",
    routeId: 101,
  });
  const result = await fetchRouteTimeline(
    nlb("NLB"),
    [row("NLB", "loop", 1), row("NLB", "mid", 2), row("NLB", "loop", 3)],
    index,
  );
  expect(result.byCall.has("NLB:loop:1")).toBe(false);
  expect(result.byCall.has("NLB:loop:3")).toBe(false);
  expect(result.byCall.get("NLB:mid:2")).toEqual([Date.parse(iso("30"))]);
});

it("attributes a sole sequence-less NLB prediction at an unrepeated pole", async () => {
  const index = {
    gmbByKey: new Map(),
    nlbStopRoutes: { only: [101] },
    nlbByRouteId: new Map([
      [
        101,
        {
          routeId: 101,
          code: "1S",
          first: "only",
          last: "end",
          dir: "O" as const,
          stops: ["only", "end"],
          orig: ["Mui Wo", "梅窩", ""],
          dest: ["Tung Chung", "東涌", ""],
        },
      ],
    ]),
  } as unknown as StopIndex;
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { co: "NLB", route: "1S", dest: "Tung Chung", eta: iso("30"), departed: 1, noGPS: 0 },
    ]),
  );
  const nlb = (operator: Operator): RouteEntry => ({
    ...entry(operator),
    code: "1S",
    routeId: 101,
  });
  const result = await fetchRouteTimeline(nlb("NLB"), [row("NLB", "only", 1)], index);
  expect(result.byCall.get("NLB:only:1")).toEqual([Date.parse(iso("30"))]);
});

it("keeps which KMB times are timetable reprints, and matches them all the same", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([
      { co: "KMB", route: "1", dir: "O", service_type: 1, seq: 1, eta: iso("01") },
      {
        co: "KMB",
        route: "1",
        dir: "O",
        service_type: 1,
        seq: 2,
        eta: iso("09"),
        rmk_en: "Scheduled Bus",
      },
      { co: "KMB", route: "1", dir: "O", service_type: 1, seq: 3, eta: iso("13") },
    ]),
  );
  const result = await fetchRouteTimeline(
    entry("KMB"),
    [row("KMB", "a", 1), row("KMB", "b", 2), row("KMB", "c", 3)],
    index,
  );
  // The timetable time is still a time this route publishes; only its label differs.
  expect(result.byCall.get("KMB:b:2")).toEqual([Date.parse(iso("09"))]);
  expect(result.scheduledByCall?.get("KMB:b:2")).toEqual([Date.parse(iso("09"))]);
  expect(result.scheduledByCall?.has("KMB:a:1")).toBe(false);
});

it("keeps a minibus timetable row's label when the stop feed reports it as scheduled", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue({
    ...envelope([
      {
        route_id: 7,
        route_seq: 1,
        stop_seq: 2,
        enabled: true,
        eta: [{ eta_seq: 1, timestamp: iso("20"), remarks_en: "Scheduled Bus" }],
      },
      {
        route_id: 7,
        route_seq: 1,
        stop_seq: 2,
        enabled: true,
        eta: [{ eta_seq: 2, timestamp: iso("30") }],
      },
    ]),
    generated_timestamp: iso("00"),
  });
  const result = await fetchRouteTimeline(
    { ...entry("GMB"), code: "7", routeId: 7, routeSeq: 1 },
    [row("GMB", "mid", 2)],
    { gmbByKey: new Map() } as StopIndex,
  );
  expect(result.byCall.get("GMB:mid:2")).toEqual([Date.parse(iso("20")), Date.parse(iso("30"))]);
  expect(result.scheduledByCall?.get("GMB:mid:2")).toEqual([Date.parse(iso("20"))]);
});
