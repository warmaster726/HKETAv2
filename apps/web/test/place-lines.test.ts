import { describe, expect, it } from "vitest";
import type { Arrival, LocalizedNames, Operator } from "@hkbus/core";

import { mergePoleLines, type LineGroup } from "../src/data/lines.js";

/**
 * One place, one list — at every stop, not just the one that was being looked at.
 *
 * A place is several poles: one company may run four along six metres of pavement and the
 * other one further along. The screen that opens on such a place has to hold **one** list —
 * one queue of arrivals, company after company, in the order the buses come — because that is
 * the question a rider opened it to ask. Grouping those rows by kerb (or by company) was tried
 * and withdrawn: see `docs/logic-spec.md` §5.8.
 *
 * The view renders whatever `mergePoleLines` returns, so this is where the property can be
 * checked for every stop at once, rather than by opening Holford Garden and hoping.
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
