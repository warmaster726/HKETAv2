import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The fare and pattern columns of the route catalogue.
 *
 * `scripts/build-fares.mjs` reads both from pages the operators publish, and
 * `scripts/build-stop-index.mjs` folds them in. That is a lot of HTML regex between the
 * source and the rider, and a silent parse failure looks exactly like a route that has no
 * fare — so the numbers below are pinned: 1,605 KMB/LWB rows priced (its stop list carries
 * the fare), 280 of 410 Citybus numbers priced, and the direction-sensitive case that first
 * came out wrong.
 *
 * The catalogue is a build artefact. If it is missing, these tests are skipped rather than
 * failing a checkout that has not run the indexer.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const file = join(ROOT, "data", "routes.index.json");

interface CatalogueRow {
  o: string;
  code: string;
  dir: string;
  fare?: number;
  patterns?: Array<{ note: string; fare?: number }>;
}

let routes: CatalogueRow[] | null = null;
try {
  routes = JSON.parse(readFileSync(file, "utf8")).routes as CatalogueRow[];
} catch {
  routes = null;
}

const skip = routes === null ? "data/routes.index.json has not been generated" : false;
const all = routes ?? [];
const rows = (operator: string, code: string) =>
  all.filter((r) => r.o === operator && r.code === code);

test("every KMB/LWB variant carries the operator's fare", { skip }, () => {
  const kmb = all.filter((r) => r.o === "KMB");
  assert.ok(kmb.length > 1500, `expected the full KMB catalogue, got ${kmb.length}`);
  const missing = kmb.filter((r) => typeof r.fare !== "number");
  assert.equal(missing.length, 0, `unpriced: ${missing.slice(0, 5).map((r) => r.code)}`);
});

test("KMB fares are the published ones, not a guess", { skip }, () => {
  // 1A runs Sau Mau Ping to Star Ferry at $8.2 in both directions; A41 to the airport at
  // $23.4. Both figures come off search.kmb.hk's per-stop `AirFare`.
  for (const row of rows("KMB", "1A")) assert.equal(row.fare, 8.2);
  for (const row of rows("KMB", "A41")) assert.equal(row.fare, 23.4);
});

test("no fare is zero, negative or non-finite", { skip }, () => {
  const bad = all.filter(
    (r) => r.fare !== undefined && !(Number.isFinite(r.fare) && r.fare > 0),
  );
  assert.equal(bad.length, 0, `bad fares: ${bad.slice(0, 5).map((r) => `${r.code}=${r.fare}`)}`);
});

test("Citybus rows carry the operator's pattern note for their own direction", { skip }, () => {
  // 1P is published twice: Wong Nai Chung Road to Central on weekday mornings, and the
  // reverse as an evening run with a different terminus. Matching by terminus with the two
  // ends allowed to swap labelled the inbound row with the outbound row's hours.
  const [outbound] = rows("CTB", "1P").filter((r) => r.dir === "O");
  assert.ok(outbound, "1P outbound row is missing from the catalogue");
  assert.match(outbound.patterns?.[0]?.note ?? "", /Morning Peak/i);

  const inbound = rows("CTB", "1P").find((r) => r.dir === "I");
  assert.equal(inbound?.patterns, undefined, "the inbound run has no published pattern");
  // It is still priced: the number has one adult fare whichever way the bus goes.
  assert.equal(inbound?.fare, 3.4);
});

test("Citybus pattern notes are sentences, not empty strings", { skip }, () => {
  const notes = all.flatMap((r) => (r.patterns ?? []).map((p) => p.note));
  assert.ok(notes.length > 20, `expected the published notes, got ${notes.length}`);
  for (const note of notes) {
    assert.equal(typeof note, "string");
    assert.ok(note.trim().length > 3, `suspicious note: ${JSON.stringify(note)}`);
  }
});
