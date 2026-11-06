import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  classifyGmbFares,
  gmbFlatFare,
  parseGmbFareTable,
  type GmbFareTable,
} from "../src/gmbFares.js";

/**
 * Both fixtures are real TD route pages, captured 2026-11-06:
 *   69   Hong Kong Island, circular, a genuinely sectional fare table.
 *   28MS Kowloon, flat: every cell holds the same number.
 */
const page = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const route69 = page("gmb-route-69-2000410.html");
const route28MS = page("gmb-route-28ms-2001005.html");

test("the fare table is read as the operator prints it", () => {
  const table = parseGmbFareTable(route69);
  assert.ok(table);
  // Nine sections: the header names the first, and each row names the next.
  assert.deepEqual(
    table.sections.map((s) => s.name),
    [
      "Cyberport",
      "Victoria Road (Wah Chui Street)",
      "Wong Chuk Hang Road",
      "Java Road",
      "Quarry Bay (Shipyard Lane)",
      "Gloucester Road",
      "After Aberdeen Tunnel",
      "Victoria Road (Wah Chui Street)",
      "Cyberport",
    ],
  );
  assert.deepEqual(
    table.sections.map((s) => s.index),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  // Each row is the fares *from* the earlier sections *to* one section. Reaching Quarry Bay
  // (section 5) costs $7.0 boarding at Java Road, $10.5 from Wong Chuk Hang Road and $14.5
  // from the start.
  assert.deepEqual(table.rows[3], { to: 5, fares: [14.5, 14.5, 10.5, 7.0] });
  // "-" is a journey the operator does not sell, and must not become 0.
  assert.deepEqual(table.rows[4], { to: 6, fares: [null, null, null, null, 14.5] });
});

test("a page with no fare table is null, not an empty table", () => {
  assert.equal(parseGmbFareTable("<html><body><p>nothing here</p></body></html>"), null);
});

test("a flat table certifies the fare for every stop of the route", () => {
  const table = parseGmbFareTable(route28MS);
  assert.ok(table);
  // 28MS is one row: Kowloon City (Wyler Gardens) to Ho Man Tin Station, $6.2 — and TD's
  // `fullFare` for the route says $6.2 as well.
  assert.deepEqual(table.sections.map((s) => s.name), [
    "Kowloon City (Wyler Gardens)",
    "Ho Man Tin Station",
  ]);
  assert.deepEqual(classifyGmbFares(table, 6.2), {
    kind: "flat",
    fare: 6.2,
    basis: "agrees",
    table: 6.2,
    published: 6.2,
  });
});

test("a sectional table certifies nothing per stop", () => {
  const kind = classifyGmbFares(parseGmbFareTable(route69), 14.5);
  assert.equal(kind.kind, "sectioned");
  if (kind.kind !== "sectioned") return;
  assert.equal(kind.low, 3.5);
  assert.equal(kind.high, 14.5);
  assert.equal(kind.sections, 9);
  assert.equal(kind.published, 14.5);
});

test("where the two TD publications disagree, the dearer number is the fare", () => {
  const table = parseGmbFareTable(route28MS);
  // The published `fullFare` is not the table's number: one of them is out of date, and a
  // rider quoted the cheaper of two official prices can be charged more at the kerb.
  assert.deepEqual(classifyGmbFares(table, 5.2), {
    kind: "flat",
    fare: 6.2,
    basis: "higher",
    table: 6.2,
    published: 5.2,
  });
  // The same rule the other way round: the route record is the dearer one.
  assert.deepEqual(classifyGmbFares(table, 6.8), {
    kind: "flat",
    fare: 6.8,
    basis: "higher",
    table: 6.2,
    published: 6.8,
  });
});

test("a special departure the route record leaves unpriced is priced from the page alone", () => {
  const table = parseGmbFareTable(route28MS);
  assert.deepEqual(classifyGmbFares(table, null), {
    kind: "flat",
    fare: 6.2,
    basis: "table-only",
    table: 6.2,
    published: null,
  });
  // A route record with no fare is not a disagreement, and "unpriced" would leave a minibus
  // line with nothing to print.
  assert.equal(classifyGmbFares(table, undefined).kind, "flat");
});

test("the whole-route fare is the dearest publication, and the table's top cell", async () => {
  const { gmbFullFareOf } = await import("../src/gmbFares.js");
  const sectional = classifyGmbFares(parseGmbFareTable(route69), 14.5);
  // A sectional route costs its dearest cell end to end.
  assert.equal(gmbFullFareOf(sectional, 14.5), 14.5);
  // Where the route record is the dearer of the two, it wins — the header and the fare column
  // must never quote two different numbers for the same route.
  assert.equal(gmbFullFareOf(sectional, 16), 16);
  // A special departure with no route record: the page's top cell is the whole-route fare.
  assert.equal(gmbFullFareOf(sectional, null), 14.5);
  // No table at all: only the route record can speak.
  assert.equal(gmbFullFareOf({ kind: "none" }, 7.2), 7.2);
  assert.equal(gmbFullFareOf({ kind: "none" }, null), null);
});

test("the flat fares are keyed by the operator's route identity", () => {
  const fares = { "2001005|1": 6.2 };
  assert.equal(gmbFlatFare(fares, 2001005, 1), 6.2);
  // A different variant of the same number is a different route.
  assert.equal(gmbFlatFare(fares, 2001005, 2), null);
  assert.equal(gmbFlatFare(fares, 2000410, 1), null);
  assert.equal(gmbFlatFare(undefined, 2001005, 1), null);
  assert.equal(gmbFlatFare(fares, undefined, 1), null);
});

test("an empty table is none, not flat at zero", () => {
  const empty: GmbFareTable = {
    sections: [
      { index: 1, name: null },
      { index: 2, name: null },
    ],
    rows: [{ to: 2, fares: [null] }],
  };
  assert.deepEqual(classifyGmbFares(empty, 5), { kind: "none" });
  assert.deepEqual(classifyGmbFares(null, 5), { kind: "none" });
});

/**
 * The fare plumbing: a flat minibus route prices every stop, a sectional one prices none, and
 * a franchised bus is untouched by any of it.
 */
test("a flat minibus fare is the fare at every stop, and a sectional one is not stated", async () => {
  const { serviceBoardingFare, serviceFareAtStop } = await import("../src/fares.js");
  const flat = { "2001005|1": 6.2 };

  const minibus = {
    kind: "gmb" as const,
    operator: "GMB" as const,
    region: "KLN" as const,
    routeId: 2001005,
    routeSeq: 1,
    routeCode: "28MS",
  };
  // Any kerb on the route costs the same, because the operator's table says so.
  for (const stopId of ["20003337", "20008888", "20009999"]) {
    assert.equal(serviceBoardingFare({}, minibus, stopId, flat), 6.2);
  }
  // ...and only kerbs of *that* route.
  assert.equal(serviceBoardingFare({}, { ...minibus, routeSeq: 2 }, "20003337", flat), null);
  // Without the map — an older device copy — nothing is claimed.
  assert.equal(serviceBoardingFare({}, minibus, "20003337", undefined), null);

  // The sectioned route has no per-stop fare, so the caller falls back to the route price it
  // already shows: basis "route", not "boarding".
  const sectional = { ...minibus, routeId: 2000410, routeCode: "69" };
  const entry = {
    operator: "GMB" as const,
    code: "69",
    direction: "O" as const,
    routeId: 2000410,
    routeSeq: 1,
    origin: { en: "Cyberport", tc: "數碼港", sc: null },
    destination: { en: "Quarry Bay", tc: "鰂魚涌", sc: null },
    fare: 14.5,
  };
  assert.deepEqual(serviceFareAtStop({}, [entry], sectional, "20003337", {}), {
    amount: 14.5,
    basis: "route",
  });
  // The flat route answers "boarding" at the kerb instead, because there the number *is* what
  // boarding costs.
  const flatEntry = { ...entry, code: "28MS", routeId: 2001005, fare: 6.2 };
  assert.deepEqual(serviceFareAtStop({}, [flatEntry], minibus, "20003337", flat), {
    amount: 6.2,
    basis: "boarding",
  });

  // A special departure TD's route file leaves unpriced still shows a price: the operator's
  // page carries one, so the row reads "$5.2 full fare" rather than nothing at all.
  const unpriced = { ...entry, routeId: 2006612, routeSeq: 1, code: "15A", fare: undefined };
  const special = { ...minibus, routeId: 2006612, routeSeq: 1, routeCode: "15A" };
  assert.deepEqual(serviceFareAtStop({}, [unpriced], special, "20003337", {}, { "2006612|1": 5.2 }), {
    amount: 5.2,
    basis: "route",
  });
  // Without the page's figure there is still nothing to say.
  assert.equal(serviceFareAtStop({}, [unpriced], special, "20003337", {}), null);
});
