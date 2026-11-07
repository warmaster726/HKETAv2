import { describe, expect, it } from "vitest";
import type { LocalizedNames, RouteEntry, StopInfo } from "@hkbus/core";

import { jointLineChoices, jointRowsOf } from "../src/data/jointLine.js";
import type { JointJourney } from "@hkbus/core";

/**
 * The two switches of a jointly operated line, as the rider sees them.
 *
 * `jointLedger` decides what the axes and journeys *are*; this file decides what the line page
 * offers, and the two questions that only the page can answer are: which row does a pill open,
 * and whose bus does a pill promise. Both are checked here on made-up rows, where the answer is
 * visible rather than inferred from a live catalogue.
 */

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });

/** A street of stops, shared by both companies, 220 m apart. */
const ROAD = ["A", "B", "C", "D", "E", "F", "G", "H"];
const STOPS = new Map<string, StopInfo>();
for (const [index, letter] of ROAD.entries()) {
  for (const operator of ["KMB", "CTB"] as const) {
    STOPS.set(`${operator}:${letter}`, {
      operator,
      stopId: letter,
      name: names(`Stop ${letter}`),
      lat: 22.3 + index * 0.002,
      lng: 114.17,
    });
  }
}

const stopAt = (operator: string, stopId: string) =>
  STOPS.get(`${operator}:${stopId}`) as StopInfo | undefined;

const kmb = (
  direction: "O" | "I",
  serviceType: number,
  from: string,
  to: string,
): RouteEntry => ({
  operator: "KMB",
  code: "601",
  direction,
  serviceType,
  origin: names(from),
  destination: names(to),
});

const ctb = (direction: "O" | "I", variant: number | undefined, from: string, to: string): RouteEntry => ({
  operator: "CTB",
  code: "601",
  direction,
  variant,
  origin: names(from),
  destination: names(to),
});

const journey = (
  operator: "KMB" | "CTB",
  direction: "O" | "I",
  stops: string,
  extra: { serviceType?: number; variant?: number; from?: string; to?: string } = {},
): JointJourney => ({
  operator,
  code: "601",
  direction,
  serviceType: extra.serviceType,
  variant: extra.variant,
  origin: names(extra.from ?? `Stop ${stops[0]}`),
  destination: names(extra.to ?? `Stop ${stops[stops.length - 1]}`),
  stops: stops.split(""),
});

const rows: RouteEntry[] = [
  kmb("O", 1, "Stop A", "Stop E"),
  kmb("O", 2, "Stop A", "Stop C"),
  kmb("I", 1, "Stop E", "Stop A"),
  ctb("O", undefined, "Stop A", "Stop E"),
  ctb("I", undefined, "Stop E", "Stop A"),
  ctb("I", 1, "Stop E", "Stop D"),
];

const journeys: JointJourney[] = [
  journey("KMB", "O", "ABCDE", { serviceType: 1 }),
  journey("KMB", "O", "ABC", { serviceType: 2 }),
  journey("KMB", "I", "EDCBA", { serviceType: 1 }),
  journey("CTB", "O", "ABCDE"),
  journey("CTB", "I", "EDCBA"),
  journey("CTB", "I", "EDC", { variant: 1 }),
];

const build = (entry: RouteEntry) =>
  jointLineChoices({ entry, rows: jointRowsOf(rows, entry), journeys, stopAt, lang: "en" })!;

describe("the switches of a joint number", () => {
  it("offers the number's directions by where they end, not by either company's letter", () => {
    const choices = build(rows[0]!);
    expect(choices.axisKind).toBe("bound");
    expect(choices.axes.map((axis) => axis.label)).toEqual(["Stop E", "Stop A"]);
    expect(choices.axes.map((axis) => axis.title)).toEqual(["Stop A → Stop E", "Stop E → Stop A"]);
    expect(choices.axes.map((axis) => axis.active)).toEqual([true, false]);
  });

  it("opens this company's own row when the direction is switched", () => {
    const choices = build(rows[0]!);
    // KMB outbound is "Stop A → Stop E"; the other axis must open KMB's inbound row, not
    // Citybus's — the letters disagree (CTB files the same trip as "O"), and the row opened
    // is the one whose stops, fare and times the page then shows.
    expect(choices.axes[1]!.row).toMatchObject({ operator: "KMB", direction: "I", serviceType: 1 });
  });

  it("keeps a company's own page for its own rows when the other company has none", () => {
    // Citybus files nothing as "I" ending at Stop D except its own variant, so on the Citybus
    // page that axis opens Citybus's row.
    const choices = build(rows[3]!);
    expect(choices.axes.every((axis) => axis.row.operator === "CTB")).toBe(true);
  });

  it("lists every journey of the axis on both companies' pages", () => {
    // Citybus's inbound page: the ordinary is Citybus's, and so is the short-working that
    // turns back at Stop D — which Citybus publishes as a second stop list.
    const choices = build(rows[4]!);
    expect(choices.journeys.map((journey) => journey.label)).toEqual(["Standard", "Alternate route"]);
    expect(choices.journeys.map((journey) => journey.note)).toEqual([null, null]);
    expect(choices.journeys.every((journey) => journey.row.operator === "CTB")).toBe(true);
  });

  it("says who runs a journey the company on screen does not", () => {
    // Citybus's outbound page. KMB runs a short-working on this axis that Citybus does not, so
    // it is listed — a rider on a number both companies run can catch it — and marked, and the
    // row it opens is KMB's, whose stops and times are the ones that pill promises.
    const choices = build(rows[3]!);
    const special = choices.journeys.find((journey) => journey.label.startsWith("Special"))!;
    expect(special.note).toBe("KMB only");
    expect(special.special).toBe(true);
    expect(special.row.operator).toBe("KMB");
    expect(choices.journeys.find((journey) => journey.label === "Standard")!.note).toBeNull();
  });

  it("marks the other company's journey from the side that does not run it", () => {
    // The same fact from the other page: KMB's inbound axis carries Citybus's short-working,
    // which KMB does not run.
    const choices = build(rows[2]!);
    const alternate = choices.journeys.find((journey) => journey.label.startsWith("Alternate"))!;
    expect(alternate.note).toBe("CTB only");
    expect(alternate.row).toMatchObject({ operator: "CTB", direction: "I", variant: 1 });
  });

  it("does not repeat a pill's words when two journeys differ only by where they stop", () => {
    // KMB's two specials both end early; on a list of four pills "Special trip" twice tells a
    // rider nothing about which bus is which, so the destination is in the label.
    const choices = build(rows[0]!);
    const labels = choices.journeys.map((journey) => journey.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("marks the pill the page is already on", () => {
    const choices = build(rows[1]!);
    expect(choices.journeys.filter((journey) => journey.active)).toHaveLength(1);
    expect(choices.journeys.find((journey) => journey.active)!.row.serviceType).toBe(2);
  });

  it("gives a circular number no direction to switch to", () => {
    const loopRows = [kmb("O", 1, "Stop A", "Stop A"), ctb("O", undefined, "Stop A", "Stop A")];
    const loopJourneys = [
      journey("KMB", "O", "ABCDA", { to: "Stop A (Circular)" }),
      journey("CTB", "O", "ABCDA", { to: "Stop A" }),
    ];
    const choices = jointLineChoices({
      entry: loopRows[0]!,
      rows: loopRows,
      journeys: loopJourneys,
      stopAt,
      lang: "en",
    })!;
    expect(choices.axisKind).toBe("loop");
    expect(choices.journeys).toHaveLength(1);
    expect(choices.journeys[0]!.note).toBeNull();
  });

  it("is silent for a number only one company runs", () => {
    const alone = { ...rows[0]!, code: "999" };
    expect(jointLineChoices({ entry: alone, rows: [alone], journeys: [journeys[0]!], stopAt, lang: "en" })).toBeNull();
  });
});
