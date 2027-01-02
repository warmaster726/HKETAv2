import { describe, expect, it } from "vitest";
import type { RouteEntry, ServiceRef } from "@hkbus/core";
import type { LineGroup } from "../src/data/lines.js";
import { liveMinutes, patternMatches } from "../src/data/planner.js";

/** Only `service` and `arrivals` are read by the matcher; the rest of a line row is not needed. */
function group(service: ServiceRef, arrivals: Array<Record<string, unknown>>): LineGroup {
  return { service, arrivals } as unknown as LineGroup;
}

function entry(partial: Partial<RouteEntry> & Pick<RouteEntry, "operator" | "code">): RouteEntry {
  return { direction: "O", ...partial } as RouteEntry;
}

describe("patternMatches: a live group only claims the pattern it identifies", () => {
  const kmbService = (serviceType: number, direction: "O" | "I" = "O"): ServiceRef =>
    ({ kind: "kmb", operator: "KMB", route: "1", direction, serviceType }) as ServiceRef;

  it("matches a KMB entry only on the same native serviceType", () => {
    const baseline = entry({ operator: "KMB", code: "1", direction: "O", serviceType: 1 });
    expect(patternMatches(baseline, group(kmbService(1), []))).toBe(true);
    // A short-working pattern of the same route number must not take the baseline's wait.
    expect(patternMatches(baseline, group(kmbService(2), []))).toBe(false);
  });

  it("does not match a KMB entry that has no serviceType", () => {
    const unknown = entry({ operator: "KMB", code: "1", direction: "O" });
    expect(patternMatches(unknown, group(kmbService(1), []))).toBe(false);
  });

  it("rejects a KMB group in the other direction", () => {
    const outbound = entry({ operator: "KMB", code: "1", direction: "O", serviceType: 1 });
    expect(patternMatches(outbound, group(kmbService(1, "I"), []))).toBe(false);
  });

  it("matches NLB by its own routeId, not by number and direction", () => {
    const nlb = entry({ operator: "NLB", code: "11", direction: "O", routeId: 900 });
    const same = { kind: "nlb", operator: "NLB", route: "11", direction: "O", routeId: 900 };
    const other = { kind: "nlb", operator: "NLB", route: "11", direction: "O", routeId: 901 };
    expect(patternMatches(nlb, group(same as ServiceRef, []))).toBe(true);
    expect(patternMatches(nlb, group(other as ServiceRef, []))).toBe(false);
  });

  it("matches GMB by routeId and routeSeq together", () => {
    const gmb = entry({ operator: "GMB", code: "1", routeId: 10, routeSeq: 1 });
    const seq1 = { kind: "gmb", operator: "GMB", routeId: 10, routeSeq: 1, routeCode: "1" };
    const seq2 = { kind: "gmb", operator: "GMB", routeId: 10, routeSeq: 2, routeCode: "1" };
    expect(patternMatches(gmb, group(seq1 as ServiceRef, []))).toBe(true);
    expect(patternMatches(gmb, group(seq2 as ServiceRef, []))).toBe(false);
  });

  it("never matches across operators", () => {
    const kmb = entry({ operator: "KMB", code: "1", direction: "O", serviceType: 1 });
    const lwb = { kind: "kmb", operator: "LWB", route: "1", direction: "O", serviceType: 1 };
    expect(patternMatches(kmb, group(lwb as ServiceRef, []))).toBe(false);
  });
});

describe("liveMinutes: only a live prediction becomes a wait", () => {
  const now = Date.parse("2027-01-02T10:00:00Z");
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

  it("returns the minutes to the next live arrival", () => {
    const g = group({ kind: "kmb" } as ServiceRef, [{ state: "live", etaIso: at(6) }]);
    expect(liveMinutes(g, now)).toBe(6);
  });

  it("returns null for scheduled, no-signal and suspended arrivals", () => {
    for (const state of ["scheduled", "no-signal", "suspended"]) {
      const g = group({ kind: "kmb" } as ServiceRef, [{ state, etaIso: at(4) }]);
      expect(liveMinutes(g, now)).toBeNull();
    }
  });

  it("returns null when a live arrival has no usable time", () => {
    const g = group({ kind: "kmb" } as ServiceRef, [{ state: "live", etaIso: "not a time" }]);
    expect(liveMinutes(g, now)).toBeNull();
    const none = group({ kind: "kmb" } as ServiceRef, [{ state: "live" }]);
    expect(liveMinutes(none, now)).toBeNull();
  });

  it("reads a bus already at the stop as 0 minutes, not as missing", () => {
    const g = group({ kind: "kmb" } as ServiceRef, [{ state: "live", etaIso: at(-1) }]);
    expect(liveMinutes(g, now)).toBe(0);
  });
});
