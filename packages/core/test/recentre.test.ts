import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acceptedFix, shouldRecentre, type Fix } from "../src/index.js";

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

describe("acceptedFix", () => {
  /**
   * Which fix becomes the next baseline — the place the board was last moved to.
   *
   * The app got this wrong in a way no single-call test could see: it compared each fix with the
   * one before it and then threw the old one away, so the threshold was measured between two
   * reports a second apart rather than between the board and the rider. A rider walking at
   * 1.5 m/s crosses 12 m every eight seconds and the board followed them exactly once.
   */
  it("returns the fix to remember, not the last one seen", () => {
    assert.deepEqual(acceptedFix(null, at(0)), at(0));
    assert.equal(acceptedFix(at(0), at(3)), null);
  });

  it("keeps a walking rider's baseline until they have really moved", () => {
    // 5 m per report, out to 50 m. Measured against the previous report the board would follow
    // once and never again; measured against the baseline it follows every third step.
    let baseline: Fix | null = null;
    const followed: number[] = [];
    for (let step = 0; step <= 10; step++) {
      const accepted = acceptedFix(baseline, at(step * 5));
      if (accepted) {
        followed.push(step * 5);
        baseline = accepted;
      }
    }
    // The first fix is always taken (there is no baseline yet); after that, every 15 m of walk.
    assert.deepEqual(followed, [0, 15, 30, 45], "the board must keep up with a walking rider");
    assert.ok(followed.length >= 3, `expected three re-centres over 50 m, got ${followed.length}`);
    assert.deepEqual(baseline, at(45));
  });

  it("does not drift: a standing phone never becomes the baseline", () => {
    const start = at(0);
    let baseline: Fix | null = start;
    for (const jitter of [2, -3, 4, -2, 3]) {
      const accepted = acceptedFix(baseline, at(jitter));
      assert.equal(accepted, null);
      if (accepted) baseline = accepted;
    }
    assert.deepEqual(baseline, start, "jitter must not move the reference point");
  });
});
