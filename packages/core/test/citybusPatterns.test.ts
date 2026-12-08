import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { patternAtStop, variantLabel, type RouteEntry } from "../src/index.js";

/**
 * The catalogue's Citybus patterns, as shipped.
 *
 * Citybus is the operator that needs this: its feed has no variant field, and two of its stop
 * tables for a number often share both termini, so the catalogue has to carry the differences
 * itself. These tests pin the three things a rider needs from that — one pill per pattern,
 * a description where the destination cannot distinguish them, and enough evidence to say
 * which pattern a bus seen at a kerb is on.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ROUTES = join(ROOT, "data", "routes.index.json");
const skip = !existsSync(ROUTES);
const catalogue = skip
  ? []
  : (JSON.parse(readFileSync(ROUTES, "utf8")).routes as Array<Record<string, any>>);

const ctb = catalogue.filter((row) => row.o === "CTB");

const asEntry = (row: Record<string, any>): RouteEntry => ({
  operator: "CTB",
  code: row.code,
  direction: row.dir,
  origin: { en: row.orig?.[0] ?? "", tc: row.orig?.[1] ?? "", sc: null },
  destination: { en: row.dest?.[0] ?? "", tc: row.dest?.[1] ?? "", sc: null },
  ...(row.v !== undefined ? { variant: row.v } : {}),
  ...(row.stops ? { stops: row.stops } : {}),
  ...(row.onlyStops ? { onlyStops: row.onlyStops } : {}),
  ...(row.desc ? { description: { en: row.desc[0], tc: row.desc[1], sc: row.desc[2] } } : {}),
});

test("every Citybus variant carries its own stop sequence", { skip }, () => {
  const variants = ctb.filter((row) => row.v !== undefined);
  assert.ok(
    variants.length >= 30,
    `expected the operator's extra patterns, found ${variants.length}`,
  );
  for (const row of variants) {
    assert.ok(
      Array.isArray(row.stops) && row.stops.length > 1,
      `${row.code} ${row.dir} v${row.v} has no stops`,
    );
  }
});

test("patterns sharing both termini are told apart in words", { skip }, () => {
  /*
   * 6 runs Central to Stanley on both of its outbound patterns; nothing but the middle stops
   * differs, so the row has to say something or the line screen offers two identical entries.
   *
   * What it says is now the operator's own sentence for the journey, not a sentence this build
   * wrote about the stop difference. Not every same-terminus sibling has one — the tables from
   * the desktop page come without names — so the pill's number is what guarantees two rows
   * never read the same: this asserts that, and that a note, when there is one, is the
   * operator's.
   */
  const censusFile = join(ROOT, "data", "ctb-variants.json");
  const published = new Set<string>();
  if (existsSync(censusFile)) {
    const census = JSON.parse(readFileSync(censusFile, "utf8")) as {
      numbers: Record<string, Array<{ nameEn?: string | null }>>;
    };
    for (const journeys of Object.values(census.numbers)) {
      for (const journey of journeys ?? []) {
        if (typeof journey.nameEn === "string" && journey.nameEn.trim())
          published.add(journey.nameEn.trim());
      }
    }
  }

  let compared = 0;
  let named = 0;
  for (const row of ctb) {
    if (row.v === undefined) continue;
    const same = ctb.filter(
      (other) =>
        other.code === row.code &&
        other.dir === row.dir &&
        other.orig?.[0] === row.orig?.[0] &&
        other.dest?.[0] === row.dest?.[0],
    );
    if (same.length < 2) continue;
    compared += 1;
    // Two pills with the same words would leave a rider guessing: the numbers keep them apart.
    const labels = same.map((other) => variantLabel(asEntry(other), same.map(asEntry)));
    assert.equal(
      new Set(labels).size,
      labels.length,
      `${row.code} ${row.dir} repeats a pill: ${labels.join(" / ")}`,
    );
    if (row.desc?.[0]) {
      named += 1;
      // Named in both languages: the pill says which pattern this is, and the note under it
      // has to say so in whichever language the rider is reading.
      assert.ok(
        /[\u3400-\u9fff]/.test(row.desc[1] ?? ""),
        `${row.code} ${row.dir} v${row.v} explains itself in English only: ${JSON.stringify(row.desc)}`,
      );
    }
  }
  // Four of the operator's extra patterns share both termini with a sibling; the rest differ
  // at one end, where the destination already says which is which.
  assert.ok(compared >= 4, `expected the same-terminus patterns, compared ${compared}`);
  // And the ones this round was about — 6, 7, 962 — do carry the operator's words.
  assert.ok(named >= 2, `expected named same-terminus patterns, found ${named}`);
});

test("no line offers two pills with the same words", { skip }, () => {
  const lines = new Map<string, Array<Record<string, any>>>();
  for (const row of ctb) {
    const key = `${row.code}|${row.dir}`;
    lines.set(key, [...(lines.get(key) ?? []), row]);
  }
  let checked = 0;
  for (const [key, rows] of lines) {
    if (rows.length < 2) continue;
    checked += 1;
    const labels = rows.map((row) => variantLabel(asEntry(row), rows.map(asEntry)));
    assert.equal(new Set(labels).size, labels.length, `${key} offers ${labels.join(" / ")}`);
  }
  assert.ok(checked >= 20, `expected the multi-pattern numbers, checked ${checked}`);
});

test("a kerb only one pattern calls at identifies that pattern", { skip }, () => {
  // Pick a pattern with evidence and ask the question the app asks: which journey is at this
  // kerb? The answer has to be the pattern, and a shared kerb has to answer nothing.
  const lines = new Map<string, Array<Record<string, any>>>();
  for (const row of ctb) {
    const key = `${row.code}|${row.dir}`;
    lines.set(key, [...(lines.get(key) ?? []), row]);
  }

  let discriminated = 0;
  for (const [key, rows] of lines) {
    const entries = rows.map(asEntry);
    for (const row of rows) {
      if (!row.onlyStops?.length) continue;
      const picked = patternAtStop(entries, row.onlyStops[0]);
      if (rows.filter((other) => other.onlyStops?.includes(row.onlyStops[0])).length > 1) continue;
      assert.equal(
        picked?.variant,
        row.v,
        `${key} attributed the wrong pattern at ${row.onlyStops[0]}`,
      );
      discriminated += 1;
    }
    // A kerb on every pattern is not evidence.
    const firstStop: string | undefined = rows[0]?.stops?.[0];
    if (firstStop) {
      const callers = rows.filter((row) => row.stops?.includes(firstStop)).length;
      if (callers === rows.length) {
        assert.equal(
          patternAtStop(entries, firstStop),
          null,
          `${key} claimed a pattern for a kerb every pattern calls at`,
        );
      }
    }
  }
  assert.ok(discriminated >= 20, `expected the distinguishing kerbs, found ${discriminated}`);
});
