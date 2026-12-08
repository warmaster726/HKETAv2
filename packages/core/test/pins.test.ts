import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appendPin, movePin, orderPins, type LocalizedNames, type Pin } from "../src/index.js";

/**
 * The saved-lines board's order.
 *
 * The board used to be a list of pins sorted by when they were saved, so its order could not be
 * changed at all: the line checked every morning stayed wherever it happened to be saved first.
 * These tests pin the two things that makes possible — an explicit position, and a move that
 * leaves the stored numbers equal to the visible order — plus the case that matters most for
 * everyone who already has pins: boards saved before positions existed must keep their order.
 */

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });

const pin = (id: string, createdAt: string, order?: number): Pin => ({
  id,
  service: { kind: "kmb", operator: "KMB", route: id, direction: "O", serviceType: 1 },
  stop: { operator: "KMB", stopId: "000001" },
  stopName: names("Some stop"),
  destination: names("Somewhere"),
  createdAt,
  ...(order === undefined ? {} : { order }),
});

const ids = (pins: readonly Pin[]) => pins.map((row) => row.id);
const orders = (pins: readonly Pin[]) => pins.map((row) => row.order);

describe("orderPins", () => {
  it("keeps a board saved before positions existed in the order it was saved", () => {
    const board = [pin("c", "2026-03-01T09:00:00.000Z"), pin("a", "2026-03-01T08:00:00.000Z")];
    assert.deepEqual(ids(orderPins(board)), ["a", "c"]);
  });

  it("follows the rider's positions, not the clock", () => {
    // "later" was saved last and now sits on top, which is the whole point of the feature.
    const board = [
      pin("first", "2026-03-01T08:00:00.000Z", 1),
      pin("later", "2026-03-01T09:00:00.000Z", 0),
    ];
    assert.deepEqual(ids(orderPins(board)), ["later", "first"]);
  });

  it("puts numbered rows above unnumbered ones", () => {
    const board = [
      pin("legacy", "2026-03-01T08:00:00.000Z"),
      pin("numbered", "2026-03-01T09:00:00.000Z", 3),
    ];
    assert.deepEqual(ids(orderPins(board)), ["numbered", "legacy"]);
  });

  it("is stable when two pins share a save time and a position", () => {
    const board = [pin("b", "2026-03-01T08:00:00.000Z"), pin("a", "2026-03-01T08:00:00.000Z")];
    // Nothing to choose between them, so one answer is fixed rather than whichever came first.
    assert.deepEqual(ids(orderPins(board)), ["a", "b"]);
  });
});

describe("movePin", () => {
  const board = [
    pin("a", "2026-03-01T08:00:00.000Z", 0),
    pin("b", "2026-03-01T08:00:01.000Z", 1),
    pin("c", "2026-03-01T08:00:02.000Z", 2),
  ];

  it("moves a row down and renumbers the board from zero", () => {
    const moved = movePin(board, "a", 2);
    assert.deepEqual(ids(moved), ["b", "c", "a"]);
    // The stored numbers are the visible order: no gaps, no fractions to drift.
    assert.deepEqual(orders(moved), [0, 1, 2]);
  });

  it("moves a row up", () => {
    const moved = movePin(board, "c", 0);
    assert.deepEqual(ids(moved), ["c", "a", "b"]);
    assert.deepEqual(orders(moved), [0, 1, 2]);
  });

  it("lands at the end when dragged past it, rather than vanishing", () => {
    assert.deepEqual(ids(movePin(board, "a", 99)), ["b", "c", "a"]);
    assert.deepEqual(ids(movePin(board, "c", -5)), ["c", "a", "b"]);
  });

  it("changes nothing when the row is dropped where it already sits", () => {
    assert.deepEqual(ids(movePin(board, "b", 1)), ["a", "b", "c"]);
  });

  it("changes nothing for a pin that is not on the board", () => {
    // Removed in another tab, or a stale id from a render that is a moment old.
    assert.deepEqual(ids(movePin(board, "gone", 0)), ["a", "b", "c"]);
  });

  it("numbers a legacy board the first time anything is moved", () => {
    const legacy = [pin("a", "2026-03-01T08:00:00.000Z"), pin("b", "2026-03-01T08:00:01.000Z")];
    const moved = movePin(legacy, "b", 0);
    assert.deepEqual(ids(moved), ["b", "a"]);
    assert.deepEqual(orders(moved), [0, 1]);
  });

  it("leaves the board it was given alone", () => {
    const before = ids(board);
    movePin(board, "a", 2);
    assert.deepEqual(ids(board), before);
    assert.deepEqual(orders(board), [0, 1, 2]);
  });
});

describe("appendPin", () => {
  it("puts a newly saved line at the bottom", () => {
    const board = [
      pin("a", "2026-03-01T08:00:00.000Z", 0),
      pin("b", "2026-03-01T08:00:01.000Z", 1),
    ];
    const next = appendPin(board, pin("new", "2026-03-02T08:00:00.000Z"));
    assert.deepEqual(ids(next), ["a", "b", "new"]);
    assert.deepEqual(orders(next), [0, 1, 2]);
  });

  it("still lands at the bottom of a board saved before positions existed", () => {
    // The trap: a new pin numbered 0 sorts above every unnumbered one, so the first save after
    // this ships would jump to the top of an arranged-looking board.
    const legacy = [
      pin("old", "2026-03-01T08:00:00.000Z"),
      pin("older", "2026-02-01T08:00:00.000Z"),
    ];
    const next = appendPin(legacy, pin("new", "2026-03-02T08:00:00.000Z"));
    assert.deepEqual(ids(next), ["older", "old", "new"]);
    assert.deepEqual(orders(next), [0, 1, 2]);
  });
});
