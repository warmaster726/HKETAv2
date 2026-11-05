import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldRecentre, type Fix } from "../src/index.js";

/**
 * When a fix is worth re-centring the board for.
 *
 * The board now follows the device instead of asking it once, which is the behaviour a rider
 * wants — walk to the next stop and the list is already about that stop. The trap is that a
 * watched position never stops reporting: a phone lying on a table sends a fix every second or
 * two, each a metre either side of the last, and re-clustering fourteen thousand stops for that
 * is work nobody asked for. So a fix counts only when it says something new.
 *
 * The numbers here are metres of northward latitude, which is roughly 111,320 m per degree in
 * Hong Kong — close enough that a test can say "12 m north" and mean it.
 */

const METRES_PER_DEGREE = 111_320;
const at = (metresNorth: number, accuracyM = 20): Fix => ({
  lat: 22.2793 + metresNorth / METRES_PER_DEGREE,
  lng: 114.1628,
  accuracyM,
});

describe("shouldRecentre", () => {
  it("always accepts the first fix", () => {
    assert.equal(shouldRecentre(null, at(0)), true);
  });

  it("ignores jitter while the device stands still", () => {
    // 3 m either way is a stationary phone, not a rider.
    assert.equal(shouldRecentre(at(0), at(3)), false);
    assert.equal(shouldRecentre(at(0), at(-4)), false);
  });

  it("accepts a fix once the rider has actually moved", () => {
    // Past the default threshold, and below the gap between two kerbs on one street.
    assert.equal(shouldRecentre(at(0), at(20)), true);
  });

  it("accepts a fix when the accuracy sharpens, even without movement", () => {
    // The card prints "± 40 m"; a fix that can say "± 8 m" is worth redrawing for.
    assert.equal(shouldRecentre(at(0, 40), at(1, 8)), true);
  });

  it("ignores a fix that is no sharper", () => {
    assert.equal(shouldRecentre(at(0, 12), at(2, 11)), false);
  });

  it("takes the threshold as an argument", () => {
    // A caller that wants a coarser board — a metro trip, say — can say so.
    assert.equal(shouldRecentre(at(0), at(20), 100), false);
    assert.equal(shouldRecentre(at(0), at(150), 100), true);
  });
});
