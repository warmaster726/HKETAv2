import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { expandRouteRow } from "../src/catalogue.js";
import {
  entriesOfBound,
  isSpecialVariant,
  isStandardVariant,
  remarkKind,
  type RawRouteRow,
  type RouteEntry,
} from "../src/index.js";

/*
 * Every published line bound has one standard journey, and a description is not by itself a
 * declaration that a journey differs. The app used to call every named minibus run special:
 * whole bounds of "Overnight service", "Supplementary service" and "Busy Hour" wore violet and
 * had no ordinary row at all. The rule below is measured against the catalogue that ships, not
 * against a hand-made arrival.
 */

const raw = JSON.parse(
  readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
) as { routes: RawRouteRow[] };
const catalogue: RouteEntry[] = raw.routes.map(expandRouteRow);

const boundId = (entry: RouteEntry): string => {
  const operator = entry.operator === "LWB" ? "KMB" : entry.operator;
  return entry.operator === "GMB"
    ? `GMB:${entry.routeId ?? ""}:${entry.routeSeq ?? ""}`
    : `${operator}:${entry.code}:${entry.direction}`;
};

const row = (o: RouteEntry["operator"], code: string, direction: "O" | "I", description?: string) =>
  catalogue.find(
    (entry) =>
      entry.operator === o &&
      entry.code === code &&
      entry.direction === direction &&
      (description === undefined || entry.description?.en === description),
  );

test("a description that says when the route runs is not a special journey", () => {
  for (const words of [
    "Overnight service",
    "Supplementary service",
    "Busy Hour",
    "Night service",
    "Operated on Happy Valley Race Days only",
    "Sundays & public holidays",
    "Circular route",
  ]) {
    assert.notEqual(remarkKind({ en: words, tc: words, sc: null }), "service", words);
  }
  for (const words of ["Short working", "Special departure", "not via Ice House St"]) {
    assert.equal(remarkKind({ en: words, tc: words, sc: null }), "service", words);
  }
});

test("every bound of the shipped catalogue has at least one standard journey", () => {
  const bounds = new Map<string, RouteEntry[]>();
  for (const entry of catalogue) {
    const id = boundId(entry);
    const bound = bounds.get(id) ?? entriesOfBound(catalogue, entry);
    if (!bounds.has(id)) bounds.set(id, bound);
  }
  assert.ok(bounds.size > 3000, `expected the published bounds, found ${bounds.size}`);

  for (const [id, bound] of bounds) {
    const standards = bound.filter((entry) => isStandardVariant(entry, catalogue));
    assert.ok(standards.length > 0, `${id} has no standard journey`);
  }
});

test("a bound published only as specials elects its first published row as the standard", () => {
  const specialOnly = row("NLB", "7S", "O")!;
  assert.ok(specialOnly, "NLB 7S outbound is published");
  assert.equal(isSpecialVariant(specialOnly), true, "the feed does publish it as an exception");
  assert.equal(isStandardVariant(specialOnly, catalogue), true, "its bound still has a standard");

  const twoSpecials = row("CTB", "101X", "I", "Morning peak departure")!;
  assert.ok(twoSpecials, "CTB 101X inbound is published");
  const bound = entriesOfBound(catalogue, twoSpecials);
  assert.equal(bound.length, 2, "101X publishes two named runnings and no plain one");
  assert.equal(
    bound.filter((entry) => isStandardVariant(entry, catalogue)).length,
    1,
    "one of the published rows is the standard, not a fabricated extra row",
  );
});

test("a described Citybus special remains special beside the bound's plain row", () => {
  const plain = row("CTB", "15C", "I")!;
  const described = row(
    "CTB",
    "15C",
    "I",
    "Sundays & public holidays, not via Ice House St",
  )!;
  assert.ok(plain && described);
  assert.equal(isStandardVariant(plain, catalogue), true);
  assert.equal(isSpecialVariant(described), true);
  assert.equal(isStandardVariant(described, catalogue), false);
});
