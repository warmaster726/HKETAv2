import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Section fares.
 *
 * A franchised-bus fare is a table, not a number: 1A is $8.2 at Sau Mau Ping, $7.9 from Kwun
 * Tong and $5.8 two stops before Star Ferry. These pin the lookup both views rely on — the
 * line view asking stop by stop, the stop view asking for the one kerb it is showing.
 */
import {
  boardingFare,
  fareRuns,
  fareTableKey,
  lowestFare,
  serviceBoardingFare,
  type FareBook,
} from "../src/fares.js";

const book: FareBook = {
  [fareTableKey("KMB", "1A", "O")]: {
    full: 8.2,
    cheap: { KWUN_TONG: 7.9, TSIM_SHA_TSUI: 5.8 },
  },
  [fareTableKey("CTB", "1P", "O")]: { full: 3.4 },
};

test("a stop below the full fare pays its own fare", () => {
  assert.equal(boardingFare(book, "KMB", "1A", "O", "TSIM_SHA_TSUI"), 5.8);
});

test("a stop the table does not mention pays the full fare", () => {
  // Only the stops that cost less are written down; the rest are the full fare by default.
  assert.equal(boardingFare(book, "KMB", "1A", "O", "SAU_MAU_PING"), 8.2);
  assert.equal(boardingFare(book, "CTB", "1P", "O", "anywhere"), 3.4);
});

test("a route with no published table has no fare — not a free ride", () => {
  assert.equal(boardingFare(book, "CTB", "20A", "O", "somewhere"), null);
  assert.equal(boardingFare(undefined, "KMB", "1A", "O", "somewhere"), null);
});

test("the direction is part of the table's identity", () => {
  // 112 costs $9.3 boarding at North Point and $5.7 on the other side of the harbour.
  const harbour: FareBook = {
    "CTB:112:O": { full: 9.3, cheap: { "002801": 9.3, "001475": 5.7 } },
    "CTB:112:I": { full: 9.6, cheap: { "001476": 5.9 } },
  };
  assert.equal(boardingFare(harbour, "CTB", "112", "O", "001475"), 5.7);
  assert.equal(boardingFare(harbour, "CTB", "112", "I", "001475"), 9.6);
});

test("a service reference resolves to the same answer, and minibuses opt out", () => {
  assert.equal(
    serviceBoardingFare(book, { kind: "ctb", operator: "CTB", route: "1P", direction: "O" }, "x"),
    3.4,
  );
  assert.equal(
    serviceBoardingFare(book, { kind: "kmb", operator: "KMB", route: "1A", direction: "O", serviceType: 1 }, "KWUN_TONG"),
    7.9,
  );
  // TD prices a whole minibus route with one `fullFare`; there are no sections to look up.
  assert.equal(
    serviceBoardingFare(
      book,
      { kind: "gmb", operator: "GMB", region: "HKI", routeId: 2000410, routeSeq: 1, routeCode: "54" },
      "x",
    ),
    null,
  );
});

test("the header can say where the fares start", () => {
  assert.equal(lowestFare(book["KMB:1A:O"]), 5.8);
  // A flat fare is not a discount — nothing to advertise.
  assert.equal(lowestFare(book["CTB:1P:O"]), null);
  assert.equal(lowestFare(undefined), null);
});

test("a table's runs summarise it without listing every stop", () => {
  assert.deepEqual(fareRuns(book["KMB:1A:O"]), [
    [8.2, 1],
    [7.9, 1],
    [5.8, 1],
  ]);
  assert.deepEqual(fareRuns(undefined), []);
});
