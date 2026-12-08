import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { expandRouteRow, type Arrival, type RouteEntry } from "@hkbus/core";
import {
  departureAnchorStopKey,
  departurePredictionWindow,
  entryForDeparture,
} from "../src/data/departure.js";
import { routeStopsKey } from "../src/data/routes.js";

const catalogue: RouteEntry[] = JSON.parse(
  readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
).routes.map(expandRouteRow);
const departure = (service: Arrival["service"]): Arrival => ({
  service,
  stop: { operator: service.operator, stopId: "test" },
  etaIso: "2026-11-01T20:05:00+08:00",
  etaSeq: 1,
  destination: { en: "Destination", tc: "", sc: null },
  remark: null,
  state: "live",
  seq: 1,
  dataTimestamp: null,
});

it("selects NLB ordinary and special journeys by native routeId, not catalogue position", () => {
  for (const id of [7, 8, 14, 17, 18]) {
    const published = catalogue.find((r) => r.operator === "NLB" && r.routeId === id)!;
    const bus = departure({
      kind: "nlb",
      operator: "NLB",
      route: published.code,
      direction: published.direction,
      routeId: id,
    });
    bus.stop.stopId = published.stops![0]!;
    expect(entryForDeparture(bus, catalogue, null)).toBe(published);
  }
});

it("selects both minibus routeId and routeSeq, including the opposite direction", () => {
  for (const routeSeq of [1, 2]) {
    const bus = departure({
      kind: "gmb",
      operator: "GMB",
      routeCode: "69X",
      routeId: 2000511,
      routeSeq,
      region: "HKI",
    });
    const entry = entryForDeparture(bus, catalogue, null);
    expect(entry.routeId).toBe(2000511);
    expect(entry.routeSeq).toBe(routeSeq);
    expect(entry.direction).toBe(routeSeq === 1 ? "O" : "I");
  }
});

it("keeps native journey identifiers when no matching catalogue entry exists", () => {
  const nlb = entryForDeparture(
    departure({ kind: "nlb", operator: "NLB", route: "TEST", direction: "I", routeId: 999 }),
    catalogue,
    null,
  );
  expect(nlb).toMatchObject({ operator: "NLB", code: "TEST", direction: "I", routeId: 999 });
  const gmb = entryForDeparture(
    departure({
      kind: "gmb",
      operator: "GMB",
      routeCode: "TEST",
      routeId: 999,
      routeSeq: 2,
      region: "NT",
    }),
    catalogue,
    null,
  );
  expect(gmb).toMatchObject({ operator: "GMB", routeId: 999, routeSeq: 2, direction: "I" });
});

it("still uses the tapped KMB departure type and bound rather than a joint row representative", () => {
  const published = catalogue.find((r) => r.operator === "KMB" && r.serviceType === 2)!;
  const bus = departure({
    kind: "kmb",
    operator: "KMB",
    route: published.code,
    direction: published.direction,
    serviceType: 2,
  });
  expect(entryForDeparture(bus, catalogue, null)).toBe(published);
});

it("anchors LWB departures in the resolved KMB route-stop namespace", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "A31",
    direction: "O",
    serviceType: 1,
    origin: { en: "Start", tc: "", sc: null },
    destination: { en: "End", tc: "", sc: null },
    stops: ["A", "pole", "Z"],
  };
  const bus = departure({
    kind: "kmb",
    operator: "LWB",
    route: "A31",
    direction: "O",
    serviceType: 1,
  });
  bus.stop = { operator: "LWB", stopId: "pole" };
  bus.seq = 2;
  expect(entryForDeparture(bus, [entry], null)).toBe(entry);
  expect(departureAnchorStopKey(entry, bus)).toBe("KMB:pole");
});

it("preserves Citybus stop-specific pattern selection", () => {
  const ordinary: RouteEntry = {
    operator: "CTB",
    code: "TEST",
    direction: "O",
    origin: { en: "A", tc: "", sc: null },
    destination: { en: "B", tc: "", sc: null },
    stops: ["base", "shared"],
  };
  const special: RouteEntry = {
    ...ordinary,
    variant: 2,
    stops: ["unique", "shared"],
    onlyStops: ["unique"],
  };
  const bus = departure({ kind: "ctb", operator: "CTB", route: "TEST", direction: "O" });
  bus.stop.stopId = "unique";
  expect(entryForDeparture(bus, [ordinary, special], null)).toBe(special);
});

it("never shares a cache key between the shipped catalogues distinct native journey IDs", () => {
  const groups = new Map<string, Set<number | undefined>>();
  for (const entry of catalogue) {
    const key = routeStopsKey(entry);
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key)!.add(entry.routeId);
  }
  expect([...groups.values()].filter((ids) => ids.size > 1)).toHaveLength(0);
});

it("distinguishes different baked call lists as well as native route IDs", () => {
  const entry = catalogue.find((r) => r.operator === "CTB")!;
  expect(routeStopsKey({ ...entry, stops: ["a", "b"] })).not.toBe(
    routeStopsKey({ ...entry, stops: ["a", "c"] }),
  );
});

it("captures only the selected native service and pole, excluding joint partners, other types and invalid times", () => {
  const selected = departure({
    kind: "kmb",
    operator: "KMB",
    route: "106",
    direction: "I",
    serviceType: 1,
  });
  const at = (a: Arrival, etaIso: string) => ({ ...a, etaIso });
  const partner = departure({ kind: "ctb", operator: "CTB", route: "106", direction: "I" });
  const otherType = departure({ ...selected.service, serviceType: 2 } as Arrival["service"]);
  const otherBound = departure({ ...selected.service, direction: "O" } as Arrival["service"]);
  const otherPole = { ...selected, stop: { ...selected.stop, stopId: "different" } };
  expect(
    departurePredictionWindow(selected, [
      selected,
      selected,
      at(selected, "2026-11-01T20:15:00+08:00"),
      at(partner, "2026-11-01T20:06:00+08:00"),
      at(otherType, "2026-11-01T20:07:00+08:00"),
      at(otherBound, "2026-11-01T20:08:00+08:00"),
      at(otherPole, "2026-11-01T20:09:00+08:00"),
      at(selected, "bad timestamp"),
      { ...selected, etaIso: null },
    ]),
  ).toEqual(["2026-11-01T20:05:00+08:00", "2026-11-01T20:15:00+08:00"].map(Date.parse));
});

it("never mixes NLB native journey IDs or minibus route sequences into the selected window", () => {
  const nlb = departure({ kind: "nlb", operator: "NLB", route: "1", direction: "O", routeId: 7 });
  const otherNlb = departure({ ...nlb.service, routeId: 8 } as Arrival["service"]);
  const gmb = departure({
    kind: "gmb",
    operator: "GMB",
    routeCode: "1",
    routeId: 123,
    routeSeq: 1,
    region: "HKI",
  });
  const otherGmb = departure({ ...gmb.service, routeSeq: 2 } as Arrival["service"]);
  for (const [selected, other] of [
    [nlb, otherNlb],
    [gmb, otherGmb],
  ]) {
    expect(
      departurePredictionWindow(selected!, [
        selected!,
        { ...other!, etaIso: "2026-11-01T20:06:00+08:00" },
      ]),
    ).toEqual([Date.parse(selected!.etaIso!)]);
  }
});
