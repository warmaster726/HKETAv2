import { test } from "node:test";
import assert from "node:assert/strict";
import { entriesAtCall, resolveDeparture } from "../src/departureResolution.js";
import type { Arrival, RouteEntry } from "../src/types.js";
const names = (en: string) => ({ en, tc: en, sc: null });
const route = (stops: string[], over: Partial<RouteEntry> = {}): RouteEntry => ({
  operator: "CTB",
  code: "TEST",
  direction: "O",
  origin: names("A"),
  destination: names("Z"),
  stops,
  ...over,
});
const bus = (over: Partial<Arrival> = {}): Arrival => ({
  service: { kind: "ctb", operator: "CTB", route: "TEST", direction: "O" },
  stop: { operator: "CTB", stopId: "A" },
  seq: 1,
  etaSeq: 1,
  etaIso: "2026-11-01T10:00:00+08:00",
  destination: names("Z"),
  remark: null,
  state: "live",
  dataTimestamp: null,
  ...over,
});
test("shared-prefix call remains ambiguous; all repeated occurrences are addressable", () => {
  const a = route(["A", "B", "A"]);
  const b = route(["A", "C", "D", "A"], { variant: 1 });
  assert.equal(resolveDeparture(bus(), [a, b]).status, "ambiguous");
  assert.deepEqual(entriesAtCall([a, b], "A", 3), [a]);
  assert.deepEqual(entriesAtCall([a, b], "A", 4), [b]);
  assert.equal(resolveDeparture(bus({ seq: 3 }), [a, b]).arrivalOnly, true);
  assert.equal(resolveDeparture(bus({ seq: 1 }), [a, b]).arrivalOnly, false);
  assert.equal(resolveDeparture(bus({ seq: null }), [a, b]).arrivalOnly, false);
});
test("a unique physical call resolves when the ETA and route-stop sequence numbers drift", () => {
  const entry = route(["A", "B", "P", "Z"]);
  const result = resolveDeparture(bus({ stop: { operator: "CTB", stopId: "P" }, seq: 1 }), [entry]);
  assert.equal(result.status, "resolved");
  assert.equal(result.entry, entry);
  assert.equal(result.arrivalOnly, false);
});
test("a repeated physical call remains unknown when its ETA sequence matches no occurrence", () => {
  const result = resolveDeparture(bus({ seq: 9 }), [route(["A", "B", "A"])]);
  assert.equal(result.status, "unknown");
  assert.equal(result.entry, null);
  assert.equal(result.arrivalOnly, false);
});
test("a sequence drift cannot choose between patterns that share a unique physical call", () => {
  const a = route(["A", "P", "Z"]);
  const b = route(["A", "B", "P", "Z"], { variant: 1 });
  const result = resolveDeparture(bus({ stop: { operator: "CTB", stopId: "P" }, seq: 1 }), [a, b]);
  assert.equal(result.status, "ambiguous");
  assert.equal(result.entry, null);
});
test("arrival-only consensus can be known even when the exact journey remains ambiguous", () => {
  const a = route(["A", "B", "Z"]);
  const b = route(["A", "C", "Z"], { variant: 1 });
  const result = resolveDeparture(bus({ stop: { operator: "CTB", stopId: "Z" }, seq: 3 }), [a, b]);
  assert.equal(result.status, "ambiguous");
  assert.equal(result.arrivalOnly, true);
  assert.equal(result.entry, null);
});
test("different physical endpoints allow a published destination to distinguish a short working", () => {
  const a = route(["A", "B", "Z"]);
  const b = route(["A", "B", "Y"], { destination: names("Y"), variant: 1 });
  assert.equal(resolveDeparture(bus({ destination: names("Y") }), [a, b]).entry, b);
});
test("compact published final sequence distinguishes a repeated KMB/LWB or GMB terminal visit", () => {
  for (const operator of ["KMB", "LWB", "GMB"] as const) {
    const entry: RouteEntry = {
      operator: operator === "LWB" ? "KMB" : operator,
      code: "TEST",
      direction: "O",
      origin: names("A"),
      destination: names("Z"),
      endCall: ["A", true, 12],
      ...(operator === "GMB" ? { routeId: 123, routeSeq: 1 } : { serviceType: 3 }),
    };
    const service: Arrival["service"] =
      operator === "GMB"
        ? { kind: "gmb", operator, region: "HKI", routeId: 123, routeSeq: 1, routeCode: "TEST" }
        : { kind: "kmb", operator, route: "TEST", direction: "O", serviceType: 3 };
    for (const seq of [1, 12, null]) {
      const result = resolveDeparture(bus({ service, stop: { operator, stopId: "A" }, seq }), [
        entry,
      ]);
      assert.equal(result.arrivalOnly, seq === 12, `${operator} call ${seq}`);
    }
    assert.equal(
      resolveDeparture(bus({ service, stop: { operator, stopId: "A" }, seq: 13 }), [entry]).status,
      "unknown",
    );
    assert.equal(
      resolveDeparture(bus({ service, stop: { operator, stopId: "A" }, seq: 12 }), [
        { ...entry, endCall: ["A", true] },
      ]).arrivalOnly,
      false,
    );
  }
});
test("an origin-confirmed local departure ID resolves its exact fixed-time event at a mid-stop", () => {
  // KMB fixed-time journeys are advertised as 'Scheduled Bus' rows; the local follow ID applies
  // to those scheduled observations exactly as it does to live predictions.
  for (const state of ["live", "scheduled"] as const) {
    const fixedPattern = (
      serviceType: number,
      departureSeconds: number,
      routeId: string,
    ): RouteEntry => {
      const stops = serviceType === 1 ? ["A", "M", "N", "Z"] : ["M", "N", "Z"];
      return {
        operator: "KMB",
        code: "SHORT",
        direction: "O",
        serviceType,
        origin: names(serviceType === 1 ? "A" : "M"),
        destination: names("Z"),
        stops,
        gtfsSchedule: {
          source: "td-pt-headway-gtfs",
          revisionDate: "2026-11-18",
          routeId,
          directionId: "1",
          origin: { operator: "KMB", stopId: stops[0]!, sequence: 1 },
          calls: stops.map((stopId, index) => ({ sequence: index + 1, stopId })),
          terminalSequence: stops.length,
          toleranceSeconds: 60,
          services: [
            {
              serviceId: routeId,
              days: [1],
              startDate: "20260101",
              endDate: "20991231",
              windows: [],
              scheduledTrips: [{ departureSeconds, terminalSeconds: departureSeconds + 3600 }],
              maxJourneyDurationSeconds: 3600,
            },
          ],
        },
      };
    };
    const ordinary = fixedPattern(1, 6 * 3600, "fixed-ordinary");
    const shortWorking = fixedPattern(2, 6 * 3600 + 60, "fixed-short-working");
    const etaIso = "2026-11-02T06:30:00+08:00";
    const first = bus({
      state,
      service: { kind: "kmb", operator: "KMB", route: "SHORT", direction: "O", serviceType: 1 },
      stop: { operator: "KMB", stopId: "N" },
      seq: 3,
      etaIso,
      ...(state === "scheduled" ? { remark: names("Scheduled Bus") } : {}),
    });
    const second = {
      ...first,
      service: { ...first.service, serviceType: 2 } as Arrival["service"],
      seq: 2,
    };
    const duplicated = { ...first, alternatives: [first, second], journeyAmbiguous: true };
    const base = resolveDeparture(duplicated, [ordinary, shortWorking]);
    assert.equal(base.status, "ambiguous");
    assert.equal(base.gtfsEvidence?.supported.length, 2);
    const departureInstanceId = "local-departure:confirmed-at-short-working-origin";
    const context = {
      departureInstanceId,
      entry: shortWorking,
      stop: { operator: "KMB", stopId: "N" },
      seq: 2,
      callOrdinal: 2,
      atMs: Date.parse(etaIso),
    };
    const linked = resolveDeparture(duplicated, [ordinary, shortWorking], context);
    assert.equal(linked.status, "resolved");
    assert.equal(linked.entry, shortWorking);
    assert.equal(linked.resolutionSource, "local-follow");
    assert.equal(linked.departureInstanceId, departureInstanceId);
    // Context cannot be used to bless a different mid-stop event or a different stop.
    const shifted = {
      ...duplicated,
      etaIso: "2026-11-02T06:30:01+08:00",
      alternatives: duplicated.alternatives!.map((row) => ({
        ...row,
        etaIso: "2026-11-02T06:30:01+08:00",
      })),
    };
    assert.equal(resolveDeparture(shifted, [ordinary, shortWorking], context).status, "ambiguous");
    const elsewhere = {
      ...duplicated,
      stop: { operator: "KMB" as const, stopId: "OTHER" },
      alternatives: duplicated.alternatives!.map((row) => ({
        ...row,
        stop: { operator: "KMB" as const, stopId: "OTHER" },
      })),
    };
    assert.equal(resolveDeparture(elsewhere, [ordinary, shortWorking], context).status, "unknown");
    assert.equal(
      resolveDeparture(duplicated, [ordinary, shortWorking], { ...context, callOrdinal: 1 }).status,
      "ambiguous",
    );
  }
});

test("reconciled observations retain every native journey and require unanimous final-call evidence", () => {
  const a = route(["A", "B"], { operator: "KMB", serviceType: 1 });
  const b = route(["A", "B", "A"], { operator: "KMB", serviceType: 2 });
  const first = bus({
    service: { kind: "kmb", operator: "KMB", route: "TEST", direction: "O", serviceType: 1 },
    stop: { operator: "KMB", stopId: "B" },
    seq: 2,
  });
  const second = { ...first, service: { ...first.service, serviceType: 2 } as Arrival["service"] };
  const combined = { ...first, alternatives: [first, second] };
  const before = JSON.stringify(combined);
  const result = resolveDeparture(combined, [a, b]);
  assert.equal(result.status, "ambiguous");
  assert.equal(result.arrivalOnly, false);
  assert.equal(JSON.stringify(combined), before);
});
