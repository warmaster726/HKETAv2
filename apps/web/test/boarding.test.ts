import { describe, expect, it } from "vitest";
import type { Arrival, FareBook, LocalizedNames, Operator, ServiceRef } from "@hkbus/core";

import { boardableOnly, type LineGroup } from "../src/data/lines.js";

/**
 * A stop does not list the buses nobody can board.
 *
 * A pattern's last stop publishes no fare, and Citybus's drop-off tails publish none either:
 * the operator writes a zero in its price list at those kerbs and the builder records it as
 * `noboard`. The bus does call — to let people off — but it will not take a fare, so a row for
 * it at that kerb is a line the rider cannot use, and one that can say nothing about price
 * because there is no price. Those rows go.
 *
 * The line not to cross: "unpublished" is not "no boarding". A variant running its own loop, a
 * price list we could not fetch, a minibus that charges one price for the run — none of those
 * say the kerb is closed, and a rule that dropped them would delete real lines to hide a
 * missing number.
 */

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });

const line = (service: ServiceRef, stopId: string, operator: Operator = service.operator): LineGroup => {
  const arrival: Arrival = {
    service,
    stop: { operator, stopId },
    etaSeq: 1,
    etaIso: "2026-11-07T23:10:00+08:00",
    destination: names("Somewhere"),
    remark: null,
    state: "live",
    seq: 1,
    dataTimestamp: "2026-11-07T23:00:00+08:00",
  };
  return {
    key: `${service.operator}:${"route" in service ? service.route : ""}:${stopId}`,
    service,
    operator,
    stop: { operator, stopId },
    destination: names("Somewhere"),
    description: null,
    arrivals: [arrival],
    state: "live",
    operators: [operator],
  };
};

const kmb = (route: string, direction: "O" | "I"): ServiceRef => ({
  kind: "kmb",
  operator: "KMB",
  route,
  direction,
});
const ctb = (route: string, direction: "O" | "I"): ServiceRef => ({
  kind: "ctb",
  operator: "CTB",
  route,
  direction,
});

/** Sha Tin Station Bus Terminus: 263 outbound ends here, and its price list says so. */
const BOOK: FareBook = {
  "KMB:263:O": { full: 9.6, cheap: { ST937: 6.0 }, noboard: ["ST942"] },
  // 80 is priced but not sectional; 86K has no table at all where we are standing.
  "KMB:80:I": { full: 5.4 },
};

describe("a row nobody can board", () => {
  it("is dropped when the operator's own price list sells no ticket at this kerb", () => {
    const rows = boardableOnly([line(kmb("263", "O"), "ST942")], BOOK);
    expect(rows).toHaveLength(0);
  });

  it("keeps the same number at the kerb where the operator does sell one", () => {
    const rows = boardableOnly([line(kmb("263", "O"), "ST937")], BOOK);
    expect(rows.map((row) => row.stop.stopId)).toEqual(["ST937"]);
  });

  it("is dropped for a Citybus drop-off tail as well", () => {
    const book: FareBook = { "CTB:7:I": { full: 6.1, noboard: ["001422"] } };
    expect(boardableOnly([line(ctb("7", "I"), "001422")], book)).toHaveLength(0);
  });
});

describe("a row we simply have no price for", () => {
  it("stays — a missing table is ignorance, not a closed kerb", () => {
    // No "KMB:86K:I" entry at all: the variant may run its own loop, or the list may be
    // missing. Either way the bus takes fares and we do not know the number.
    const rows = boardableOnly([line(kmb("86K", "I"), "ST938")], BOOK);
    expect(rows).toHaveLength(1);
  });

  it("stays for a minibus, which publishes one price for the whole run", () => {
    const gmb: ServiceRef = {
      kind: "gmb",
      operator: "GMB",
      routeId: 2000316,
      routeSeq: 1,
      routeCode: "54",
    };
    expect(boardableOnly([line(gmb, "20003166")], BOOK)).toHaveLength(1);
  });

  it("stays when the price list has not arrived yet, so a slow catalogue hides nothing", () => {
    const rows = boardableOnly([line(kmb("263", "O"), "ST942")], undefined);
    expect(rows).toHaveLength(1);
    expect(boardableOnly([line(kmb("263", "O"), "ST942")], {})).toHaveLength(1);
  });
});

describe("the rest of the list", () => {
  it("keeps its order and its rows — the rule removes, it never sorts", () => {
    const rows = boardableOnly(
      [
        line(kmb("80", "I"), "ST942"),
        line(ctb("7", "I"), "001422"),
        line(kmb("263", "O"), "ST942"),
        line(kmb("263", "O"), "ST937"),
      ],
      { ...BOOK, "CTB:7:I": { full: 6.1, noboard: ["001422"] } },
    );
    expect(rows.map((row) => `${row.service.operator}:${"route" in row.service ? row.service.route : ""}`)).toEqual([
      "KMB:80",
      "KMB:263",
    ]);
  });
});
