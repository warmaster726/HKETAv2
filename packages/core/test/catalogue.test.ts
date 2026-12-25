import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expandRouteRow, unmappedRouteKeys } from "../src/index.js";
import type { RawRouteRow } from "../src/index.js";

/**
 * The catalogue survives the trip from the build to the screen.
 *
 * `data/routes.index.json` stores rows under short keys and the app reads them back into
 * `RouteEntry`. That translation was a hand-written object literal for four rounds, and in
 * the fifth it silently dropped `onlyStops`: the build wrote the field, the type declared it,
 * the app never saw it, and the feature it existed for — recognising which of a Citybus
 * number's two patterns a bus is running — did nothing at all. Nothing failed. The screen
 * simply never claimed anything, which is indistinguishable from "there was nothing to claim".
 *
 * So the translation is a table now (`FIELDS` in `packages/core/src/catalogue.ts`) and these
 * tests hold it against the data that actually shipped, which is the only version of the
 * question that has a useful answer.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ROUTES = join(ROOT, "data", "routes.index.json");
const STOPS = join(ROOT, "data", "stops.index.json");
const skip = !existsSync(ROUTES);
const rows = skip ? [] : (JSON.parse(readFileSync(ROUTES, "utf8")).routes as RawRouteRow[]);
const ctbStopRoutes: Record<string, Array<{ route: string; dir: string }>> = existsSync(STOPS)
  ? (JSON.parse(readFileSync(STOPS, "utf8")).ctbStopRoutes ?? {})
  : {};

/** The three keys stored as `[en, tc, sc]` and read back as `LocalizedNames`. */
const LOCALIZED = new Set(["orig", "dest", "desc"]);

/** How a stored value is expected to appear on the entry field it maps to. */
function expected(rawKey: string, value: unknown): unknown {
  if (!LOCALIZED.has(rawKey) || !Array.isArray(value)) return value;
  return {
    en: (value[0] ?? "").trim(),
    tc: (value[1] ?? null) === null ? "" : String(value[1]).trim(),
    sc: value[2] ? String(value[2]).trim() : null,
  };
}

const FIELD_OF: Record<string, string> = {
  o: "operator",
  code: "code",
  dir: "direction",
  orig: "origin",
  dest: "destination",
  st: "serviceType",
  end: "endCall",
  rid: "routeId",
  rseq: "routeSeq",
  desc: "description",
  fare: "fare",
  patterns: "patterns",
  kmbStatus: "kmbScheduleStatus",
  kmbSchedule: "kmbScheduleEvidence",
  v: "variant",
  stops: "stops",
  onlyStops: "onlyStops",
};

test("the shipped catalogue carries no key the app cannot read", { skip }, () => {
  assert.ok(rows.length > 3000, `expected the whole catalogue, found ${rows.length} rows`);
  assert.deepEqual(
    unmappedRouteKeys(rows),
    [],
    "the build writes a field the catalogue table does not translate — add it to FIELDS",
  );
});

test("every open/public field the build writes arrives on the entry", { skip }, () => {
  // Compared field by field rather than "the object has some keys": the bug was one field
  // out of fourteen, and an object that is 92% right reads exactly like an object that is.
  // Grey-zoned kmbStatus / kmbSchedule fields (undocumented search.kmb.hk) are intentionally excluded.
  const excludedAtRuntime = new Set(["kmbStatus", "kmbSchedule"]);
  let checked = 0;
  for (const row of rows) {
    const entry = expandRouteRow(row) as unknown as Record<string, unknown>;
    for (const [rawKey, entryKey] of Object.entries(FIELD_OF)) {
      const value = row[rawKey];
      if (value === undefined || value === null) continue;
      if (Array.isArray(value) && value.length === 0) continue;
      if (excludedAtRuntime.has(rawKey)) {
        assert.equal(
          entry[entryKey],
          undefined,
          `${row.o} ${row.code} ${row.dir}: grey-zoned ${rawKey} must not be exposed as ${entryKey}`,
        );
        continue;
      }
      checked += 1;
      assert.deepEqual(
        entry[entryKey],
        expected(rawKey, value),
        `${row.o} ${row.code} ${row.dir}: ${rawKey} did not arrive as ${entryKey}`,
      );
    }
  }
  assert.ok(checked > 20_000, `expected the whole catalogue to be checked, compared ${checked}`);
});

test(
  "KMB getschedule gap profiles are excluded from the runtime route-index expansion",
  { skip },
  () => {
    const mapped = rows.filter((row) => row.o === "KMB" && row.kmbSchedule);
    const assessed = rows.filter((row) => row.o === "KMB" && row.kmbStatus);
    assert.ok(mapped.length > 0, "expected committed fixture to contain kmbSchedule rows");
    assert.ok(assessed.length > 0, "expected committed fixture to contain kmbStatus rows");
    for (const row of mapped) {
      const entry = expandRouteRow(row);
      assert.equal(entry.kmbScheduleEvidence, undefined);
      assert.equal(entry.kmbScheduleStatus, undefined);
    }
  },
);

test("a Citybus pattern arrives with everything that identifies it", { skip }, () => {
  // The exact shape that broke: a row whose whole reason to exist is `stops` and `onlyStops`.
  const pattern = rows.find(
    (row) => row.o === "CTB" && row.v !== undefined && row.onlyStops?.length && row.desc?.[0],
  );
  assert.ok(pattern, "expected a Citybus pattern with distinguishing kerbs");
  const entry = expandRouteRow(pattern);
  assert.equal(entry.variant, pattern.v);
  assert.deepEqual(entry.stops, pattern.stops);
  assert.deepEqual(entry.onlyStops, pattern.onlyStops);
  // The note is the operator's own name for the journey, and it arrives with the row.
  assert.equal(entry.description?.en, pattern.desc?.[0]);
  // A pattern the operator has not named arrives without one rather than with a made-up one.
  const silent = rows.find(
    (row) => row.o === "CTB" && row.v !== undefined && row.desc === undefined && row.stops?.length,
  );
  if (silent) assert.equal(expandRouteRow(silent).description, undefined);
});

test("a field added to the build is reported before it is silently dropped", () => {
  const future: RawRouteRow = {
    o: "CTB",
    code: "6",
    dir: "O",
    orig: ["Central", "中環", "中环"],
    dest: ["Stanley", "赤柱", "赤柱"],
    // The day the build learns a new column, this is what happens to it.
    frequencyMinutes: 12,
  };
  assert.deepEqual(unmappedRouteKeys([future]), ["frequencyMinutes"]);
  // And the row still expands — a catalogue with one unknown column must not blank the app.
  assert.equal(expandRouteRow(future).code, "6");
});

/**
 * A catalogue row is a bound the operator publishes.
 *
 * Citybus's route list carries one row per code, so the reverse direction used to be
 * manufactured by swapping the termini — right for the 293 numbers that run both ways,
 * wrong for the 105 that do not. A circular (12A, 388, S1) and a one-way working (1P, 23X,
 * 101R) publish one bound, and `route-stop/…/inbound` answers with an empty list: the row
 * existed in the catalogue, opened an empty route, and nothing anywhere said so. The
 * evidence of what a code publishes is its own route-stop rows, which the stop index keeps
 * per stop, so this holds the catalogue against it.
 */
test("every Citybus catalogue row names a bound the operator publishes", { skip }, () => {
  const published = new Map<string, Set<string>>();
  for (const pairs of Object.values(ctbStopRoutes)) {
    for (const pair of pairs) {
      const set = published.get(pair.route) ?? new Set<string>();
      set.add(pair.dir);
      published.set(pair.route, set);
    }
  }
  assert.ok(published.size > 0, "the stop index carries Citybus route relations to check against");

  const phantom = rows.filter(
    (row) => row.o === "CTB" && !(published.get(row.code) ?? new Set<string>()).has(row.dir),
  );
  assert.deepEqual(
    phantom.map((row) => `${row.code} ${row.dir}`),
    [],
    "no Citybus row may name a bound with no stop of its own",
  );
});
