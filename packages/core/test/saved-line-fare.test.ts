import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fareTableKey, serviceFareAtStop, type FareBook, type RouteEntry } from "../src/index.js";

/**
 * What a saved line costs.
 *
 * The board knows a service and a kerb and nothing else, so it asks one question of two
 * operators that answer it differently. A franchised bus is priced by section: the number has
 * to come from the table for that stop, and if the table does not mention the stop there is no
 * answer — quoting the end-to-end fare at a mid-route pole would overcharge on paper. A green
 * minibus publishes one price for the whole route, and that is what the rider pays — unless its
 * fare table is flat, in which case the same number is the fare at every stop and the row can
 * say so (`gmb-fares.test.ts` covers that half).
 *
 * These pin the three cases that matter: the section fare wins, the minibus price is used when
 * there is no table, and a bus with no table says nothing at all.
 */

const book: FareBook = {
  [fareTableKey("KMB", "1A", "O")]: {
    full: 8.2,
    cheap: { SAU_MAU_PING: 5.8 },
    noboard: ["DROP_OFF_ONLY"],
  },
  [fareTableKey("CTB", "788", "I")]: { full: 7.7 },
};

const kmbRoute: RouteEntry = {
  operator: "KMB",
  code: "1A",
  direction: "O",
  origin: { en: "Sau Mau Ping", tc: "秀茂坪", sc: null },
  destination: { en: "Star Ferry", tc: "尖沙咀碼頭", sc: null },
  serviceType: 1,
  fare: 8.2,
};

const gmbRoutes: RouteEntry[] = [
  {
    operator: "GMB",
    code: "69",
    direction: "O",
    origin: { en: "Somewhere", tc: "某處", sc: null },
    destination: { en: "Elsewhere", tc: "別處", sc: null },
    routeId: 2000410,
    routeSeq: 1,
    fare: 14.5,
  },
  {
    operator: "GMB",
    code: "69",
    direction: "O",
    origin: { en: "Somewhere", tc: "某處", sc: null },
    destination: { en: "Elsewhere", tc: "別處", sc: null },
    routeId: 2000999,
    routeSeq: 1,
    fare: 9.9,
  },
];

describe("serviceFareAtStop", () => {
  it("gives the section fare at the kerb, not the end-to-end fare", () => {
    const fare = serviceFareAtStop(
      book,
      [kmbRoute],
      { kind: "kmb", operator: "KMB", route: "1A", direction: "O", serviceType: 1 },
      "SAU_MAU_PING",
    );
    assert.deepEqual(fare, { amount: 5.8, basis: "boarding" });
  });

  it("gives the full fare when the stop is not a section", () => {
    const fare = serviceFareAtStop(
      book,
      [kmbRoute],
      { kind: "ctb", operator: "CTB", route: "788", direction: "I" },
      "CENTRAL_1",
    );
    assert.deepEqual(fare, { amount: 7.7, basis: "boarding" });
  });

  it("says nothing where the operator sells no ticket, rather than quoting the full fare", () => {
    // The stop exists on the run and is drop-off only — the row must not invent $8.2 there.
    const fare = serviceFareAtStop(
      book,
      [kmbRoute],
      { kind: "kmb", operator: "KMB", route: "1A", direction: "O", serviceType: 1 },
      "DROP_OFF_ONLY",
    );
    assert.equal(fare, null);
  });

  it("gives the full fare at a kerb the table leaves unlisted", () => {
    // Only the *cheaper* stops are written down; everything else costs the end-to-end price,
    // which is the table saying so rather than a guess about it.
    const fare = serviceFareAtStop(
      book,
      [kmbRoute],
      { kind: "kmb", operator: "KMB", route: "1A", direction: "O", serviceType: 1 },
      "SOME_OTHER_KERB",
    );
    assert.deepEqual(fare, { amount: 8.2, basis: "boarding" });
  });

  it("says nothing for a bus whose fare table we do not have", () => {
    // The catalogue still knows this number's full fare ($8.2 on the row above), and showing it
    // at a mid-route pole is exactly the overcharge this rule exists to avoid.
    const fare = serviceFareAtStop(
      book,
      [kmbRoute],
      { kind: "kmb", operator: "KMB", route: "5C", direction: "O", serviceType: 1 },
      "SAU_MAU_PING",
    );
    assert.equal(fare, null);
  });

  it("uses the route's own price for a green minibus, and says so", () => {
    const fare = serviceFareAtStop(
      book,
      gmbRoutes,
      {
        kind: "gmb",
        operator: "GMB",
        region: "HKI",
        routeId: 2000410,
        routeSeq: 1,
        routeCode: "69",
      },
      "20004100",
    );
    assert.deepEqual(fare, { amount: 14.5, basis: "route" });
  });

  it("matches a minibus by its numeric ids, not by the number it prints", () => {
    // Two operators run a "69"; only the route id says which row this bus belongs to.
    const fare = serviceFareAtStop(
      book,
      gmbRoutes,
      {
        kind: "gmb",
        operator: "GMB",
        region: "HKI",
        routeId: 2000999,
        routeSeq: 1,
        routeCode: "69",
      },
      "20004100",
    );
    assert.deepEqual(fare, { amount: 9.9, basis: "route" });
  });

  it("says nothing for a minibus the catalogue does not price", () => {
    const fare = serviceFareAtStop(
      book,
      gmbRoutes,
      {
        kind: "gmb",
        operator: "GMB",
        region: "HKI",
        routeId: 2001234,
        routeSeq: 1,
        routeCode: "69",
      },
      "20004100",
    );
    assert.equal(fare, null);
  });
});
