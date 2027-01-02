import { describe, expect, it } from "vitest";
import { ALL_TRANSPORT, type RouteEntry, type TransportFilter } from "@hkbus/core";
import { entryAllowed } from "../src/data/planner.js";

function entry(operator: string, code = "1"): RouteEntry {
  return { operator, code, direction: "O" } as unknown as RouteEntry;
}

describe("entryAllowed: route entries against the means-of-transport filter", () => {
  it("allows every operator when nothing is switched off", () => {
    for (const operator of ["KMB", "CTB", "NLB", "GMB"]) {
      expect(entryAllowed(entry(operator), ALL_TRANSPORT)).toBe(true);
    }
  });

  it("counts a KMB route as KMB and LWB together: one choice covers both", () => {
    const kmbOnly: TransportFilter = new Set(["kmb"]);
    expect(entryAllowed(entry("KMB"), kmbOnly)).toBe(true);
    expect(entryAllowed(entry("LWB"), kmbOnly)).toBe(true);
    expect(entryAllowed(entry("CTB"), kmbOnly)).toBe(false);
  });

  it("keeps minibus routes out when minibus is switched off", () => {
    const withoutMinibus: TransportFilter = new Set(["kmb", "ctb", "nlb", "mtr"]);
    expect(entryAllowed(entry("GMB"), withoutMinibus)).toBe(false);
    expect(entryAllowed(entry("KMB"), withoutMinibus)).toBe(true);
  });

  it("rejects an operator the planner does not know", () => {
    expect(entryAllowed(entry("NWFB"), ALL_TRANSPORT)).toBe(false);
  });
});
