import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collectGmbRoutes, isGmbVariant, validatedGmbRoutes } from "../lib/gmb-catalogue.mts";
import type { RouteRow } from "../lib/data-types.mts";

const variant = {
  routeId: 123,
  routeSeq: 1,
  region: "HKI",
  code: "1",
  orig: ["Origin", "", ""],
  dest: ["Destination", "", ""],
  dir: "O",
};
const citybus = {
  code: "1",
  orig: ["Central (Macao Ferry)", "", ""],
  dest: ["Happy Valley (Upper)", "", ""],
};

test("a mixed build collects only explicitly GMB-owned routes, never Citybus routes", () => {
  const gmb = { stops: [], gmbRoutes: [variant] };
  const ctb = { stops: [], routes: [citybus], ctbRoutes: [citybus] };
  const result = collectGmbRoutes([
    gmb,
    ctb,
    { stops: [], routes: [] },
    { stops: [], journeys: [] },
  ]);
  assert.deepEqual(result, [variant]);
  assert.deepEqual(ctb.routes, [citybus], "the real Citybus route is preserved");
  assert.deepEqual(collectGmbRoutes([ctb]), []);
});

test("matching route numbers do not remove another region, the return direction or a special", () => {
  const rows = [
    variant,
    { ...variant, routeSeq: 2, dir: "I" },
    { ...variant, routeId: 124, region: "KLN" },
    { ...variant, routeId: 125, desc: ["Special departure", "", ""] },
  ];
  assert.deepEqual(collectGmbRoutes([{ gmbRoutes: rows }, { routes: [citybus] }]), rows);
});

test("native journey identity, not a plausible route number, is required", () => {
  for (const row of [
    citybus,
    null,
    {},
    { ...variant, routeId: undefined },
    { ...variant, routeId: "123" },
    { ...variant, routeId: 0 },
    { ...variant, routeId: NaN },
    { ...variant, routeId: 1.5 },
    { ...variant, routeSeq: undefined },
    { ...variant, routeSeq: 0 },
    { ...variant, routeSeq: -1 },
    { ...variant, region: undefined },
    { ...variant, region: "CTB" },
    { ...variant, code: "" },
    { ...variant, code: "   " },
  ]) {
    assert.equal(isGmbVariant(row), false);
    assert.throws(() => validatedGmbRoutes([row]), /Invalid GMB variant/);
  }
});

test("explicitly mistagged Citybus records fail instead of becoming minibus rows", () => {
  assert.throws(() => collectGmbRoutes([{ gmbRoutes: [citybus] }]), /Invalid GMB variant/);
  assert.throws(() => collectGmbRoutes([{ gmbRoutes: {} }]), /must be an array/);
  assert.throws(() => validatedGmbRoutes(null), /must be an array/);
});

test("duplicate native journeys fail without silently merging directions", () => {
  assert.throws(
    () => collectGmbRoutes([{ gmbRoutes: [variant] }, { gmbRoutes: [{ ...variant }] }]),
    /Duplicate GMB journey: 123:1/,
  );
  assert.equal(validatedGmbRoutes([variant, { ...variant, routeSeq: 2 }]).length, 2);
});

test("validation preserves valid records without mutation or requiring live ETA or a fare", () => {
  const rows = [Object.freeze({ ...variant })];
  Object.freeze(rows);
  assert.equal(validatedGmbRoutes(rows), rows);
  assert.deepEqual(collectGmbRoutes([{ gmbRoutes: rows }]), rows);
});

test("shipped minibus catalogues contain exactly the same valid native journeys", () => {
  const stops = JSON.parse(
    readFileSync(new URL("../../data/stops.index.json", import.meta.url), "utf8"),
  ) as {
    gmbRoutes: Array<{ routeId: number; routeSeq: number; code: string }>;
    ctbRoutes: Array<{ code: string }>;
  };
  const routes = JSON.parse(
    readFileSync(new URL("../../data/routes.index.json", import.meta.url), "utf8"),
  ) as {
    routes: RouteRow[];
  };
  const native = validatedGmbRoutes(stops.gmbRoutes) as Array<{
    routeId: number;
    routeSeq: number;
    code: string;
  }>;
  const catalogue = routes.routes.filter((row) => row.o === "GMB");
  const keys = new Set(native.map((row) => `${row.routeId}:${row.routeSeq}`));
  assert.equal(catalogue.length, keys.size);
  assert.deepEqual(new Set(catalogue.map((row) => `${row.rid}:${row.rseq}`)), keys);
  const byKey = new Map(native.map((row) => [`${row.routeId}:${row.routeSeq}`, row] as const));
  for (const row of catalogue) {
    assert.ok(Number.isSafeInteger(row.rid) && (row.rid ?? 0) > 0);
    assert.ok(Number.isSafeInteger(row.rseq) && (row.rseq ?? 0) > 0);
    assert.equal(row.code, byKey.get(`${row.rid}:${row.rseq}`)?.code);
  }
  // The original contamination copied the entire Citybus catalogue into gmbRoutes.
  for (const ctb of stops.ctbRoutes) assert.equal(isGmbVariant(ctb), false);
  assert.ok(stops.ctbRoutes.some((row) => row.code === citybus.code));
  assert.ok(
    routes.routes.some((row) => row.o === "CTB" && row.code === citybus.code),
    "the real Citybus service remains separate from same-number minibuses",
  );
});
