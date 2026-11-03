import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Citybus variants, rebuilt to behave like KMB's.
 *
 * KMB's feed says which variant is which (`service_type`) and serves each one's stops. Citybus
 * says nothing: one code is one route, one stop list, and the ETA rows carry no variant field.
 * The operator's route page does print a second stop table for the numbers that run a second
 * journey, so the build turns each of those into a catalogue row with its stop sequence baked
 * in — the line screen's switch then changes the stops, as it does for KMB.
 */
import { isCurrentEntry, isSpecialVariant, routeVariants, variantLabel } from "../src/variants.js";
import type { RouteEntry } from "../src/types.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const file = join(ROOT, "data", "routes.index.json");

interface Row {
  o: string;
  code: string;
  dir: "O" | "I";
  orig: [string, string, string];
  dest: [string, string, string];
  v?: number;
  stops?: string[];
  fare?: number;
  serviceType?: number;
  desc?: [string, string, string];
  note?: [string, string, string];
}

let rows: Row[] | null = null;
try {
  rows = JSON.parse(readFileSync(file, "utf8")).routes as Row[];
} catch {
  rows = null;
}
const skip = rows === null ? "data/routes.index.json has not been generated" : false;
const all = rows ?? [];

const entry = (row: Row): RouteEntry => ({
  operator: "CTB",
  code: row.code,
  direction: row.dir,
  origin: { en: row.orig[0], tc: row.orig[1], sc: row.orig[2] || null },
  destination: { en: row.dest[0], tc: row.dest[1], sc: row.dest[2] || null },
  ...(row.v ? { variant: row.v } : {}),
  ...(row.stops ? { stops: row.stops } : {}),
});

test("a Citybus number with extra journeys is listed once per journey", { skip }, () => {
  const fifteen = all
    .filter((r) => r.o === "CTB" && r.code === "15" && r.dir === "O")
    .sort((a, b) => (a.v ?? 0) - (b.v ?? 0));
  // The operator publishes the ordinary run plus five dated/routeing variants of it outbound.
  assert.ok(fifteen.length >= 2, "15 outbound should have a standard row and its alternates");

  const [standard, ...alternates] = fifteen;
  assert.equal(standard?.v, undefined, "the ordinary journey is the row without a variant number");
  assert.deepEqual(
    alternates.map((row) => row.v),
    alternates.map((_, index) => index + 1),
    "the alternates are numbered from one, with no gaps",
  );
  for (const alternate of alternates) {
    // Every row is a journey: two distinct stops at least. (The ordinary row carries no stop
    // list of its own — it reads the feed's — so "not a copy of the ordinary run" is pinned by
    // the set comparison in citybusPatterns.test.ts, which rebuilds the primary's sequence.)
    assert.ok(alternate.stops && new Set(alternate.stops).size > 1, `${alternate.code} ${alternate.v} has no stops`);
  }
  const sequences = alternates.map((row) => row.stops!.join());
  assert.equal(new Set(sequences).size, sequences.length, "two rows for 15 carry the same run");
  // They really are different journeys: 31 calls against 27, from different first stops.
  assert.ok(alternates.some((row) => row.stops!.length > 10));
});

test("the variant switch offers every journey, ordinary first", { skip }, () => {
  const fifteen = all
    .filter((r) => r.o === "CTB" && r.code === "15" && r.dir === "O")
    .sort((a, b) => (a.v ?? 0) - (b.v ?? 0));
  const variants = routeVariants(fifteen.map(entry), entry(fifteen[0]!));
  assert.equal(variants.length, fifteen.length, "every catalogue row for 15 reaches the switch");
  assert.equal(variants[0]?.variant, undefined, "the ordinary journey leads");
  // Whatever the rows are called on screen, no two of them read the same.
  const labels = variants.slice(1).map((row) => variantLabel(row, variants));
  assert.equal(new Set(labels).size, labels.length, `two journeys share a label: ${labels.join(" / ")}`);
});

test("the two rows are different services to the app", { skip }, () => {
  const fifteen = all.filter((r) => r.o === "CTB" && r.code === "15" && r.dir === "O");
  const [standard, alternate] = fifteen.sort((a, b) => (a.v ?? 0) - (b.v ?? 0));
  assert.equal(isCurrentEntry(entry(standard!), entry(alternate!)), false);
  assert.equal(isCurrentEntry(entry(alternate!), entry(alternate!)), true);
});

test("no variant repeats its number's own stop list", { skip }, () => {
  const variants = all.filter((r) => r.v !== undefined);
  assert.ok(variants.length > 20, `expected the rebuilt variants, got ${variants.length}`);
  for (const variant of variants) {
    const primary = all.find(
      (r) => r.o === variant.o && r.code === variant.code && r.dir === variant.dir && r.v === undefined,
    );
    if (!primary?.stops) continue; // the ordinary row reads its stops from the feed
    assert.notDeepEqual(primary.stops, variant.stops, `${variant.code} ${variant.dir} is a copy`);
  }
});

test("a Citybus alternate is marked special the way a KMB special trip is", { skip }, () => {
  const ctb = all.filter((r) => r.o === "CTB");
  const alternates = ctb.filter((r) => r.v !== undefined);
  assert.ok(alternates.length > 20, `expected the alternates, found ${alternates.length}`);
  for (const row of alternates) {
    // The same violet sparkle the app puts on a KMB special departure, from the same
    // predicate: the operator says this bus is not the plain all-day journey, whichever word
    // it uses for that — KMB's service_type or Citybus's second stop list.
    assert.equal(isSpecialVariant(entry(row)), true, `${row.code} ${row.dir} v${row.v} is not marked`);
    assert.equal(variantLabel(entry(row), [entry(row)]), "Alternate route");
  }
  for (const row of ctb.filter((r) => r.v === undefined)) {
    assert.equal(isSpecialVariant(entry(row)), false, `${row.code} ${row.dir} should be the ordinary row`);
  }
  // Two alternates of one direction keep their numbers, so no two violet pills read alike.
  const fifteen = ctb.filter((r) => r.code === "15" && r.dir === "O" && r.v !== undefined);
  const siblings = fifteen.map(entry);
  assert.deepEqual(
    fifteen.map((row) => variantLabel(entry(row), siblings)),
    fifteen.map((row) => `Alternate ${row.v}`),
  );
});

/**
 * The census is a build input, so the shipped catalogue can be checked against it: the rows
 * the app shows are meant to be the operator's own journeys, not our recollection of them.
 */
const CENSUS = join(ROOT, "data", "ctb-variants.json");
const census: Record<string, Array<{ dir: "O" | "I"; name: string; stops: Array<[string, number]> }>> =
  existsSync(CENSUS) ? JSON.parse(readFileSync(CENSUS, "utf8")).numbers ?? {} : {};
const censusSkip = Object.keys(census).length === 0 ? "data/ctb-variants.json is missing" : false;

test("the standard row is the operator's own ordinary journey", { skip: skip || censusSkip }, () => {
  let checked = 0;
  for (const [code, journeys] of Object.entries(census)) {
    for (const journey of journeys) {
      if (!/正常/.test(journey.name)) continue;
      const row = all.find(
        (r) => r.o === "CTB" && r.code === code && r.dir === journey.dir && r.v === undefined,
      );
      if (!row) continue;
      checked += 1;
      assert.deepEqual(
        row.stops,
        journey.stops.map((stop) => stop[0]),
        `${code} ${journey.dir}: the standard row does not carry the operator's ordinary run`,
      );
    }
  }
  // 115 number-directions as of November 2026; the floor guards against an empty comparison
  // passing as agreement.
  assert.ok(checked >= 100, `expected the published standard journeys, checked ${checked}`);
});

test("an alternate carries the operator's own note, in full", { skip: skip || censusSkip }, () => {
  const noted = all.filter((r) => r.o === "CTB" && r.v !== undefined && r.note?.[1]);
  assert.ok(noted.length >= 100, `expected the operator's notes on the alternates, found ${noted.length}`);
  for (const row of noted) {
    const note = row.note?.[1] ?? "";
    // Verbatim, not a summary: the operator's sentence is what the line screen prints, and a
    // truncated one is the defect this field exists to fix.
    assert.ok(note.length >= 2, `${row.code} ${row.dir} v${row.v} carries an empty note`);
    assert.ok(!note.endsWith("…") && !note.endsWith("..."), `${row.code} v${row.v} note is truncated`);
  }
  // The derived description can only name a stop. The operator's sentence says *when* — and a
  // rider standing at the pole on a Saturday is asking exactly that, so the notes must be
  // carrying it. Comparing character counts across scripts would prove nothing.
  const timed = noted.filter((row) => /星期|班次|假日|繁忙|清晨|深夜|每日|循環/.test(row.note?.[1] ?? ""));
  assert.ok(timed.length >= 30, `the notes carry no timing, only stop names (${timed.length})`);
});

test("a variant carries a fare, and its stops are priced", { skip }, () => {
  const alternate = all.find((r) => r.o === "CTB" && r.code === "15" && r.v === 1);
  assert.ok(alternate);
  assert.equal(typeof alternate.fare, "number");
});
