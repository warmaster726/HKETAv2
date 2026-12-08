import { describe, expect, it } from "vitest";
import type { LocalizedNames, RouteEntry, StopInfo } from "@hkbus/core";

import { jointLineChoices, jointRowsOf } from "../src/data/jointLine.js";
import { journeyMark } from "../src/lineLabels.js";
import type { JointJourney } from "@hkbus/core";

/**
 * The two switches of a jointly operated line, as the rider sees them.
 *
 * `jointLedger` decides what the axes and journeys *are*; this file decides what the line page
 * offers, and the two questions that only the page can answer are: which row does a pill open,
 * and does a pill say what kind of bus it is without saying whose. Both are checked here on
 * made-up rows, where the answer is visible rather than inferred from a live catalogue.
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
  code = "601",
): RouteEntry => ({
  operator: "KMB",
  code,
  direction,
  serviceType,
  origin: names(from),
  destination: names(to),
});

const ctb = (
  direction: "O" | "I",
  variant: number | undefined,
  from: string,
  to: string,
  code = "601",
): RouteEntry => ({
  operator: "CTB",
  code,
  direction,
  variant,
  origin: names(from),
  destination: names(to),
});

const journey = (
  operator: "KMB" | "CTB",
  direction: "O" | "I",
  stops: string,
  extra: { serviceType?: number; variant?: number; from?: string; to?: string; code?: string } = {},
): JointJourney => ({
  operator,
  code: extra.code ?? "601",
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
  ctb("I", undefined, "Stop A", "Stop E"),
  ctb("O", undefined, "Stop E", "Stop A"),
  ctb("I", 1, "Stop E", "Stop D"),
];

const journeys: JointJourney[] = [
  journey("KMB", "O", "ABCDE", { serviceType: 1 }),
  journey("KMB", "O", "ABC", { serviceType: 2 }),
  journey("KMB", "I", "EDCBA", { serviceType: 1 }),
  journey("CTB", "I", "ABCDE"),
  journey("CTB", "O", "EDCBA"),
  journey("CTB", "I", "EDC", { variant: 1 }),
];

const build = (entry: RouteEntry) =>
  jointLineChoices({ entry, rows: jointRowsOf(rows, entry), journeys, stopAt, lang: "en" })!;

describe("the switches of a joint number", () => {
  it("offers the number's two directions as Outbound and Inbound, in the ledger's order", () => {
    // Ordinal words, not the operator's letter and not the terminus: the letters disagree
    // between the companies, and the terminus is already the page's heading. The order is the
    // ledger's, which is the same whichever company's row is on screen.
    const choices = build(rows[0]!);
    expect(choices.axisKind).toBe("bound");
    expect(choices.axes.map((axis) => axis.label)).toEqual(["Outbound", "Inbound"]);
    expect(choices.axes.map((axis) => axis.active)).toEqual([true, false]);
  });

  it("keeps where each direction goes in the pill's accessible name", () => {
    // "Outbound" alone would not tell a screen reader which way that is.
    const choices = build(rows[0]!);
    expect(choices.axes.map((axis) => axis.title)).toEqual(["Stop A → Stop E", "Stop E → Stop A"]);
  });

  it("says Outbound and Inbound from either company's page of one direction", () => {
    const fromKmb = build(rows[0]!).axes;
    const fromCtb = build(rows[3]!).axes;
    expect(fromCtb.map((axis) => axis.label)).toEqual(fromKmb.map((axis) => axis.label));
    expect(fromCtb.map((axis) => axis.id)).toEqual(fromKmb.map((axis) => axis.id));
    expect(fromCtb.map((axis) => axis.active)).toEqual(fromKmb.map((axis) => axis.active));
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
    expect(choices.journeys.map((journey) => journey.label)).toEqual([
      "Standard",
      "Alternate route",
    ]);
    expect(choices.journeys.map((journey) => journey.special)).toEqual([false, true]);
    expect(choices.journeys.every((journey) => journey.row.operator === "CTB")).toBe(true);
  });

  it("prefers the operator's journey description before the generated alternative label", () => {
    const standard = kmb("O", 1, "Stop A", "Stop E");
    const special: RouteEntry = {
      ...kmb("O", 2, "Stop A", "Stop C"),
      description: { en: "Saturday short working", tc: "星期六短程班次", sc: null },
    };
    const input = {
      entry: standard,
      rows: [standard, special],
      journeys: [
        journey("KMB", "O", "ABCDE", { serviceType: 1 }),
        journey("KMB", "O", "ABC", { serviceType: 2 }),
      ],
      stopAt,
    };
    const choices = jointLineChoices({ ...input, lang: "en" })!;
    expect(choices.journeys.map((journey) => journey.label)).toEqual([
      "Standard",
      "Saturday short working",
    ]);
    const chineseChoices = jointLineChoices({ ...input, lang: "tc" })!;
    expect(chineseChoices.journeys.map((journey) => journey.label)).toEqual([
      "正常班次",
      "星期六短程班次",
    ]);
  });

  it("offers a journey the company on screen does not run, without naming either company", () => {
    // Citybus's outbound page. KMB runs a short-working on this axis that Citybus does not, so
    // it is listed — a rider on a number both companies run can catch it — and sparkled
    // because it is not the ordinary service. The row it opens is KMB's, whose stops, fare and
    // times are the ones that pill promises; the company itself is that row's business, and the
    // stop view and the saved lines list are where a rider reads it.
    const choices = build(rows[3]!);
    const special = choices.journeys.find((journey) => journey.label.startsWith("Special"))!;
    expect(special.special).toBe(true);
    expect(special.row.operator).toBe("KMB");
    expect(choices.journeys.find((journey) => journey.label === "Standard")!.special).toBe(false);
  });

  it("marks a special journey the way the rest of the app marks one", () => {
    /*
     * A pill that is not the ordinary service carries the app's violet mark, and the mark names
     * the attribute: KMB spells a journey out as a service type ("Service"), Citybus publishes
     * it as another pattern ("Pattern"). Both are the same thing to a rider, so both are violet
     * and neither is a bare diamond beside a label.
     */
    const fromKmb = build(rows[3]!);
    const kmbSpecial = fromKmb.journeys.find((journey) => journey.label.startsWith("Special"))!;
    expect(kmbSpecial.special).toBe(true);
    expect(kmbSpecial.reason).toBe("service");

    const fromCtb = build(rows[4]!);
    const ctbAlternate = fromCtb.journeys.find((journey) => journey.label.startsWith("Alternate"))!;
    expect(ctbAlternate.special).toBe(true);
    expect(ctbAlternate.reason).toBe("pattern");

    // The ordinary pill carries no mark at all.
    expect(fromKmb.journeys.find((journey) => journey.label === "Standard")!.reason).toBeNull();
  });

  it("names one standard for the line, even where the two companies disagree", () => {
    /*
     * R8's shape. LWB's service type 1 is a direct run — it skips the stops the other patterns
     * call at — while the journey Citybus publishes plainly, and the one LWB numbers 2, is the
     * longer way round. Reading each company's plainness separately named both of them
     * "Standard": two standards on one line, and, worse, a pill marked as special whose label
     * said "Standard".
     *
     * The line's standard is the journey both companies run plainly. A pattern one of them runs
     * on its own is an alternative, which is what it is.
     */
    const r8rows = [
      kmb("O", 1, "Stop A", "Stop E", "R8"),
      kmb("O", 2, "Stop A", "Stop E", "R8"),
      ctb("O", undefined, "Stop A", "Stop E", "R8"),
    ];
    const r8journeys: JointJourney[] = [
      journey("KMB", "O", "ADE", { serviceType: 1, code: "R8" }),
      journey("KMB", "O", "ABCDE", { serviceType: 2, code: "R8" }),
      journey("CTB", "O", "ABCDE", { code: "R8" }),
    ];
    const buildR8 = (entry: RouteEntry) =>
      jointLineChoices({
        entry,
        rows: jointRowsOf(r8rows, entry),
        journeys: r8journeys,
        stopAt,
        lang: "en",
      })!;

    for (const entry of r8rows) {
      const choices = buildR8(entry);
      const standards = choices.journeys.filter((journey) => journey.label === "Standard");
      expect(standards).toHaveLength(1);
      expect(standards[0]!.special).toBe(false);
      // LWB's direct run is listed as an alternative, and marked like one.
      const direct = choices.journeys.find((journey) => journey.row.serviceType === 1)!;
      expect(direct.label).toBe("Alternate route");
      expect(direct.special).toBe(true);
      expect(direct.reason).toBe("pattern");
    }
    // The standard pill opens the company's own row of that journey: KMB's service type 2 on
    // KMB's page, Citybus's plain row on Citybus's — one journey, two company rows.
    const standard = (entry: RouteEntry) =>
      buildR8(entry).journeys.find((journey) => journey.label === "Standard")!;
    expect(standard(r8rows[0]!).row).toMatchObject({ operator: "KMB", serviceType: 2 });
    expect(standard(r8rows[2]!).row).toMatchObject({ operator: "CTB", variant: undefined });

    // Whichever company's page is open, the words are the same.
    expect(buildR8(r8rows[0]!).journeys.map((journey) => journey.label)).toEqual(
      buildR8(r8rows[2]!).journeys.map((journey) => journey.label),
    );
  });

  it("lists the standard journey first, whatever order the feeds published", () => {
    /*
     * R8's shape again, seen from the pill row: the ledger orders the axis by operator and code,
     * so LWB's service type 1 — the direct run, which is no company's ordinary journey here —
     * comes out first and "Standard" lands in the middle. A list whose first pill is an
     * alternative reads as if the alternative were the norm.
     */
    const r8rows = [
      kmb("O", 1, "Stop A", "Stop E", "R8"),
      kmb("O", 2, "Stop A", "Stop E", "R8"),
      ctb("O", undefined, "Stop A", "Stop E", "R8"),
    ];
    const r8journeys: JointJourney[] = [
      journey("KMB", "O", "ADE", { serviceType: 1, code: "R8" }),
      journey("KMB", "O", "ABCDE", { serviceType: 2, code: "R8" }),
      journey("CTB", "O", "ABCDE", { code: "R8" }),
    ];
    for (const entry of r8rows) {
      const choices = jointLineChoices({
        entry,
        rows: jointRowsOf(r8rows, entry),
        journeys: r8journeys,
        stopAt,
        lang: "en",
      })!;
      expect(choices.journeys[0]!.label).toBe("Standard");
      expect(choices.journeys.filter((journey) => journey.label === "Standard")).toHaveLength(1);
    }
  });

  it("gives the plate the same answer as the pill on every page of the number", () => {
    /*
     * R8 once more, from the heading this time. The plate used to read the opened row's own code
     * while the switch read the ledger, so on the axis whose standard is the journey both
     * companies run, LWB's direct run was violet as a pill and bare as a plate — one page
     * carrying two verdicts about one bus, and a sibling page carrying one it did not carry.
     * Whatever row is open, the plate now wears the mark of the pill that is pressed, and a
     * standard journey wears none.
     */
    const r8rows = [
      kmb("O", 1, "Stop A", "Stop E", "R8"),
      kmb("O", 2, "Stop A", "Stop E", "R8"),
      ctb("O", undefined, "Stop A", "Stop E", "R8"),
    ];
    const r8journeys: JointJourney[] = [
      journey("KMB", "O", "ADE", { serviceType: 1, code: "R8" }),
      journey("KMB", "O", "ABCDE", { serviceType: 2, code: "R8" }),
      journey("CTB", "O", "ABCDE", { code: "R8" }),
    ];
    for (const entry of r8rows) {
      const choices = jointLineChoices({
        entry,
        rows: jointRowsOf(r8rows, entry),
        journeys: r8journeys,
        stopAt,
        lang: "en",
      })!;
      for (const pill of choices.journeys) {
        const plate = journeyMark(pill, pill.row, "en");
        expect(plate.length === 0).toBe(!pill.special);
      }
      // The direct run: plain as a code, an alternative as a journey — and marked like one.
      const direct = choices.journeys.find((pill) => pill.row.serviceType === 1)!;
      expect(journeyMark(direct, direct.row, "en").map((mark) => mark.text)).toEqual([
        direct.label,
      ]);
    }
  });

  it("still names a standard on a direction nothing is published plainly for", () => {
    // 102P and 118 have a spur only a KMB short-working runs. There is no ordinary journey
    // there to name, and a page that answered "no standard" would paint its only bus violet.
    const spurRows = [kmb("O", 3, "Stop C", "Stop E")];
    const spurJourneys: JointJourney[] = [journey("KMB", "O", "CDE", { serviceType: 3 })];
    const choices = jointLineChoices({
      entry: spurRows[0]!,
      rows: spurRows,
      journeys: spurJourneys,
      stopAt,
      lang: "en",
    })!;
    expect(choices.journeys.map((journey) => journey.label)).toEqual(["Standard"]);
    expect(choices.journeys[0]!.special).toBe(false);
  });

  it("gives a mark to exactly the journeys it sparkles", () => {
    for (const row of rows) {
      for (const journey of build(row).journeys) {
        expect(journey.special).toBe(journey.reason !== null);
      }
    }
  });

  it("never puts a company's name on a journey pill", () => {
    // The wheel of the whole thing: one line, one set of pills. A company on a pill would be
    // the only word that changed when the page did, and it would read as a restriction on the
    // one company that runs the journey — see the stop view, where the badge belongs.
    for (const row of rows) {
      const choices = build(row);
      for (const label of choices.journeys.map((journey) => journey.label)) {
        expect(label).not.toMatch(/KMB|LWB|CTB|Citybus|九巴|城巴/);
      }
    }
  });

  it("opens the other company's row when only that company runs the journey", () => {
    // KMB's inbound axis carries Citybus's short-working, which KMB does not run; the pill is
    // still offered, and it opens Citybus's row.
    const choices = build(rows[2]!);
    const alternate = choices.journeys.find((journey) => journey.label.startsWith("Alternate"))!;
    expect(alternate.special).toBe(true);
    expect(alternate.row).toMatchObject({ operator: "CTB", direction: "I", variant: 1 });
  });

  it("does not repeat a pill's words when two journeys differ only by where they stop", () => {
    // KMB's two specials both end early; on a list of four pills "Special trip" twice tells a
    // rider nothing about which bus is which, so the destination is in the label.
    const choices = build(rows[0]!);
    const labels = choices.journeys.map((journey) => journey.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("offers the same journeys from either company's page of one direction", () => {
    // The point of one line: a rider on Citybus's page of 101 must get KMB's short-workings as
    // switches, and the other way round. Same journeys, same order, same words — only which
    // row each pill opens differs, because that row's stops and times are its company's.
    const fromKmb = build(rows[0]!).journeys;
    const fromCtb = build(rows[3]!).journeys;
    expect(fromCtb.map((journey) => journey.id)).toEqual(fromKmb.map((journey) => journey.id));
    expect(fromCtb.map((journey) => journey.label)).toEqual(
      fromKmb.map((journey) => journey.label),
    );
    // The same words on both sides, so a rider arriving from either company reads one list.
    expect(fromCtb.map((journey) => journey.special)).toEqual(
      fromKmb.map((journey) => journey.special),
    );
    // The KMB-only short-working is offered from Citybus's page, and opens KMB's row.
    expect(fromCtb.find((journey) => journey.label.startsWith("Special"))!.row.operator).toBe(
      "KMB",
    );
    // And the ordinary, which both run, opens the row of the company whose page this is.
    expect(fromCtb.find((journey) => journey.label === "Standard")!.row.operator).toBe("CTB");
    expect(fromKmb.find((journey) => journey.label === "Standard")!.row.operator).toBe("KMB");
  });

  it("calls a journey the same thing whichever company's page is open", () => {
    // The real shape of 101: Citybus publishes one row each way, KMB files three short-workings
    // on the same direction. A pill named by comparing rows *of the company on screen* gets the
    // comparison wrong on the Citybus page — there is no KMB sibling to clash with, so the
    // numbering branch takes over and the same bus is called "Special trip 3" there and
    // "Special trip · Belcher's Street" on the KMB page. Named over the whole axis, it does not.
    const manyRows = [
      kmb("O", 1, "Stop A", "Stop E"),
      kmb("O", 2, "Stop A", "Stop C"),
      kmb("O", 3, "Stop A", "Stop D"),
      kmb("O", 9, "Stop A", "Stop F"),
      ctb("I", undefined, "Stop A", "Stop E"),
    ];
    const manyJourneys = [
      journey("KMB", "O", "ABCDE", { serviceType: 1 }),
      journey("KMB", "O", "ABC", { serviceType: 2 }),
      journey("KMB", "O", "ABCD", { serviceType: 3 }),
      journey("KMB", "O", "ABCDEF", { serviceType: 9 }),
      journey("CTB", "I", "ABCDE"),
    ];
    const choicesFrom = (entry: RouteEntry) =>
      jointLineChoices({
        entry,
        rows: jointRowsOf(manyRows, entry),
        journeys: manyJourneys,
        stopAt,
        lang: "en",
      })!;

    const fromKmb = choicesFrom(manyRows[0]!).journeys;
    const fromCtb = choicesFrom(manyRows[4]!).journeys;
    expect(fromCtb.map((journey) => journey.label)).toEqual(
      fromKmb.map((journey) => journey.label),
    );
    // And opening one of the short-workings does not rename its neighbours either.
    const fromSpecial = choicesFrom(manyRows[3]!).journeys;
    expect(fromSpecial.map((journey) => journey.label)).toEqual(
      fromKmb.map((journey) => journey.label),
    );
    // Distinguishable pills, the ordinary first, and no company in any of them.
    expect(fromKmb[0]!.label).toBe("Standard");
    const labels = fromKmb.map((journey) => journey.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.slice(1).every((label) => label.startsWith("Special trip"))).toBe(true);
  });

  it("marks the pill the page is already on", () => {
    const choices = build(rows[1]!);
    expect(choices.journeys.filter((journey) => journey.active)).toHaveLength(1);
    expect(choices.journeys.find((journey) => journey.active)!.row.serviceType).toBe(2);
  });

  it("gives a circular number no direction to switch to", () => {
    const loopRows = [
      kmb("O", 1, "Stop A", "Stop A", "110"),
      ctb("O", undefined, "Stop A", "Stop A", "110"),
    ];
    const loopJourneys = [
      journey("KMB", "O", "ABCDA", { to: "Stop A (Circular)", code: "110" }),
      journey("CTB", "O", "ABCDA", { to: "Stop A", code: "110" }),
    ];
    const choices = jointLineChoices({
      entry: loopRows[0]!,
      rows: loopRows,
      journeys: loopJourneys,
      stopAt,
      lang: "en",
    })!;
    expect(choices.axisKind).toBe("loop");
    expect(choices.journeys).toHaveLength(2);
    expect(choices.journeys.every((journey) => journey.row.code === "110")).toBe(true);
  });

  it("is silent for a number only one company runs", () => {
    const alone = { ...rows[0]!, code: "999" };
    expect(
      jointLineChoices({
        entry: alone,
        rows: [alone],
        journeys: [journeys[0]!],
        stopAt,
        lang: "en",
      }),
    ).toBeNull();
  });
});
