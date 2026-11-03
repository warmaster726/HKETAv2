import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { boardingFare, type FareBook } from "../src/fares.js";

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
let stopFares: FareBook = {};
try {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  routes = raw.routes as CatalogueRow[];
  stopFares = raw.stopFares ?? {};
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
  assert.equal(inbound?.fare, 4.8);
});

test("Citybus pattern notes are sentences, not empty strings", { skip }, () => {
  const notes = all.flatMap((r) => (r.patterns ?? []).map((p) => p.note));
  assert.ok(notes.length > 20, `expected the published notes, got ${notes.length}`);
  for (const note of notes) {
    assert.equal(typeof note, "string");
    assert.ok(note.trim().length > 3, `suspicious note: ${JSON.stringify(note)}`);
  }
});

test("every priced route direction has a fare table, with the full fare at the top", { skip }, () => {
  const priced = all.filter((r) => typeof r.fare === "number" && r.o !== "GMB");
  const tables = priced.filter((r) => stopFares[`${r.o}:${r.code}:${r.dir}`]);
  // KMB's stop list carries a fare at every stop; Citybus publishes one for 338 of the 560
  // directions its priced numbers cover, so this is a coverage floor rather than a total.
  assert.ok(tables.length > 1600, `expected wholesale tables, got ${tables.length}`);
  for (const row of priced) {
    const table = stopFares[`${row.o}:${row.code}:${row.dir}`];
    if (table) assert.ok(table.full > 0, `${row.code} has no full fare`);
  }
});

test("1A is priced as a staircase, not a single number", { skip }, () => {
  const table = stopFares["KMB:1A:O"];
  assert.equal(table?.full, 8.2);
  const values = Object.values(table?.cheap ?? {});
  // $7.9 from Kwun Tong, $6.7 at Tsim Sha Tsui, $5.8 at the last few stops before the pier.
  assert.deepEqual([...new Set(values)].sort((a, b) => b - a), [7.9, 6.7, 5.8]);
});

test("a cross-harbour Citybus number charges less after the tunnel", { skip }, () => {
  const table = stopFares["CTB:112:O"];
  // $12.2 end to end, $7.7 once the bus is south of the harbour. These are the fares the
  // current list publishes; the retired Citybus site still says $9.3 and $5.7.
  assert.equal(table?.full, 12.2);
  assert.ok(Object.values(table?.cheap ?? {}).includes(7.7), "expected the $7.7 section");
});

test("a jointly operated number charges the same on both operators", { skip }, () => {
  // Cross-harbour routes are run by KMB and Citybus together, so both franchisees must
  // charge one fare. KMB publishes it live; Citybus does not, which is how the retired
  // price list survived so long. If the two disagree, the Citybus figure is the wrong one.
  const joint = [
    "101", "102", "104", "106", "107", "108", "109", "110", "111", "112", "113", "115",
    "116", "117", "118", "171", "182", "601", "603", "606", "619", "621", "641", "671",
    "680", "681", "690", "904", "905", "914",
  ];
  let compared = 0;
  for (const code of joint) {
    const ctb = rows("CTB", code).map((r) => r.fare).filter((fare) => typeof fare === "number");
    const kmb = rows("KMB", code).map((r) => r.fare).filter((fare) => typeof fare === "number");
    if (ctb.length === 0 || kmb.length === 0) continue;
    compared += 1;
    assert.equal(
      Math.max(...ctb),
      Math.max(...kmb),
      `${code} costs $${Math.max(...ctb)} on Citybus and $${Math.max(...kmb)} on KMB`,
    );
  }
  assert.ok(compared >= 25, `expected the joint network, compared ${compared} numbers`);
});

test("the fare book holds no fare for nothing", { skip }, () => {
  for (const [key, table] of Object.entries(stopFares)) {
    assert.ok(Number.isFinite(table.full) && table.full > 0, `${key} has no full fare`);
    for (const [stopId, fare] of Object.entries(table.cheap ?? {})) {
      assert.ok(Number.isFinite(fare) && fare > 0, `${key} prices ${stopId} at ${fare}`);
      assert.ok(fare < table.full, `${key} lists ${stopId} as a discount at the full fare`);
    }
  }
});

test("a stop nobody boards at has no fare, not the full one", () => {
  // Citybus prints every stop of a run and prices the ones you can board at, so the last
  // stop of 1 at Central arrives in the catalogue unpriced. Quoting the full fare there is
  // a price the rider cannot pay: the bus is dropping off, not picking up.
  assert.equal(
    boardingFare({ "CTB:1:O": { full: 4.8, cheap: { A: 3.1 }, noboard: ["Z"] } }, "CTB", "1", "O", "Z"),
    null,
  );
});

test("a stop priced by another pattern of the same number keeps its fare", () => {
  // 11 outbound runs more than one pattern; a stop the ordinary run skips is still sold to
  // on the school-day run, and the table is the union of both.
  const book = { "CTB:11:O": { full: 5.6, cheap: { B: 4.2 }, noboard: ["Z"] } };
  assert.equal(boardingFare(book, "CTB", "11", "O", "B"), 4.2);
  assert.equal(boardingFare(book, "CTB", "11", "O", "C"), 5.6, "an unlisted stop costs the full fare");
});

test("the drop-off list is always at the end of a run", { skip }, () => {
  // A gap at the start of a list means the price list is incomplete, not that the route
  // refuses passengers, so only a trailing run is recorded — and only Citybus's, since the
  // KMB price list names every boarding stop it has.
  for (const [key, table] of Object.entries(stopFares)) {
    if (!table.noboard) continue;
    assert.ok(key.startsWith("CTB:"), `${key} records drop-off stops`);
    for (const stopId of table.noboard) {
      assert.equal(table.cheap?.[stopId], undefined, `${key} both prices and refuses ${stopId}`);
    }
  }
});
