import assert from "node:assert/strict";
import test from "node:test";
import { queryGmbOdFare, type GmbOdFareBook } from "../src/gmbOdFares.js";

const book: GmbOdFareBook = {
  // Circular route: stop A appears at the beginning and again at the end.
  "42|1": {
    ids: ["A", "B", "C", "A"],
    fares: [
      [1, 2, 8],
      [1, 3, 10],
      [1, 4, 12],
      [2, 3, 6],
      [3, 4, 0],
    ],
  },
};

test("queries an exact custom boarding/alighting stop pair by native stop IDs", () => {
  assert.deepEqual(
    queryGmbOdFare(book, {
      routeId: 42,
      routeSeq: 1,
      boarding: { stopId: "B" },
      alighting: { stopId: "C" },
    }),
    {
      status: "priced",
      fare: 6,
      routeId: 42,
      routeSeq: 1,
      onSeq: 2,
      offSeq: 3,
      boardingStopId: "B",
      alightingStopId: "C",
    },
  );
});

test("supports exact sequence references and preserves a published zero fare", () => {
  const result = queryGmbOdFare(book, {
    routeId: 42,
    routeSeq: 1,
    boarding: { seq: 3 },
    alighting: { seq: 4 },
  });
  assert.equal(result.status, "priced");
  if (result.status === "priced") assert.equal(result.fare, 0);
});

test("requires an occurrence choice when a circular stop ID repeats", () => {
  assert.deepEqual(
    queryGmbOdFare(book, {
      routeId: 42,
      routeSeq: 1,
      boarding: { stopId: "A" },
      alighting: { stopId: "B" },
    }),
    {
      status: "ambiguous-stop",
      endpoint: "boarding",
      stopId: "A",
      candidateSeqs: [1, 4],
    },
  );
  const result = queryGmbOdFare(book, {
    routeId: 42,
    routeSeq: 1,
    boarding: { stopId: "A", occurrence: 1 },
    alighting: { stopId: "B" },
  });
  assert.equal(result.status, "priced");
});

test("reports missing routes, missing OD cells, and invalid sequence order without guessing", () => {
  assert.deepEqual(
    queryGmbOdFare(book, {
      routeId: 42,
      routeSeq: 2,
      boarding: { seq: 1 },
      alighting: { seq: 2 },
    }),
    { status: "unavailable", reason: "journey-not-found" },
  );
  assert.deepEqual(
    queryGmbOdFare(book, {
      routeId: 42,
      routeSeq: 1,
      boarding: { seq: 3 },
      alighting: { seq: 2 },
    }),
    { status: "unavailable", reason: "wrong-sequence-order" },
  );
  assert.deepEqual(
    queryGmbOdFare(book, {
      routeId: 42,
      routeSeq: 1,
      boarding: { stopId: "B" },
      alighting: { stopId: "A", occurrence: 2 },
    }),
    { status: "unavailable", reason: "no-published-cell" },
  );
});
