import { describe, expect, it } from "vitest";
import type {
  Arrival,
  FareBook,
  LocalizedNames,
  Operator,
  ServiceRef,
  RouteEntry,
  StopPoleQuery,
} from "@hkbus/core";

import {
  markArrivalOnly,
  scopedStopLines,
  mergePoleLines,
  type LineGroup,
} from "../src/data/lines.js";

/** Final arrival-only calls are independent of prices; unknown order still fails open. */

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });

const line = (
  service: ServiceRef,
  stopId: string,
  operator: Operator = service.operator,
): LineGroup => {
  const arrival: Arrival = {
    service,
    stop: { operator, stopId },
    etaSeq: 1,
    etaIso: "2026-11-07T23:10:00+08:00",
    destination: names("Somewhere"),
    remark: null,
    state: "live",
    seq: null,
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
  serviceType: 1,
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
  it("is retained and labelled when the operator sells no ticket at this kerb", () => {
    const rows = markArrivalOnly([line(kmb("263", "O"), "ST942")], BOOK);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.arrivalOnly).toBe(true);
  });

  it("keeps the same number at the kerb where the operator does sell one", () => {
    const rows = markArrivalOnly([line(kmb("263", "O"), "ST937")], BOOK);
    expect(rows.map((row) => row.stop.stopId)).toEqual(["ST937"]);
  });

  it("labels a Citybus drop-off tail without dropping it", () => {
    const book: FareBook = { "CTB:7:I": { full: 6.1, noboard: ["001422"] } };
    expect(markArrivalOnly([line(ctb("7", "I"), "001422")], book)[0]?.arrivalOnly).toBe(true);
  });
});

describe("a row we simply have no price for", () => {
  it("stays — a missing table is ignorance, not a closed kerb", () => {
    // No "KMB:86K:I" entry at all: the variant may run its own loop, or the list may be
    // missing. Either way the bus takes fares and we do not know the number.
    const rows = markArrivalOnly([line(kmb("86K", "I"), "ST938")], BOOK);
    expect(rows).toHaveLength(1);
  });

  it("stays for a minibus, which publishes one price for the whole run", () => {
    const gmb: ServiceRef = {
      kind: "gmb",
      operator: "GMB",
      region: "HKI",
      routeId: 2000316,
      routeSeq: 1,
      routeCode: "54",
    };
    expect(markArrivalOnly([line(gmb, "20003166")], BOOK)).toHaveLength(1);
  });

  it("stays when neither fare nor final-call evidence has arrived", () => {
    const rows = markArrivalOnly([line(kmb("263", "O"), "ST942")], undefined);
    expect(rows).toHaveLength(1);
    expect(markArrivalOnly([line(kmb("263", "O"), "ST942")], {})).toHaveLength(1);
  });
});

describe("the rest of the list", () => {
  it("keeps every row and its order — the rule only annotates", () => {
    const rows = markArrivalOnly(
      [
        line(kmb("80", "I"), "ST942"),
        line(ctb("7", "I"), "001422"),
        line(kmb("263", "O"), "ST942"),
        line(kmb("263", "O"), "ST937"),
      ],
      { ...BOOK, "CTB:7:I": { full: 6.1, noboard: ["001422"] } },
    );
    expect(
      rows.map(
        (row) => `${row.service.operator}:${"route" in row.service ? row.service.route : ""}`,
      ),
    ).toEqual(["KMB:80", "CTB:7", "KMB:263", "KMB:263"]);
  });
});

const route = (service: ServiceRef, extra: Partial<RouteEntry> = {}): RouteEntry => ({
  operator: service.operator,
  code: service.kind === "gmb" ? (service.routeCode ?? "") : service.route,
  direction: service.kind === "gmb" ? "O" : service.direction,
  origin: names("Start"),
  destination: names("Somewhere"),
  ...(service.kind === "kmb" ? { serviceType: service.serviceType } : {}),
  ...(service.kind === "gmb" ? { routeId: service.routeId, routeSeq: service.routeSeq } : {}),
  ...(service.kind === "nlb" ? { routeId: service.routeId } : {}),
  ...extra,
});
const gmb: ServiceRef = {
  kind: "gmb",
  operator: "GMB",
  region: "HKI",
  routeId: 10,
  routeSeq: 1,
  routeCode: "1",
};
const nlb: ServiceRef = { kind: "nlb", operator: "NLB", routeId: 10, route: "1", direction: "O" };

describe("published final calls, independently of fares", () => {
  it.each([
    kmb("1", "O"),
    { ...kmb("1", "O"), operator: "LWB" } as ServiceRef,
    ctb("1", "O"),
    gmb,
    nlb,
  ])(
    "labels a final-only call for $operator with positive, missing or absent fare data",
    (service) => {
      const entry = route(
        service,
        service.kind === "ctb" || service.kind === "nlb"
          ? { stops: ["START", "END"] }
          : { endCall: ["END", false] },
      );
      // LWB's feed uses the KMB catalogue namespace.
      if (service.operator === "LWB") entry.operator = "KMB";
      for (const book of [undefined, {}, { [`${service.operator}:1:O`]: { full: 12.5 } }]) {
        expect(markArrivalOnly([line(service, "END")], book, [entry])[0]?.arrivalOnly).toBe(true);
        expect(markArrivalOnly([line(service, "START")], book, [entry])[0]?.arrivalOnly).toBe(
          false,
        );
      }
    },
  );

  it("retains and labels listed/no-prediction final calls too", () => {
    const row = { ...line(ctb("1", "O"), "END"), arrivals: [], state: "no-signal" as const };
    expect(
      markArrivalOnly([row], undefined, [route(row.service, { stops: ["A", "END"] })])[0]
        ?.arrivalOnly,
    ).toBe(true);
  });

  it.each([kmb("1", "O"), gmb, ctb("1", "O"), nlb])(
    "keeps an earlier boarding visit to a repeated final stop: $operator",
    (service) => {
      const entry = route(
        service,
        service.kind === "ctb" || service.kind === "nlb"
          ? { stops: ["END", "MID", "END"] }
          : { endCall: ["END", true] },
      );
      expect(markArrivalOnly([line(service, "END")], undefined, [entry])[0]?.arrivalOnly).toBe(
        false,
      );
    },
  );

  it("fails open for unknown order, even when the destination name matches the stop", () => {
    for (const service of [kmb("1", "O"), ctb("1", "O"), gmb, nlb]) {
      expect(markArrivalOnly([line(service, "END")], {}, [route(service)])[0]?.arrivalOnly).toBe(
        false,
      );
    }
  });

  it("does not use a different KMB bound or service type as endpoint evidence", () => {
    const service = kmb("1", "O");
    const entries = [
      route(kmb("1", "I"), { endCall: ["END", false] }),
      route({ ...service, serviceType: 2 } as ServiceRef, { endCall: ["END", false] }),
    ];
    expect(markArrivalOnly([line(service, "END")], undefined, entries)[0]?.arrivalOnly).toBe(false);
  });

  it("matches minibuses by native routeId AND routeSeq, not code or derived direction", () => {
    const entries = [
      route({ ...gmb, routeSeq: 2 }, { endCall: ["END", false] }),
      route({ ...gmb, routeId: 11 }, { endCall: ["END", false] }),
    ];
    expect(markArrivalOnly([line(gmb, "END")], undefined, entries)[0]?.arrivalOnly).toBe(false);
  });

  it("retains both native services and annotates only the ending KMB variant", () => {
    const ending = kmb("1", "O");
    const through = { ...ending, serviceType: 2 } as ServiceRef;
    const a = line(ending, "END");
    const b = line(through, "END");
    b.arrivals[0]!.etaIso = "2026-11-07T23:12:00+08:00";
    const coalesced = mergePoleLines([[a, b]]);
    expect(coalesced).toHaveLength(1);
    const rows = markArrivalOnly(coalesced, undefined, [
      route(ending, { endCall: ["END", false] }),
      route(through, { endCall: ["LATER", false] }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.arrivalOnly).toBe(false);
    expect(rows[0]!.arrivals.map((a) => [a.service, a.arrivalOnly])).toEqual([
      [ending, true],
      [through, false],
    ]);
    expect(rows[0]!.arrivals.map((a) => a.etaIso)).toEqual([
      a.arrivals[0]!.etaIso,
      b.arrivals[0]!.etaIso,
    ]);
    expect(a.arrivals).toHaveLength(1); // Annotation never mutates route/saved inputs.
  });

  it("keeps a Citybus row if an applicable pattern is through or unknown", () => {
    const service = ctb("1", "O");
    const end = route(service, { stops: ["A", "END"] });
    for (const other of [route(service, { stops: ["A", "END", "LATER"] }), route(service)]) {
      expect(markArrivalOnly([line(service, "END")], undefined, [end, other])[0]?.arrivalOnly).toBe(
        false,
      );
    }
  });

  it("ignores Citybus patterns that do not call at this native pole", () => {
    const service = ctb("1", "O");
    const entries = [
      route(service, { stops: ["A", "END"] }),
      route(service, { stops: ["B", "LATER"] }),
    ];
    expect(markArrivalOnly([line(service, "END")], undefined, entries)[0]?.arrivalOnly).toBe(true);
  });

  it.each(["KMB", "CTB"] as const)(
    "checks native poles before joint merging: ending %s does not mislabel its through partner",
    (endingOperator) => {
      const own = line(kmb("101", "O"), "OWN");
      const partner = line(ctb("101", "I"), "PARTNER");
      const plan: StopPoleQuery[] = [
        {
          pole: { ...own.stop, name: names("Stop"), lat: 22.3, lng: 114.17, distanceM: 0 },
          own: true,
          jointKeys: [],
        },
        {
          pole: { ...partner.stop, name: names("Stop"), lat: 22.3, lng: 114.17, distanceM: 5 },
          own: false,
          jointKeys: ["101:O"],
        },
      ];
      const entries = [
        route(own.service, { endCall: [endingOperator === "KMB" ? "OWN" : "LATER", false] }),
        route(partner.service, {
          stops: endingOperator === "CTB" ? ["A", "PARTNER"] : ["A", "PARTNER", "LATER"],
        }),
      ];
      const rows = scopedStopLines(plan, [[own], [partner]], undefined, entries);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.arrivalOnly).toBe(false);
      expect(rows[0]!.arrivals).toHaveLength(2);
      for (const arrival of rows[0]!.arrivals)
        expect(arrival.arrivalOnly).toBe(arrival.service.operator === endingOperator);
    },
  );
});

describe("Citybus final arrivals use their published native call evidence", () => {
  const service = ctb("1", "O");
  const ending = route(service, { destination: names("Short terminus"), stops: ["A", "END"] });
  const through = route(service, {
    destination: names("Further terminus"),
    stops: ["A", "END", "LATER"],
  });
  it("labels a short-working final call without mislabelling the through bus at the same pole", () => {
    const short = line(service, "END");
    short.arrivals[0]!.seq = 2;
    short.arrivals[0]!.destination = names("Short terminus");
    const longer = line(service, "END");
    longer.arrivals[0]!.seq = 2;
    longer.arrivals[0]!.destination = names("Further terminus");
    const marked = markArrivalOnly([short, longer], undefined, [ending, through]);
    expect(marked.map((row) => row.arrivalOnly)).toEqual([true, false]);
  });
  it("labels the published terminating destination even with no prediction or sequence", () => {
    const listed = { ...line(service, "END"), destination: ending.destination, arrivals: [] };
    const [marked] = markArrivalOnly([listed], undefined, [ending, through]);
    expect(marked?.arrivalOnly).toBe(true);
    expect(marked?.arrivals).toEqual([]);
  });
  it("uses call order even when two published patterns have the same destination", () => {
    const row = line(service, "END");
    row.arrivals[0]!.seq = 2;
    const other = route(service, { stops: ["A", "MID", "END", "LATER"] });
    expect(
      markArrivalOnly([row], undefined, [route(service, { stops: ["A", "END"] }), other])[0]
        ?.arrivalOnly,
    ).toBe(true);
  });
  it("distinguishes the final occurrence from an earlier boarding call on a circular Citybus pattern", () => {
    const loop = route(service, { stops: ["END", "MID", "END"] });
    const first = line(service, "END");
    first.arrivals[0]!.seq = 1;
    const last = line(service, "END");
    last.arrivals[0]!.seq = 3;
    expect(markArrivalOnly([first, last], undefined, [loop]).map((row) => row.arrivalOnly)).toEqual(
      [false, true],
    );
  });
  it("does not label contradictory or indistinguishable native patterns as arrival-only", () => {
    const row = line(service, "END");
    row.arrivals[0]!.seq = 99;
    expect(markArrivalOnly([row], undefined, [ending])[0]?.arrivalOnly).toBe(false);
    row.arrivals[0]!.seq = 2;
    row.arrivals[0]!.destination = ending.destination;
    expect(
      markArrivalOnly([row], undefined, [
        ending,
        { ...through, destination: ending.destination },
      ])[0]?.arrivalOnly,
    ).toBe(false);
  });
});
