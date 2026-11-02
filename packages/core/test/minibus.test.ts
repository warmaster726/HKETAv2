import { test } from "node:test";
import assert from "node:assert/strict";

import { directionChoices, oppositeDirection, routeVariants } from "../src/variants.js";
import type { RouteEntry } from "../src/types.js";

/**
 * Minibus directions and numbers.
 *
 * Two things about green minibus data that the other operators do not have:
 *
 *  1. A minibus route's two directions are two `routeSeq` values of one `routeId` — 1 runs
 *     one way, 2 runs back — and both carry the *same* termini. Until the build started
 *     reading the stop sequence to tell them apart, every minibus row was labelled "O" and
 *     the return trip was folded away, so half of every two-way minibus route could not be
 *     opened at all. `scripts/audit-minibus.mts` is the data-side check; these are the
 *     UI-side ones.
 *  2. A number is not unique across routes. `69` is a Cyberport–Quarry Bay route and also a
 *     Laguna City–Kowloon City one, owned by different operators. They must not be offered
 *     as "variants" of each other, and switching direction must not jump between them.
 */

const gmb = (
  routeId: number,
  routeSeq: number,
  direction: "O" | "I",
  code: string,
  origin: string,
  destination: string,
): RouteEntry => ({
  operator: "GMB",
  code,
  direction,
  routeId,
  routeSeq,
  origin: { en: origin, tc: "", sc: null },
  destination: { en: destination, tc: "", sc: null },
});

const catalogue: RouteEntry[] = [
  // 69X: one route, two directions, identical termini on both rows (that is how TD names it).
  gmb(2000511, 1, "O", "69X", "Cyberport", "Causeway Bay (Lockhart Road)"),
  gmb(2000511, 2, "I", "69X", "Causeway Bay (Lockhart Road)", "Cyberport"),
  // A different physical route that happens to be called 69X, run by another operator.
  gmb(2000961, 1, "O", "69X", "Cyberport", "Causeway Bay (Lockhart Road) via Wah Fu Estate"),
  // 69: two unrelated routes sharing a number, one direction each.
  gmb(2000410, 1, "O", "69", "Cyberport", "Quarry Bay (Shipyard Lane) (Circular)"),
  gmb(2006936, 1, "O", "69", "Laguna City", "Kowloon City (Lion Rock Road)"),
  gmb(2006936, 2, "I", "69", "Kowloon City (Lion Rock Road)", "Laguna City"),
];

test("a minibus route pairs its directions by routeId, not by sequence number", () => {
  const outbound = catalogue[0]!;
  const inbound = catalogue[1]!;
  assert.equal(oppositeDirection(catalogue, outbound)?.routeSeq, 2);
  assert.equal(oppositeDirection(catalogue, inbound)?.routeSeq, 1);

  const both = directionChoices(catalogue, outbound);
  assert.equal(both.O?.routeSeq, 1);
  assert.equal(both.I?.routeSeq, 2, "the return direction is offered");
});

test("switching direction never jumps to another route that shares the number", () => {
  const outbound = catalogue[0]!;
  const other = catalogue[2]!;
  assert.equal(oppositeDirection(catalogue, other), null, "not a direction of anything we ship");
  assert.equal(oppositeDirection(catalogue, other)?.routeId, undefined);

  // The 69 pair: Cyberport–Quarry Bay is one-way, so it has no opposite at all.
  const oneWay = catalogue[3]!;
  assert.equal(oppositeDirection(catalogue, oneWay), null);
  assert.equal(directionChoices(catalogue, oneWay).I, null);
});

test("numbers shared by different routes are not offered as service variants", () => {
  const variants = routeVariants(catalogue, catalogue[3]!);
  assert.deepEqual(
    variants.map((v) => v.routeId),
    [2000410],
    "only this route's own rows — the Laguna City 69 is a different route",
  );

  const twoWay = routeVariants(catalogue, catalogue[4]!);
  assert.deepEqual(
    twoWay.map((v) => v.routeId),
    [2006936],
    "counting the direction's own rows, not the number's",
  );
});

test("a KMB route still pairs its service variants and its opposite direction", () => {
  const kmb = (st: number, direction: "O" | "I", dest: string): RouteEntry => ({
    operator: "KMB",
    code: "5C",
    direction,
    serviceType: st,
    origin: { en: "Star Ferry", tc: "", sc: null },
    destination: { en: dest, tc: "", sc: null },
  });
  const routes = [kmb(1, "O", "Kwun Tong"), kmb(2, "O", "Kwun Tong (Short Working)"), kmb(1, "I", "Star Ferry")];

  const variants = routeVariants(routes, routes[1]!);
  assert.deepEqual(
    variants.map((v) => v.serviceType),
    [1, 2],
    "the ordinary service is listed before the special one",
  );

  const opposite = oppositeDirection(routes, routes[1]!);
  assert.equal(opposite?.direction, "I");
  assert.equal(opposite?.serviceType, 1, "falls back to the ordinary service of the other direction");
});
