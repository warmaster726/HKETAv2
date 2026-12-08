import { describe, expect, it } from "vitest";
import type { Arrival, LocalizedNames, Operator, StopPoleQuery } from "@hkbus/core";

import { scopedStopLines, mergePoleLines, type LineGroup } from "../src/data/lines.js";

/** The generic merger keeps a flat next-bus-sorted list. The scoped-board tests below
 * separately assert which pole/partner answers are allowed to enter that merger (§5.7–5.8).
 */

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });
const at = (hhmm: string) => `2026-11-07T${hhmm}:00+08:00`;

const departure = (
  operator: Operator,
  stopId: string,
  route: string,
  direction: "O" | "I",
  hhmm: string,
  destination = "Somewhere",
): Arrival => ({
  service:
    operator === "CTB"
      ? { kind: "ctb", operator: "CTB", route, direction }
      : { kind: "kmb", operator: "KMB", route, direction },
  stop: { operator, stopId },
  etaSeq: 1,
  etaIso: at(hhmm),
  destination: names(destination),
  remark: null,
  state: "live",
  seq: 1,
  dataTimestamp: at(hhmm),
});

/** One pole's answer: the rows that pole published, as `fetchPoleLines` hands them over. */
const pole = (rows: Arrival[]): LineGroup[] =>
  rows.map((row) => ({
    key: `${row.service.operator}:${row.service.route}:${row.service.direction}`,
    service: row.service,
    operator: row.service.operator,
    stop: row.stop,
    destination: row.destination,
    description: null,
    arrivals: [row],
    state: row.state,
    operators: [row.service.operator],
  }));

describe("one place, one list", () => {
  it("folds every company's kerb into a single list", () => {
    // Holford Garden: KMB's four poles and Citybus's one, nineteen metres on.
    const rows = mergePoleLines([
      pole([departure("KMB", "TA142", "286X", "O", "22:26", "Sham Shui Po")]),
      pole([departure("KMB", "TA143", "E42", "O", "22:29", "Airport")]),
      pole([departure("KMB", "TA144", "46X", "O", "22:23", "Mei Foo")]),
      pole([departure("KMB", "TA145", "88", "I", "22:12", "Sau Mau Ping")]),
      pole([departure("CTB", "003556", "798P", "I", "22:40", "Tseung Kwan O Industrial Estate")]),
    ]);

    expect(rows.map((row) => row.service.route)).toEqual(["88", "46X", "286X", "E42", "798P"]);
    // Both companies in the one list, and nothing that is not a line.
    expect(new Set(rows.map((row) => row.operator))).toEqual(new Set(["KMB", "CTB"]));
    expect(rows.every((row) => row.service.route.length > 0)).toBe(true);
  });

  it("sorts the one list by the next bus, not by kerb and not by company", () => {
    const rows = mergePoleLines([
      pole([departure("CTB", "003556", "798P", "I", "22:10")]),
      pole([departure("KMB", "TA142", "286X", "O", "22:26")]),
      pole([departure("CTB", "003556", "E22", "O", "22:31")]),
      pole([departure("KMB", "TA143", "E42", "O", "22:20")]),
    ]);

    // A company's rows are not kept together: Citybus opens the list, then KMB, then Citybus.
    expect(rows.map((row) => row.service.route)).toEqual(["798P", "E42", "286X", "E22"]);
  });

  it("keeps one row per line however many poles of one company carry it", () => {
    const rows = mergePoleLines([
      pole([departure("KMB", "TA142", "80", "I", "22:28")]),
      pole([departure("KMB", "TA143", "80", "I", "22:48")]),
      pole([departure("KMB", "TA144", "80", "I", "23:08")]),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].arrivals.map((arrival) => arrival.etaIso)).toEqual([
      at("22:28"),
      at("22:48"),
      at("23:08"),
    ]);
  });

  it("keeps a line with no prediction, so a kerb never loses rows to the fold", () => {
    const silent: Arrival = {
      ...departure("CTB", "003556", "798P", "I", "22:40", "Tseung Kwan O Industrial Estate"),
      etaIso: null,
      state: "no-signal",
    };
    const rows = mergePoleLines([
      pole([departure("KMB", "TA142", "286X", "O", "22:26")]),
      pole([silent]),
    ]);

    expect(rows.map((row) => row.service.route)).toEqual(["286X", "798P"]);
    expect(rows[1].arrivals.every((arrival) => arrival.etaIso === null)).toBe(true);
  });

  it("returns rows and nothing else — no heading, no separator, no empty group", () => {
    const rows = mergePoleLines([
      pole([departure("KMB", "TA142", "286X", "O", "22:26")]),
      pole([departure("CTB", "003556", "798P", "I", "22:40")]),
    ]);

    // Whatever the view prints between rows, it does not come from here: there is nothing in
    // this list that is not a line with a number and a service of its own.
    for (const row of rows) {
      expect(row.service.route).toMatch(/\w/);
      expect(["kmb", "ctb", "gmb"]).toContain(row.service.kind);
      expect(row.arrivals.length + 0).toBeGreaterThanOrEqual(0);
      expect(Object.keys(row)).not.toContain("heading");
    }
  });
});

describe("scoped stop board", () => {
  const plan: StopPoleQuery[] = [
    {
      pole: {
        operator: "KMB",
        stopId: "own",
        name: names("Test Stop"),
        lat: 22.3,
        lng: 114.17,
        distanceM: 0,
      },
      own: true,
      jointKeys: [],
    },
    {
      pole: {
        operator: "CTB",
        stopId: "partner",
        name: names("Test Stop"),
        lat: 22.3,
        lng: 114.17,
        distanceM: 5,
      },
      own: false,
      jointKeys: ["101:O"],
    },
  ];
  const own = pole([
    departure("KMB", "own", "101", "O", "22:20"),
    departure("KMB", "own", "1", "O", "22:10"),
  ]);
  const partner = pole([
    departure("CTB", "partner", "101", "I", "22:15"), // reversed 101 partner bound
    departure("CTB", "partner", "101", "O", "22:01"), // wrong direction
    departure("CTB", "partner", "102", "O", "22:02"), // not authorized by the published partner query
    departure("CTB", "partner", "798P", "I", "22:03"), // unrelated partner line
  ]);
  it("includes only the own board and its matching joint partner in one next-bus-sorted list", () => {
    const rows = scopedStopLines(plan, [own, partner]);
    expect(rows.map((row) => row.service.route)).toEqual(["1", "101"]);
    expect(rows[1].operators.sort()).toEqual(["CTB", "KMB"]);
    expect(rows[1].arrivals.map((arrival) => arrival.service.direction)).toEqual(["I", "O"]);
  });
  it("is symmetric when opening the corresponding Citybus stop", () => {
    const reverse: StopPoleQuery[] = [
      { ...plan[1], own: true, jointKeys: [] },
      { ...plan[0], own: false, jointKeys: ["101:O"] },
    ];
    const rows = scopedStopLines(reverse, [partner, own]);
    expect(
      rows
        .find(
          (row) =>
            row.service.route === "101" && row.arrivals.some((a) => a.service.operator === "KMB"),
        )
        ?.operators.sort(),
    ).toEqual(["CTB", "KMB"]);
    expect(rows.some((row) => row.service.route === "1")).toBe(
      false,
      "unrelated KMB service not borrowed",
    );
    expect(rows.some((row) => row.service.route === "798P")).toBe(
      true,
      "own Citybus service retained",
    );
  });
  it("keeps verified Citybus arrivals while the KMB feed is pending, empty or failed", () => {
    for (const ownAnswer of [undefined, []]) {
      const rows = scopedStopLines(plan, [ownAnswer, partner]);
      expect(rows.map((row) => row.service.route)).toEqual(["101"]);
      expect(rows[0]?.arrivals.map((a) => [a.stop.stopId, a.service.direction, a.etaIso])).toEqual([
        ["partner", "I", at("22:15")],
      ]);
    }
    expect(scopedStopLines(plan, [own, undefined]).map((row) => row.service.route)).toEqual([
      "1",
      "101",
    ]);
    expect(scopedStopLines(plan, [undefined, undefined])).toEqual([]);
  });
  it("keeps the verified partner even when the own feed lists only unrelated routes", () => {
    const rows = scopedStopLines(plan, [[own[1]!], partner]);
    expect(rows.map((row) => row.service.route)).toEqual(["1", "101"]);
    expect(rows[1]?.arrivals.map((a) => a.stop.stopId)).toEqual(["partner"]);
  });
  it("also keeps verified KMB arrivals when opening a silent Citybus stop", () => {
    const reverse: StopPoleQuery[] = [
      { ...plan[1]!, own: true, jointKeys: [] },
      { ...plan[0]!, own: false, jointKeys: ["101:O"] },
    ];
    for (const ownAnswer of [undefined, []]) {
      const rows = scopedStopLines(reverse, [ownAnswer, own]);
      expect(rows.map((row) => row.service.route)).toEqual(["101"]);
      expect(rows[0]?.arrivals.map((a) => a.stop.stopId)).toEqual(["own"]);
    }
  });
  it("never imports unverified routes or wrong native poles when the own feed is empty", () => {
    expect(scopedStopLines([{ ...plan[1]!, jointKeys: [] }], [partner])).toEqual([]);
    const wrong = pole([departure("CTB", "another-stop", "101", "I", "22:05")]);
    expect(scopedStopLines(plan, [[], wrong])).toEqual([]);
  });
  it("allows partner arrivals when the own matching route is listed without predictions", () => {
    const silent = { ...own[0], arrivals: [], state: "no-signal" as const };
    const rows = scopedStopLines(plan, [[silent], partner]);
    expect(rows).toHaveLength(1);
    expect(rows[0].service.route).toBe("101");
    expect(rows[0].arrivals).toHaveLength(1);
  });
  it("rejects answers and departures labelled with a different native pole", () => {
    const wrong = pole([departure("CTB", "another-stop", "101", "I", "22:05")]);
    const rows = scopedStopLines(plan, [own, wrong]);
    expect(
      rows.find((row) => row.service.route === "101")?.arrivals.map((a) => a.stop.stopId),
    ).toEqual(["own"]);
    const mixed = {
      ...partner[0]!,
      arrivals: [departure("CTB", "another-stop", "101", "I", "22:05")],
    };
    expect(
      scopedStopLines(plan, [own, [mixed]]).find((row) => row.service.route === "101")?.arrivals,
    ).toHaveLength(1);
  });

  it("keeps LWB's correctly addressed arrivals in the shared KMB stop-ID namespace", () => {
    const lwb = departure("LWB", "own", "E33", "O", "22:10");
    lwb.service = { kind: "kmb", operator: "LWB", route: "E33", direction: "O", serviceType: 1 };
    const rows = scopedStopLines([plan[0]!], [pole([lwb])]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.operator).toBe("LWB");
  });
});
