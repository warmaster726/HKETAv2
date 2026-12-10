import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  expandRouteRow,
  type RawRouteRow,
  type RouteEntry,
  type ServiceRef,
  type Operator,
} from "@hkbus/core";
import { markArrivalOnly, type LineGroup } from "../src/data/lines.js";

const routes: RouteEntry[] = JSON.parse(
  readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
).routes.map((row: RawRouteRow) => expandRouteRow(row));
function serviceOf(route: RouteEntry, operator: Operator): ServiceRef {
  switch (operator) {
    case "KMB":
    case "LWB":
      return {
        kind: "kmb",
        operator,
        route: route.code,
        direction: route.direction,
        serviceType: route.serviceType ?? 1,
      };
    case "CTB":
      return { kind: "ctb", operator, route: route.code, direction: route.direction };
    case "NLB":
      return {
        kind: "nlb",
        operator,
        route: route.code,
        direction: route.direction,
        routeId: route.routeId!,
      };
    case "GMB":
      return {
        kind: "gmb",
        operator,
        region: null,
        routeId: route.routeId!,
        routeSeq: route.routeSeq!,
        routeCode: route.code,
      };
  }
}
function atEnd(route: RouteEntry, operator: Operator, predicted: boolean): LineGroup {
  const service = serviceOf(route, operator);
  const stop = { operator, stopId: route.stops?.at(-1) ?? route.endCall![0] };
  return {
    key: `${operator}:${route.code}:${route.direction}`,
    service,
    operator,
    stop,
    destination: route.destination,
    description: null,
    operators: [operator],
    state: predicted ? "live" : "no-signal",
    arrivals: predicted
      ? [
          {
            service,
            stop,
            destination: route.destination,
            remark: null,
            state: "live",
            etaSeq: 1,
            etaIso: "2026-11-01T19:05:00+08:00",
            seq: route.stops?.length ?? null,
            dataTimestamp: null,
          },
        ]
      : [],
  };
}
const repeatedFinal = (route: RouteEntry) =>
  route.stops
    ? route.stops.slice(0, -1).includes(route.stops.at(-1)!)
    : route.endCall?.[1] === true;

describe("all-operator shipped final-call coverage", () => {
  it.each(["KMB", "LWB", "CTB", "NLB", "GMB"] as const)(
    "%s: every native journey supports an arrival-only endpoint independently of fare",
    (operator) => {
      const entries = routes.filter(
        (route) => route.operator === (operator === "LWB" ? "KMB" : operator),
      );
      expect(entries.length).toBeGreaterThan(50);
      let checked = 0;
      for (const route of entries) {
        // The whole pole must not be labelled for an earlier boarding visit to a repeated ID.
        // Citybus's per-arrival sequence can distinguish its final occurrence from the earlier one.
        if (repeatedFinal(route) && operator !== "CTB") continue;
        const row = atEnd(route, operator, true);
        const marked = markArrivalOnly([row], {}, [route]);
        expect(marked[0]?.arrivalOnly, `${operator} ${route.code} ${route.direction}`).toBe(true);
        expect(marked[0]?.arrivals[0]?.etaIso).toBe(row.arrivals[0]?.etaIso);
        checked++;
      }
      expect(checked).toBeGreaterThan(50);
    },
  );

  it.each(["KMB", "LWB", "GMB", "NLB"] as const)(
    "%s: every unique final pole stays labelled with the full catalogue and no prediction",
    (operator) => {
      const entries = routes.filter(
        (route) =>
          route.operator === (operator === "LWB" ? "KMB" : operator) && !repeatedFinal(route),
      );
      const rows = entries.map((route) => atEnd(route, operator, false));
      const marked = markArrivalOnly(rows, undefined, routes);
      expect(marked).toHaveLength(rows.length);
      expect(marked.every((row) => row.arrivalOnly)).toBe(true);
      expect(marked.every((row) => row.arrivals.length === 0)).toBe(true);
    },
  );

  it("Citybus: checks every final prediction against all published patterns, not only minibuses or ordinary journeys", () => {
    const entries = routes.filter((route) => route.operator === "CTB");
    const rows = entries.map((route) => atEnd(route, "CTB", true));
    const marked = markArrivalOnly(rows, undefined, routes);
    expect(marked).toHaveLength(entries.length);
    // Exactly one final call remains indistinguishable: it shares its native pole, position
    // and published destination with a through pattern, so the feed cannot prove finality.
    // All the others must be marked, and the count must follow the refreshed catalogue rather
    // than freezing one day's route total.
    expect(marked.filter((row) => !row.arrivalOnly)).toHaveLength(1);
    for (let i = 0; i < rows.length; i++)
      expect(marked[i]?.arrivals[0]?.etaIso).toBe(rows[i]?.arrivals[0]?.etaIso);
  });
});
