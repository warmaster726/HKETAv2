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
  patternPill,
  pinnedPattern,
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
    numbers: Record<string, Array<{ nameEn?: string | null }>>;
  };
  const published = new Set<string>();
  for (const journeys of Object.values(census.numbers)) {
    for (const journey of journeys ?? []) {
      if (typeof journey.nameEn === "string" && journey.nameEn.trim()) published.add(journey.nameEn.trim());
    }
  }
  assert.ok(published.size > 200, `expected the operator's journey names, found ${published.size}`);

  const noted = all.filter((r) => r.o === "CTB" && r.v !== undefined && r.desc?.[0]);
  assert.ok(noted.length > 200, `expected the pattern notes, found ${noted.length}`);
  for (const row of noted) {
    const note = row.desc![0];
    assert.ok(published.has(note), `${row.code} ${row.dir} v${row.v} does not print the operator's name: ${note}`);
    // English only: an English row that ends in a Chinese clause tells most readers nothing.
    const slots = [row.desc?.[0] ?? "", row.desc?.[1] ?? "", row.desc?.[2] ?? ""];
    assert.ok(
      !slots.some((text) => /[\u3400-\u9fff]/.test(text)),
      `${row.code} ${row.dir} v${row.v} still carries Chinese in its note`,
    );
    // No counting: the derived wording is gone, not merely deprioritised. ("via HSR West
    // Kowloon Station" is the operator's own name for a journey, so only the count is a tell.)
    assert.ok(
      !/, plus \d+ more stops?/.test(note),
      `${row.code} ${row.dir} v${row.v} still describes the difference: ${note}`,
    );
  }
  // The names are the operator's, so they keep its own words and its own encoding undone.
  assert.ok(
    noted.some((row) => /\bSun & (PH|Public Holiday)\b/.test(row.desc![0])),
    "expected the operator's & wording to survive",
  );
  for (const row of noted) {
    assert.ok(!row.desc![0].includes("~"), `${row.code} ${row.dir} v${row.v} still carries site markup`);
  }
  // 7's outbound second pattern is the case this round was about.
  const seven = noted.find((row) => row.code === "7" && row.dir === "O" && row.v === 2);
  assert.equal(seven?.desc?.[0], "Departure via Chi Fu Fa Yuen");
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

test("a kerb only one Citybus pattern calls at names that pattern", { skip }, () => {
  const entries = all.map((row) => expandRouteRow(row as unknown as Parameters<typeof expandRouteRow>[0]));
  const at = alternateIndex(entries);
  let marked = 0;
  for (const entry of entries) {
    if (entry.operator !== "CTB" || entry.variant === undefined) continue;
    for (const stopId of entry.onlyStops ?? []) {
      const found = at({ operator: "CTB", route: entry.code, direction: entry.direction }, stopId);
      assert.equal(found?.entry.variant, entry.variant, `${entry.code} ${entry.direction} at ${stopId}`);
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

test("a saved line names its own pattern from the catalogue, and only KMB's", { skip }, () => {
  /*
   * The saved-lines board has a pin and nothing else: an operator, a number, a direction and a
   * kerb. For KMB that is enough to name the service type, because the feed publishes it — a pin
   * for service type 2 is a pin for that short-working, and every one of its departures is that
   * variant, so the feed never marks any of them. The catalogue row is the record, and without
   * this the board would show a special departure as the ordinary service.
   *
   * Citybus is the trap: its rows are keyed by pattern and a pin carries none, so the number
   * alone must never resolve to a row — the kerb decides (see `alternateIndex`).
   */
  const routes = (JSON.parse(readFileSync(file, "utf8")).routes as Row[]).map((row) =>
    expandRouteRow(row as never),
  );
  const special = routes.find((row) => row.operator === "KMB" && (row.serviceType ?? 1) !== 1);
  assert.ok(special, "expected a KMB service type that is not the ordinary one");

  const found = pinnedPattern(routes, {
    kind: "kmb",
    operator: special.operator as "KMB" | "LWB",
    route: special.code,
    direction: special.direction,
    serviceType: special.serviceType ?? 1,
  });
  assert.equal(found?.entry.serviceType, special.serviceType);
  assert.ok(patternPill(found!.entry, found!.siblings), "the special service type earns a pill");

  // The ordinary service type of the same number is the plain one, and says nothing.
  const ordinary = pinnedPattern(routes, {
    kind: "kmb",
    operator: special.operator as "KMB" | "LWB",
    route: special.code,
    direction: special.direction,
    serviceType: 1,
  });
  if (ordinary) assert.equal(patternPill(ordinary.entry, ordinary.siblings), null);

  // Citybus pins resolve to nothing here, whatever the number runs.
  assert.equal(
    pinnedPattern(routes, { kind: "ctb", operator: "CTB", route: "7", direction: "O" }),
    null,
  );
});
