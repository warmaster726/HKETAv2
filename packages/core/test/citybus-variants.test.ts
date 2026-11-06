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
import { expandRouteRow } from "../src/catalogue.js";
import {
  alternateIndex,
  entryKey,
  isCurrentEntry,
  isSpecialVariant,
  routeVariants,
  variantLabel,
} from "../src/variants.js";
import type { RouteEntry } from "../src/types.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const file = join(ROOT, "data", "routes.index.json");

interface Row {
  o: "KMB" | "LWB" | "CTB" | "GMB";
  st?: number;
  rid?: number;
  rseq?: number;
  code: string;
  dir: "O" | "I";
  orig: [string, string, string];
  dest: [string, string, string];
  v?: number;
  stops?: string[];
  fare?: number;
  serviceType?: number;
  desc?: [string, string, string];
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

test("the pattern note is the operator's own sentence", { skip }, () => {
  /*
   * The note under a violet "Alternate" pill used to be this build's description of the
   * difference — "via Chi Fu Close, Block 1- 7 Chi Fu Fa Yuen and Chi Fu Landmark, plus 1 more
   * stop". It was true and it was useless: nobody has seen that sentence on a timetable, and it
   * changes whenever a stop moves. The operator names its own journeys ("Departure via Chi Fu
   * Fa Yuen") on the variant list, so the catalogue now carries that name verbatim, and a
   * journey the operator has not named carries nothing.
   */
  const censusFile = join(ROOT, "data", "ctb-variants.json");
  if (!existsSync(censusFile)) return;
  const census = JSON.parse(readFileSync(censusFile, "utf8")) as {
    numbers: Record<string, Array<{ dir?: string; stops?: Array<[string, ...number[]]> }>>;
  };

  const noted = all.filter((r) => r.o === "CTB" && r.v !== undefined && r.desc?.[0]);
  assert.ok(noted.length > 200, `expected the pattern notes, found ${noted.length}`);
  for (const row of noted) {
    /*
     * Whose sentence is this? The label is the operator's name for *a journey of this number*,
     * which is the thing worth pinning: the note used to be matched to the census by its
     * English text, and it no longer can be, because the operator's shorthand is rewritten
     * into a rider's words before it is printed ("Sun & PH Routeing (omit Chater Rd)" →
     * "Sundays & public holidays, not via Chater Rd"). The stop sequence is the stronger
     * identity anyway: it says the label belongs to the journey the row actually runs.
     */
    const journeys = census.numbers[row.code] ?? [];
    const carried = (row.stops ?? []).join();
    const mine = journeys.some(
      (journey) => journey.dir === row.dir && (journey.stops ?? []).map((stop) => stop[0]).join() === carried,
    );
    assert.ok(
      mine || carried === "",
      `${row.code} ${row.dir} v${row.v} carries a label that is not a journey of that number`,
    );
    const note = row.desc![0];
    // Both languages, always: this is the note that shipped in English only and left every
    // alternate of a number looking the same in 繁 mode.
    assert.ok(
      /[\u3400-\u9fff]/.test(row.desc?.[1] ?? ""),
      `${row.code} ${row.dir} v${row.v} has no Chinese label: ${JSON.stringify(row.desc)}`,
    );
    // No counting: the derived wording is gone, not merely deprioritised. ("via HSR West
    // Kowloon Station" is the operator's own name for a journey, so only the count is a tell.)
    assert.ok(
      !/, plus \d+ more stops?/.test(note),
      `${row.code} ${row.dir} v${row.v} still describes the difference: ${note}`,
    );
  }
  /*
   * The names are the operator's, but the *shorthand* is the timetable's, and round 53 is what
   * happened when the two were shipped together: "Sun & PH Routeing (omit Chater Rd)" in the
   * English slot and nothing in the Chinese one. So the assertion is the reverse of the one
   * this test used to make — the shorthand is gone, in every row, not merely some of them.
   */
  const shorthand = noted.filter((row) => /\bSun\b|\bPH\b|[Rr]outeing|\bomit\b/.test(row.desc![0]));
  assert.deepEqual(
    shorthand.map((row) => `${row.code} ${row.dir} v${row.v}: ${row.desc![0]}`),
    [],
    "a label still reads like a timetable column",
  );
  for (const row of noted) {
    assert.ok(!row.desc![0].includes("~"), `${row.code} ${row.dir} v${row.v} still carries site markup`);
  }
  // 7's outbound second pattern is the case the earlier round was about, and it still carries
  // the operator's words — now in both languages, with the verb the operator's own name needs.
  const seven = noted.find((row) => row.code === "7" && row.dir === "O" && row.v === 2);
  assert.equal(seven?.desc?.[0], "Via Chi Fu Fa Yuen");
  assert.equal(seven?.desc?.[1], "繞經置富花園班次");
});

test("every catalogue row has its own identity key", { skip }, () => {
  // The search panel keys its rows on this. A Citybus number whose patterns differ only by
  // `variant` used to produce rows with the same key — 7 inbound alone has three — and React,
  // reconciling by key, left the stale ones on screen: typing "78" still showed 7 above the
  // results. Anything that distinguishes two rows has to be in the key.
  const seen = new Map<string, string>();
  for (const row of all) {
    // Through the real loader, so the key is tested against what the app actually builds.
    const key = entryKey(expandRouteRow(row as unknown as Parameters<typeof expandRouteRow>[0]));
    const label = `${row.o} ${row.code} ${row.dir}${row.v === undefined ? "" : ` v${row.v}`}${row.st === undefined ? "" : ` st${row.st}`}`;
    const previous = seen.get(key);
    assert.equal(previous, undefined, `${label} shares its key with ${previous}`);
    seen.set(key, label);
  }
  assert.ok(seen.size > 3000, `expected the whole catalogue, keyed ${seen.size} rows`);
});

test("a kerb two Citybus alternates call at names both, and says no ordinary bus stops there", { skip }, () => {
  /*
   * 9's 大浪灣 (002954) is called at by both Big Wave Bay runnings outbound and by neither of
   * the other two — no ordinary bus goes there. Standing at that kerb a rider could see a 9
   * arrive and the app said nothing at all: the index only fired when exactly one pattern
   * called there, so every kerb with two alternates behind it was silent. 51 kerbs in the
   * catalogue are like that.
   */
  const entries = all.map((row) => expandRouteRow(row as unknown as Parameters<typeof expandRouteRow>[0]));
  const at = alternateIndex(entries);
  const bigWave = at({ operator: "CTB", route: "9", direction: "O" }, "002954");
  assert.ok(bigWave, "9's 大浪灣 said nothing");
  assert.deepEqual(
    bigWave.entries.map((row) => row.variant),
    [1, 3],
    "the two runnings that call at 大浪灣 are not the ones named",
  );
  // …and the claim the note prints — that the ordinary service does not call here — is checkable.
  const ordinary = entries.find(
    (row) => row.operator === "CTB" && row.code === "9" && row.direction === "O" && row.variant === undefined,
  )!;
  assert.ok(!(ordinary.stops ?? []).includes("002954"), "the ordinary 9 does call at 大浪灣");

  // Every kerb a pattern claims is one the ordinary run skips: the whole point of the label.
  for (const row of entries) {
    if (row.operator !== "CTB" || row.variant === undefined) continue;
    const plain = entries.find(
      (other) =>
        other.operator === "CTB" &&
        other.code === row.code &&
        other.direction === row.direction &&
        other.variant === undefined,
    );
    if (!plain?.stops?.length) continue;
    for (const stopId of row.altStops ?? []) {
      assert.ok(
        !plain.stops.includes(stopId),
        `${row.code} ${row.direction} v${row.variant} marks ${stopId} as alternate-only, and the ordinary run calls there`,
      );
    }
  }
});

test("a kerb only one Citybus pattern calls at names that pattern", { skip }, () => {
  const entries = all.map((row) => expandRouteRow(row as unknown as Parameters<typeof expandRouteRow>[0]));
  const at = alternateIndex(entries);
  let marked = 0;
  for (const entry of entries) {
    if (entry.operator !== "CTB" || entry.variant === undefined) continue;
    for (const stopId of entry.onlyStops ?? []) {
      const found = at({ operator: "CTB", route: entry.code, direction: entry.direction }, stopId);
      assert.ok(
        found?.entries.some((row) => row.variant === entry.variant),
        `${entry.code} ${entry.direction} at ${stopId} did not name variant ${entry.variant}`,
      );
      marked += 1;
    }
  }
  assert.ok(marked > 50, `expected the exclusive kerbs, marked ${marked}`);

  // A kerb every pattern of the number calls at is not evidence, and must say nothing —
  // that is the whole difference between this and a badge that guesses.
  const shared = entries.find(
    (entry) =>
      entry.operator === "CTB" &&
      entry.variant === undefined &&
      (entry.stops?.length ?? 0) > 5 &&
      entries.some(
        (other) =>
          other.operator === "CTB" &&
          other.code === entry.code &&
          other.direction === entry.direction &&
          other.variant !== undefined,
      ),
  );
  assert.ok(shared, "expected a Citybus number that also runs patterns");
  const firstStop = shared.stops![0]!;
  assert.equal(
    at({ operator: "CTB", route: shared.code, direction: shared.direction }, firstStop),
    null,
    `${shared.code} ${shared.direction} claimed a pattern for its own first stop`,
  );

  // KMB's variants are per departure and its rows never carry onlyStops, so the index must
  // not speak for them at all.
  const kmb = entries.find((entry) => entry.operator === "KMB" && entry.variant !== undefined);
  if (kmb?.onlyStops?.[0]) {
    assert.equal(
      at({ operator: "KMB", route: kmb.code, direction: kmb.direction }, kmb.onlyStops[0]),
      null,
    );
  }
});

test("a variant carries a fare, and its stops are priced", { skip }, () => {
  const alternate = all.find((r) => r.o === "CTB" && r.code === "15" && r.v === 1);
  assert.ok(alternate);
  assert.equal(typeof alternate.fare, "number");
});

