import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  agreementBetween,
  agreementCounts,
  axesOf,
  axisOf,
  companiesOf,
  entriesOf,
  entryOf,
  jointLedger,
  realisationKey,
  type JointJourney,
  type JointLedger,
  type LocalizedNames,
  type Operator,
  type StopPosition,
} from "../src/index.js";

/**
 * The joint ledger, checked at the two ends that matter.
 *
 * Synthetic journeys first, because the cases that break a joint number are specific and hard
 * to find in the catalogue on demand: a swapped direction letter, a return trip filed under
 * the outbound letter, one company publishing a circular where the other publishes two
 * directions, a special that only one company runs. Each is a handful of rows and a made-up
 * street, and each is a claim about what the app will show.
 *
 * Real journeys second, from `fixtures/joint-ledger.json` — the published stop lists and
 * coordinates of seven numbers, captured from the catalogue. The synthetic tests say the rules
 * do what they were written to do; these say the numbers they were written for come out right.
 */

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });

/* ------------------------------------------------------------- a made-up town --- */

/**
 * Stops on a straight road, 220 m apart — far enough apart that the ledger's 100 m place
 * tolerance cannot merge two of them by accident.
 */
const ROAD = "ABCDEFGHJK".split("").map((letter, index) => ({
  letter,
  lat: 22.3 + index * 0.002,
  lng: 114.17,
}));

const ROAD_STOPS: Record<string, StopPosition> = {};
for (const point of ROAD) {
  for (const operator of ["KMB", "CTB"] as const) {
    ROAD_STOPS[`${operator}:${point.letter}`] = {
      lat: point.lat,
      lng: point.lng,
      name: names(`Stop ${point.letter}`),
    };
  }
}

const stopAt = (operator: Operator, stopId: string): StopPosition | undefined =>
  ROAD_STOPS[`${operator}:${stopId}`];

let counter = 0;

function journey(
  operator: Operator,
  direction: "O" | "I",
  stops: string,
  options: { serviceType?: number; variant?: number; from?: string; to?: string } = {},
): JointJourney {
  counter += 1;
  const letters = stops.split("");
  return {
    operator,
    code: "T1",
    direction,
    serviceType: options.serviceType,
    variant: options.variant,
    origin: names(options.from ?? `Stop ${letters[0]}`),
    destination: names(options.to ?? `Stop ${letters[letters.length - 1]}`),
    stops: letters,
  };
}

function ledgerOf(journeys: JointJourney[], options = {}): JointLedger {
  return jointLedger(journeys, { stopAt, ...options });
}

/** A compact way to say what a ledger contains, for assertions and failures alike. */
function shape(ledger: JointLedger): string[] {
  return ledger.axes.flatMap((axis) => [
    `axis ${axis.from.name.en} → ${axis.to.name.en}${axis.kind === "loop" ? " (loop)" : ""}`,
    ...ledger.entries
      .filter((entry) => entry.axis === axis.id)
      .map(
        (entry) =>
          `  ${entry.kind} ${entry.agreement} ${entry.realisations
            .map(
              (real) =>
                `${real.operator}${real.direction}${real.variant !== undefined ? `v${real.variant}` : (real.serviceType ?? 1)}`,
            )
            .join(" + ")}`,
      ),
  ]);
}

describe("official journey evidence can constrain cross-company pairing", () => {
  it("keeps similar stop sequences separate when no native crosswalk pair exists", () => {
    const journeys = [journey("KMB", "O", "ABCD"), journey("CTB", "O", "ABCD")];
    const ledger = ledgerOf(journeys, { sameJourney: () => false });
    assert.equal(ledger.entries.filter((entry) => entry.realisations.length > 1).length, 0);
    assert.equal(ledger.entries.filter((entry) => entry.agreement === "sole").length, 2);
  });

  it("allows only the explicitly crosswalked native pair", () => {
    const journeys = [journey("KMB", "O", "ABCD"), journey("CTB", "O", "ABCD")];
    const sameJourney = (_code: string, a: string, b: string): boolean =>
      new Set([a, b]).has("KMB:O:1") && new Set([a, b]).has("CTB:O:1");
    const ledger = ledgerOf(journeys, { sameJourney });
    assert.equal(ledger.entries.filter((entry) => entry.realisations.length > 1).length, 1);
  });
});

/* --------------------------------------------------------------- the bounds --- */

describe("a joint number's bounds are remapped by where the bus goes", () => {
  it("puts the two companies' opposite letters on one axis", () => {
    // 601, in miniature: KMB calls its Po Tat → Admiralty run "outbound" and Citybus calls
    // the same run "inbound". The letters disagree; the road does not.
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDEF", { from: "Stop A" }),
      journey("KMB", "I", "FEDCBA", { from: "Stop F" }),
      journey("CTB", "I", "ABCDEF", { from: "Stop A" }),
      journey("CTB", "O", "FEDCBA", { from: "Stop F" }),
    ]);

    assert.deepEqual(shape(ledger), [
      "axis Stop A → Stop F",
      "  ordinary same KMBO1 + CTBI1",
      "axis Stop F → Stop A",
      "  ordinary same KMBI1 + CTBO1",
    ]);

    const forward = ledger.axes[0]!;
    assert.deepEqual(forward.aliases, { KMB: ["O"], CTB: ["I"] });
    assert.equal(forward.hasOpposite, true);
    assert.equal(forward.kind, "bound");
  });

  it("files a return trip published under the outbound letter on its own axis", () => {
    // 87K's shape: one company publishes both directions as "O", distinguished only by
    // service_type. The axis is decided by the stops, so nothing has to know about the letter.
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDE", { serviceType: 1 }),
      journey("KMB", "O", "EDCBA", { serviceType: 3 }),
      journey("CTB", "O", "ABCDE"),
      journey("CTB", "I", "EDCBA"),
    ]);

    assert.deepEqual(shape(ledger), [
      "axis Stop A → Stop E",
      "  ordinary same KMBO1 + CTBO1",
      "axis Stop E → Stop A",
      // KMB files this return trip as service_type 3, so on this axis it is KMB that is
      // running a special and Citybus that is running its ordinary service.
      "  special same KMBO3 + CTBI1",
    ]);
    assert.equal(ledger.axes[1]!.aliases.KMB?.join(), "O");
  });

  it("makes a one-sided bound an axis with one company on it", () => {
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCD"),
      journey("KMB", "I", "DCBA"),
      journey("CTB", "O", "ABCD"),
    ]);

    const backwards = ledger.axes.find((axis) => axis.from.name.en === "Stop D")!;
    assert.equal(backwards.realisations.length, 1);
    assert.equal(backwards.hasOpposite, true);
    const entries = entriesOf(ledger, backwards.id);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.agreement, "sole");
    assert.deepEqual(companiesOf(entries[0]!), ["KMB"]);
  });

  it("keeps a short-working on its parent's axis rather than giving it one", () => {
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDEFGH", { serviceType: 1 }),
      journey("KMB", "O", "ABCDE", { serviceType: 2, to: "Stop E" }),
      journey("KMB", "I", "HGFEDCBA"),
      journey("CTB", "O", "ABCDEFGH"),
      journey("CTB", "I", "HGFEDCBA"),
    ]);

    assert.equal(ledger.axes.length, 2);
    const forward = ledger.axes.find((axis) => axis.from.name.en === "Stop A")!;
    const entries = entriesOf(ledger, forward.id);
    assert.equal(entries.length, 2);
    assert.equal(entries[0]!.agreement, "same");
    assert.equal(entries[1]!.kind, "special");
    assert.equal(entries[1]!.agreement, "sole");
  });
});

/* ---------------------------------------------------------------- the loops --- */

describe("a circular journey is placed by what it covers", () => {
  it("serves both directions when it covers both", () => {
    // 110, in miniature: KMB publishes one circular journey where Citybus publishes two
    // directions. One bus, both axes, and on each axis it is the ordinary service.
    const loop = journey("KMB", "O", "ABCDEFGEDCBA", { serviceType: 1, to: "Stop A (Circular)" });
    const ledger = ledgerOf([
      loop,
      journey("CTB", "O", "ABCDE", { to: "Stop E" }),
      journey("CTB", "I", "EDCBA"),
    ]);

    assert.equal(ledger.axes.length, 2);
    assert.deepEqual(
      ledger.axes.map((axis) => axis.servedByLoop),
      [true, true],
    );
    for (const axis of ledger.axes) {
      const entries = entriesOf(ledger, axis.id);
      assert.equal(entries.length, 1, `axis ${axis.id}`);
      assert.equal(entries[0]!.agreement, "same");
      assert.deepEqual(
        entries[0]!.realisations.map((real) => real.operator),
        ["KMB", "CTB"],
      );
    }

    // The realisation is the leg of the loop that *is* this axis, not the whole circuit.
    const outbound = ledger.axes.find((axis) => axis.from.name.en === "Stop A")!;
    const kmb = entriesOf(ledger, outbound.id)[0]!.realisations[0]!;
    assert.deepEqual(kmb.places.length, 5);
    assert.equal(kmb.loop, true);
  });

  it("keeps an axis of its own when it covers neither direction", () => {
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDA", { to: "Stop A (Circular)" }),
      journey("CTB", "O", "EFGH"),
      journey("CTB", "I", "HGFE"),
    ]);

    assert.equal(ledger.axes.length, 3);
    const loopAxis = axesOf(ledger).find((axis) => axis.kind === "loop")!;
    assert.equal(loopAxis.from.name.en, "Stop A");
    assert.equal(loopAxis.to.name.en, "Stop A");
    assert.equal(loopAxis.servedByLoop, false);
  });

  it("gives two companies' circulars one axis", () => {
    // S1: both operators publish the number as a circular, with the same kerbs.
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDA", { to: "Stop A (Circular)" }),
      journey("CTB", "O", "ABCDA", { variant: undefined, to: "Stop A" }),
    ]);

    assert.equal(ledger.axes.length, 1);
    const axis = ledger.axes[0]!;
    assert.equal(axis.kind, "loop");
    assert.equal(axis.servedByLoop, false, "the axis *is* the loop, it is not served by one");
    assert.deepEqual(axis.aliases, { KMB: ["O"], CTB: ["O"] });
    assert.equal(entriesOf(ledger)[0]!.agreement, "same");
  });
});

/* ------------------------------------------------------------- the patterns --- */

describe("a pattern mismatch becomes one entry that says so", () => {
  it("pairs both companies' specials when they run the same special", () => {
    // 171: KMB's service_type 2 and Citybus's stop list 1 are the same journey.
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDEFGH", { serviceType: 1 }),
      journey("KMB", "O", "ABCEFGH", { serviceType: 2 }),
      journey("CTB", "O", "ABCDEFGH"),
      journey("CTB", "O", "ABCEFGH", { variant: 1 }),
    ]);

    const entries = entriesOf(ledger);
    assert.equal(entries.length, 2);
    assert.deepEqual(
      entries.map((entry) => entry.agreement),
      ["same", "same"],
    );
    assert.deepEqual(entries[1]!.numbering, { KMB: 2, CTB: 1 });
  });

  it("marks a pair that agrees on most of the road as differing, with the difference", () => {
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDEFGH", { serviceType: 1 }),
      journey("CTB", "O", "ABCDEFGJ"),
    ]);

    const [entry] = entriesOf(ledger);
    assert.equal(entry!.agreement, "differs");
    assert.ok(entry!.difference);
    assert.deepEqual(entry!.difference!.onlyA, ["Stop H"]);
    assert.deepEqual(entry!.difference!.onlyB, ["Stop J"]);
    assert.ok(entry!.difference!.order > 0.8 && entry!.difference!.order < 1);
  });

  it("never merges one company's two rows into one entry", () => {
    // 102: Citybus publishes three stop lists for one direction, KMB one. Three stop lists
    // are three journeys — a one-stop difference scores 0.97, which is why the operator's own
    // numbering, not the score, decides how many journeys a company runs.
    const ledger = ledgerOf([
      journey("KMB", "O", "ABCDEFGH"),
      journey("CTB", "O", "ABCDEFGH"),
      journey("CTB", "O", "ABCDEFG", { variant: 1 }),
      journey("CTB", "O", "ABCDEFJ", { variant: 2 }),
    ]);

    const entries = entriesOf(ledger);
    assert.equal(entries.length, 3);
    assert.deepEqual(
      entries.map((entry) => entry.realisations.map((real) => real.key)),
      [["KMB:O:1", "CTB:O:1"], ["CTB:O:v1"], ["CTB:O:v2"]],
    );
  });

  it("scores a journey against another as the weakest of order and coverage", () => {
    const same = agreementBetween(["a", "b", "c", "d"], ["a", "b", "c", "d"]);
    assert.equal(same.score, 1);

    const shorter = agreementBetween(["a", "b"], ["a", "b", "c", "d"]);
    assert.equal(shorter.order, 0.5, "half of the longer list is matched");
    assert.equal(shorter.coverageA, 1);
    assert.equal(shorter.coverageB, 0.5);

    const reversed = agreementBetween(["a", "b", "c"], ["c", "b", "a"]);
    assert.equal(reversed.order, 1 / 3, "the same places in the other order are a different bus");
    assert.equal(reversed.score, 1 / 3);
  });
});

/* --------------------------------------------------------------- the ledger --- */

describe("the ledger holds together", () => {
  const journeys: JointJourney[] = [
    journey("KMB", "O", "ABCDEFGH", { serviceType: 1 }),
    journey("KMB", "O", "ABCDE", { serviceType: 2, to: "Stop E" }),
    journey("KMB", "I", "HGFEDCBA", { serviceType: 1 }),
    journey("CTB", "O", "ABCDEFGH"),
    journey("CTB", "O", "ABCDFGH", { variant: 1 }),
    journey("CTB", "I", "HGFEDCBA"),
  ];

  it("gives the same ledger whatever order the rows arrive in", () => {
    const forward = ledgerOf(journeys);
    const backward = ledgerOf([...journeys].reverse());
    const shuffled = ledgerOf([
      journeys[3]!,
      journeys[0]!,
      journeys[5]!,
      journeys[2]!,
      journeys[1]!,
      journeys[4]!,
    ]);
    assert.deepEqual(backward, forward);
    assert.deepEqual(shuffled, forward);
  });

  it("is idempotent: computing it twice changes nothing", () => {
    const first = ledgerOf(journeys);
    const second = ledgerOf(journeys);
    assert.deepEqual(first, second);
  });

  it("places every journey in exactly one entry per axis, and points every entry at an axis", () => {
    const ledger = ledgerOf(journeys);
    const placed = new Map<string, number>();
    for (const entry of ledger.entries) {
      assert.ok(
        ledger.axes.some((axis) => axis.id === entry.axis),
        entry.id,
      );
      for (const real of entry.realisations) {
        placed.set(real.key, (placed.get(real.key) ?? 0) + 1);
      }
    }
    assert.equal(placed.size, journeys.length);
    for (const count of placed.values()) assert.equal(count, 1);
  });

  it("says 'sole' only when one company runs the entry, and never claims agreement it lacks", () => {
    const ledger = ledgerOf(journeys);
    for (const entry of ledger.entries) {
      const companies = companiesOf(entry);
      if (entry.agreement === "sole") assert.equal(companies.length, 1, entry.id);
      else assert.equal(companies.length, 2, entry.id);
      if (entry.agreement === "same") assert.equal(entry.difference, undefined);
      if (entry.agreement === "differs") assert.ok(entry.difference, entry.id);
    }
    const counts = agreementCounts(ledger);
    assert.equal(counts.same + counts.differs + counts.sole, ledger.entries.length);
  });

  it("finds the entry and the axis a published row belongs to", () => {
    const ledger = ledgerOf(journeys);
    const row = { operator: "CTB" as Operator, direction: "O" as const, variant: 1 };
    const entry = entryOf(ledger, row);
    assert.ok(entry);
    assert.equal(entry!.agreement, "sole");
    assert.equal(axisOf(ledger, row)!.id, entry!.axis);
    assert.equal(entryOf(ledger, { operator: "CTB", direction: "I" as const, variant: 9 }), null);
    assert.equal(realisationKey(row), "CTB:O:v1");
    assert.equal(realisationKey({ operator: "KMB", direction: "O", serviceType: 1 }), "KMB:O:1");
  });

  it("survives journeys the directory has no coordinates for", () => {
    const ledger = jointLedger(
      [
        {
          operator: "KMB",
          code: "T9",
          direction: "O",
          serviceType: 1,
          origin: names("Nowhere"),
          destination: names("Elsewhere"),
          stops: ["X1", "X2", "X3"],
        },
        {
          operator: "CTB",
          code: "T9",
          direction: "O",
          origin: names("Nowhere"),
          destination: names("Elsewhere"),
          stops: [],
        },
      ],
      { stopAt },
    );

    assert.equal(ledger.axes.length, 1);
    const [entry] = entriesOf(ledger);
    // No coordinates: nothing is merged and nothing is claimed.
    assert.equal(entry!.agreement, "sole");
    assert.equal(ledger.places.length, 3);
  });
});

/* --------------------------------------------------------------- real numbers --- */

const FIXTURE = JSON.parse(
  readFileSync(new URL("./fixtures/joint-ledger.json", import.meta.url), "utf8"),
) as {
  journeys: JointJourney[];
  stops: Record<string, StopPosition>;
};

const realStopAt = (operator: Operator, stopId: string): StopPosition | undefined =>
  FIXTURE.stops[`${operator}:${stopId}`];

function realLedger(code: string): JointLedger {
  return jointLedger(
    FIXTURE.journeys.filter((row) => row.code === code),
    { stopAt: realStopAt },
  );
}

describe("the numbers the app actually shows", () => {
  it("601: one service per direction, two aliases, nothing to reconcile", () => {
    const ledger = realLedger("601");
    assert.deepEqual(
      ledger.axes.map((axis) => [axis.from.name.en, axis.to.name.en, axis.aliases]),
      [
        [
          "Admiralty - Admiralty Centre, Harcourt Road",
          "Po Tat Estate - Bus Terminus",
          { KMB: ["I"], CTB: ["O"] },
        ],
        [
          "Po Tat Estate - Bus Terminus",
          "Admiralty - Admiralty Centre, Harcourt Road",
          { KMB: ["O"], CTB: ["I"] },
        ],
      ],
    );
    assert.deepEqual(
      ledger.entries.map((entry) => [entry.kind, entry.agreement, entry.realisations.length]),
      [
        ["ordinary", "same", 2],
        ["ordinary", "same", 2],
      ],
    );
  });

  it("101: the ordinary is one entry, the four short-workings are KMB's alone", () => {
    const ledger = realLedger("101");
    assert.equal(ledger.axes.length, 2);
    assert.deepEqual(
      ledger.entries.map((entry) => [
        entry.axis.split(">")[0]!.split(":")[1],
        entry.kind,
        entry.agreement,
      ]),
      [
        ["kennedy-town", "ordinary", "same"],
        ["kennedy-town", "special", "sole"],
        ["kwun-tong-yue-man-square", "ordinary", "same"],
        ["kwun-tong-yue-man-square", "special", "sole"],
        ["kwun-tong-yue-man-square", "special", "sole"],
        ["kwun-tong-yue-man-square", "special", "sole"],
      ],
    );
    // The melted one: Citybus has no equivalent of any KMB special, so nothing is fused.
    assert.deepEqual(
      ledger.entries
        .filter((entry) => entry.agreement === "sole")
        .map((entry) => entry.realisations[0]!.key)
        .sort(),
      ["KMB:I:2", "KMB:O:2", "KMB:O:3", "KMB:O:9"],
    );
  });

  it("102: Citybus's two extra stop lists are two journeys, not one", () => {
    const ledger = realLedger("102");
    assert.deepEqual(
      ledger.entries.map((entry) => [
        entry.kind,
        entry.agreement,
        entry.realisations.map((real) => real.key),
      ]),
      [
        ["ordinary", "same", ["KMB:I:1", "CTB:I:1"]],
        ["special", "sole", ["CTB:I:v1"]],
        ["special", "sole", ["CTB:I:v2"]],
        ["ordinary", "same", ["KMB:O:1", "CTB:O:1"]],
      ],
    );
  });

  it("110: one KMB circular serves both of Citybus's directions", () => {
    const ledger = realLedger("110");
    assert.equal(ledger.axes.length, 2);
    for (const axis of ledger.axes) {
      assert.equal(axis.kind, "bound");
      assert.equal(axis.servedByLoop, true, axis.id);
      assert.equal(axis.hasOpposite, true, axis.id);
      const ordinary = entriesOf(ledger, axis.id).find((entry) => entry.kind === "ordinary")!;
      assert.equal(ordinary.agreement, "same");
      // One KMB row and one Citybus row per axis; which Citybus direction that is depends on
      // the axis, and the letter is never what pairs them.
      assert.deepEqual(ordinary.realisations.map((real) => real.key).sort(), [
        axis.to.name.en.includes("Mody") ? "CTB:O:1" : "CTB:I:1",
        "KMB:O:1",
      ]);
      // The KMB row is the same circular on both axes: one journey, two directions.
      assert.ok(ordinary.realisations.some((real) => real.key === "KMB:O:1" && real.loop));
    }
    // KMB's short-workings towards Mody Road have no Citybus counterpart.
    const toMody = ledger.axes.find((axis) => axis.to.name.en.includes("Mody"))!;
    assert.deepEqual(
      entriesOf(ledger, toMody.id)
        .filter((entry) => entry.agreement === "sole")
        .map((entry) => entry.realisations[0]!.key),
      ["KMB:O:2", "KMB:O:6"],
    );
  });

  it("171: three journeys each way, paired one for one", () => {
    const ledger = realLedger("171");
    assert.deepEqual(
      ledger.entries.map((entry) => [entry.agreement, entry.numbering]),
      [
        ["same", { KMB: 1, CTB: 1 }],
        ["same", { KMB: 2, CTB: 1 }],
        ["same", { KMB: 7, CTB: 2 }],
        ["same", { KMB: 1, CTB: 1 }],
        ["same", { KMB: 2, CTB: 1 }],
        ["same", { KMB: 9, CTB: 2 }],
      ],
    );
  });

  it("307: the Sheung Wan short-working is the same journey on both sides", () => {
    const ledger = realLedger("307");
    const entry = ledger.entries.find((candidate) => candidate.numbering.KMB === 3)!;
    assert.deepEqual(
      entry.realisations.map((real) => real.key),
      ["KMB:O:3", "CTB:O:v1"],
    );
    assert.equal(entry.agreement, "same");
    // KMB calls the end "SHEUNG WAN", Citybus calls it "Wing Kut Street, Des Voeux Road
    // Central", and the ledger keeps both names on the row while the axis is named after the
    // longer of the two paths.
    assert.match(entry.realisations[0]!.destination.en, /SHEUNG WAN/i);
    assert.match(entry.realisations[1]!.destination.en, /Wing Kut/i);
    // The axis stays named after the two places the ordinary service runs between; a special
    // that ends a street short of the terminus does not rename the direction.
    const axis = ledger.axes.find((candidate) => entriesOf(ledger, candidate.id).includes(entry))!;
    assert.deepEqual(
      [axis.from.name.en, axis.to.name.en],
      ["Tai Po Centre", "Central Ferry - Bus Terminus"],
    );
  });

  it("S1: two companies' circulars are one axis and one entry", () => {
    const ledger = realLedger("S1");
    assert.equal(ledger.axes.length, 1);
    assert.equal(ledger.axes[0]!.kind, "loop");
    assert.equal(ledger.axes[0]!.servedByLoop, false);
    assert.equal(ledger.entries.length, 1);
    assert.equal(ledger.entries[0]!.agreement, "same");
    assert.deepEqual(companiesOf(ledger.entries[0]!), ["KMB", "CTB"]);
  });

  it("holds its invariants for every number in the fixture", () => {
    for (const code of [...new Set(FIXTURE.journeys.map((row) => row.code))]) {
      const ledger = realLedger(code);
      const placed = new Map<string, number>();
      for (const entry of ledger.entries) {
        assert.ok(
          ledger.axes.some((axis) => axis.id === entry.axis),
          `${code}: ${entry.id}`,
        );
        assert.equal(
          new Set(entry.realisations.map((real) => real.key)).size,
          entry.realisations.length,
          `${code}: ${entry.id} lists a row twice`,
        );
        for (const real of entry.realisations)
          placed.set(real.key, (placed.get(real.key) ?? 0) + 1);
      }
      // Every published row is placed, and only a circular journey may be placed twice.
      for (const row of FIXTURE.journeys.filter((candidate) => candidate.code === code)) {
        const count = placed.get(realisationKey(row)) ?? 0;
        assert.ok(count >= 1, `${code}: ${realisationKey(row)} is in no entry`);
        if (count > 1) {
          const loops = ledger.entries
            .flatMap((entry) => entry.realisations)
            .filter((real) => real.key === realisationKey(row))
            .every((real) => real.loop);
          assert.ok(loops, `${code}: ${realisationKey(row)} is placed twice and is not a loop`);
        }
      }
      assert.deepEqual(realLedger(code), ledger, `${code}: two runs disagree`);
    }
  });

  it("holds the golden shape of every number in the fixture", () => {
    // One line per axis and per entry: what the screens will offer, in the order they offer it.
    const golden: Record<string, string[]> = {
      "101": [
        "bound Kennedy Town → Kwun Tong (Yue Man Square)",
        " ordinary same",
        " special sole",
        "bound Kwun Tong (Yue Man Square) → Kennedy Town",
        " ordinary same",
        " special sole",
        " special sole",
        " special sole",
      ],
      "102": [
        "bound Mei Foo → Shau Kei Wan",
        " ordinary same",
        " special sole",
        " special sole",
        "bound Shau Kei Wan → Mei Foo",
        " ordinary same",
      ],
      "104": [
        "bound Kennedy Town → Pak Tin Estate",
        " ordinary same",
        "bound Pak Tin Estate → Kennedy Town",
        " ordinary same",
      ],
      "110": [
        "bound Kowloon Union Church, Jordan Road → Shau Kei Wan",
        " ordinary same",
        " special same",
        "bound Shau Kei Wan → Tsim Sha Tsui (Mody Road)",
        " ordinary same",
        " special sole",
        " special same",
        " special sole",
      ],
      "171": [
        "bound Lai Chi Kok → South Horizons",
        " ordinary same",
        " special same",
        " special same",
        "bound South Horizons → Lai Chi Kok",
        " ordinary same",
        " special same",
        " special same",
      ],
      "307": [
        "bound Central Ferry - Bus Terminus → Tai Po Centre",
        " ordinary same",
        " special sole",
        "bound Tai Po Centre → Central Ferry - Bus Terminus",
        " ordinary same",
        " special same",
      ],
      S1: ["loop Tung Chung Station → Tung Chung Station", " ordinary same"],
    };

    for (const [code, expected] of Object.entries(golden)) {
      const ledger = realLedger(code);
      const lines: string[] = [];
      for (const axis of ledger.axes) {
        lines.push(
          `${axis.kind} ${axis.from.name.en} → ${axis.to.name.en}`,
          ...entriesOf(ledger, axis.id).map((entry) => ` ${entry.kind} ${entry.agreement}`),
        );
      }
      assert.deepEqual(lines, expected, code);
    }
  });
});
