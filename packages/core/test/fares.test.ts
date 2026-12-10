import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { boardingFare, boardingFareStatus, type FareBook } from "../src/fares.js";

/**
 * The fare and pattern columns of the route catalogue.
 *
 * `scripts/build-fares.mts` reads both from pages the operators publish, and
 * `scripts/build-stop-index.mts` folds them in. That is a lot of HTML regex between the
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
  st?: number;
  fare?: number;
  patterns?: Array<{ note: string; fare?: number }>;
}

/** `code|direction|serviceType` -> the stop ids and their per-stop fares, in run order. */
let aligned: Record<string, { ids: string[]; f: Array<number | null> }> = {};
try {
  aligned = JSON.parse(readFileSync(join(ROOT, "data", "fare-stops.json"), "utf8")).kmb ?? {};
} catch {
  aligned = {};
}

let routes: CatalogueRow[] | null = null;
let stopFares: FareBook = {};
let publishedKmb: Record<string, number> = {};
try {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  routes = raw.routes as CatalogueRow[];
  stopFares = raw.stopFares ?? {};
  publishedKmb = JSON.parse(readFileSync(join(ROOT, "data", "fares.json"), "utf8")).kmb ?? {};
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
  for (const row of kmb) {
    const key = `${row.code}|${row.dir}|${row.st ?? 1}`;
    if (typeof publishedKmb[key] === "number") {
      assert.equal(row.fare, publishedKmb[key], `${key} did not keep the published fare`);
    }
  }
  const missing = kmb.filter((r) => typeof r.fare !== "number");
  const unpublished = missing.filter(
    (r) => publishedKmb[`${r.code}|${r.dir}|${r.st ?? 1}`] === undefined,
  );
  assert.equal(
    unpublished.length,
    missing.length,
    `published fares were dropped for: ${missing
      .filter((r) => publishedKmb[`${r.code}|${r.dir}|${r.st ?? 1}`] !== undefined)
      .map((r) => r.code)
      .join(",")}`,
  );
  /*
   * A number the operator's own fare page will not answer cannot be priced, and the page is the
   * only source there is: it takes the route number as an integer and refuses anything else.
   * New event/free shuttles can legitimately arrive with no positive fare at all. Keep that
   * allowance proportional so a broad parser or join outage still fails, and name the codes so
   * a growing unpublished set is visible rather than silent.
   */
  const allowed = Math.max(5, Math.ceil(kmb.length * 0.01));
  assert.ok(
    missing.length <= allowed,
    `unpriced: ${missing.map((r) => r.code).join(",")} (${missing.length} of ${kmb.length})`,
  );
});

test("KMB fares are the published ones, not a guess", { skip }, () => {
  // 1A runs Sau Mau Ping to Star Ferry at $8.2 in both directions; A41 to the airport at
  // $23.4. Both figures come off search.kmb.hk's per-stop `AirFare`.
  for (const row of rows("KMB", "1A")) assert.equal(row.fare, 8.2);
  for (const row of rows("KMB", "A41")) assert.equal(row.fare, 23.4);
});

test("no fare is zero, negative or non-finite", { skip }, () => {
  const bad = all.filter((r) => r.fare !== undefined && !(Number.isFinite(r.fare) && r.fare > 0));
  assert.equal(bad.length, 0, `bad fares: ${bad.slice(0, 5).map((r) => `${r.code}=${r.fare}`)}`);
});

test("Citybus rows carry the operator's pattern note for their own direction", { skip }, () => {
  // 1P is a one-way working — Wong Nai Chung Road to Central, weekday mornings — and the
  // operator publishes no reverse bound for it at all. The catalogue used to manufacture the
  // reverse row from the route list's single orig/dest pair, so the test could only ask that
  // the made-up row was not given the outbound row's hours.
  const [outbound] = rows("CTB", "1P").filter((r) => r.dir === "O");
  assert.ok(outbound, "1P outbound row is missing from the catalogue");
  assert.match(outbound.patterns?.[0]?.note ?? "", /Morning Peak/i);
  assert.equal(
    rows("CTB", "1P").filter((r) => r.dir === "I").length,
    0,
    "1P publishes one bound, so the catalogue must not invent the other",
  );
  // It is still priced: the number has one adult fare whichever way the bus goes.
  assert.equal(outbound.fare, 4.8);

  // Where both bounds are published, the note stays on the direction that carries it.
  // Matching by terminus with the two ends allowed to swap labelled the inbound row with the
  // outbound row's hours; 118 runs express one way and ordinarily the other.
  const live = rows("CTB", "118");
  const o = live.find((r) => r.dir === "O");
  const i = live.find((r) => r.dir === "I");
  assert.ok(o && i, "118 runs both ways");
  assert.match(o.patterns?.[0]?.note ?? "", /Express/i);
  assert.equal(i.patterns, undefined, "the inbound 118 is the ordinary service");
});

test("Citybus pattern notes are sentences, not empty strings", { skip }, () => {
  const notes = all.flatMap((r) => (r.patterns ?? []).map((p) => p.note));
  assert.ok(notes.length > 20, `expected the published notes, got ${notes.length}`);
  for (const note of notes) {
    assert.equal(typeof note, "string");
    assert.ok(note.trim().length > 3, `suspicious note: ${JSON.stringify(note)}`);
  }
});

test(
  "every priced route direction has a fare table, with the full fare at the top",
  { skip },
  () => {
    const priced = all.filter((r) => typeof r.fare === "number" && r.o !== "GMB");
    const tables = priced.filter((r) => stopFares[`${r.o}:${r.code}:${r.dir}`]);
    // KMB's stop list carries a fare at every stop; Citybus publishes one for 338 of the 560
    // directions its priced numbers cover, so this is a coverage floor rather than a total.
    assert.ok(tables.length > 1600, `expected wholesale tables, got ${tables.length}`);
    for (const row of priced) {
      const table = stopFares[`${row.o}:${row.code}:${row.dir}`];
      if (table) assert.ok(table.full > 0, `${row.code} has no full fare`);
    }
  },
);

test("1A is priced as a staircase, not a single number", { skip }, () => {
  const table = stopFares["KMB:1A:O"];
  assert.equal(table?.full, 8.2);
  const values = Object.values(table?.cheap ?? {});
  // $7.9 from Kwun Tong, $6.7 at Tsim Sha Tsui, $5.8 at the last few stops before the pier.
  assert.deepEqual(
    [...new Set(values)].sort((a, b) => b - a),
    [7.9, 6.7, 5.8],
  );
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
    "101",
    "102",
    "104",
    "106",
    "107",
    "108",
    "109",
    "110",
    "111",
    "112",
    "113",
    "115",
    "116",
    "117",
    "118",
    "171",
    "182",
    "601",
    "603",
    "606",
    "619",
    "621",
    "641",
    "671",
    "680",
    "681",
    "690",
    "904",
    "905",
    "914",
  ];
  let compared = 0;
  for (const code of joint) {
    const ctb = rows("CTB", code)
      .map((r) => r.fare)
      .filter((fare) => typeof fare === "number");
    const kmb = rows("KMB", code)
      .map((r) => r.fare)
      .filter((fare) => typeof fare === "number");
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
    boardingFare(
      { "CTB:1:O": { full: 4.8, cheap: { A: 3.1 }, noboard: ["Z"] } },
      "CTB",
      "1",
      "O",
      "Z",
    ),
    null,
  );
});

test("a stop priced by another pattern of the same number keeps its fare", () => {
  // 11 outbound runs more than one pattern; a stop the ordinary run skips is still sold to
  // on the school-day run, and the table is the union of both.
  const book = { "CTB:11:O": { full: 5.6, cheap: { B: 4.2 }, noboard: ["Z"] } };
  assert.equal(boardingFare(book, "CTB", "11", "O", "B"), 4.2);
  assert.equal(
    boardingFare(book, "CTB", "11", "O", "C"),
    5.6,
    "an unlisted stop costs the full fare",
  );
});

test("nobody-boards stops are recorded for both operators, and never priced", { skip }, () => {
  /*
   * Both operators list stops they sell no ticket at: Citybus prints the drop-off tail of a
   * run, and KMB answers `AirFare 0` for its tunnel bus-bus interchanges and for the stop
   * where the run ends. Neither may be quoted a fare — the first version of this only believed
   * Citybus, so a KMB interchange showed the full fare to a rider who cannot board there.
   *
   * A stop also may not be both: the table is the union across service types, and the fold
   * only keeps a stop as no-boarding when no variant of the number prices it.
   */
  let kmb = 0;
  let ctb = 0;
  for (const [key, table] of Object.entries(stopFares)) {
    for (const stopId of table.noboard ?? []) {
      if (key.startsWith("KMB:")) kmb += 1;
      else if (key.startsWith("CTB:")) ctb += 1;
      assert.equal(table.cheap?.[stopId], undefined, `${key} both prices and refuses ${stopId}`);
    }
  }
  assert.ok(kmb > 0, "KMB records the stops it sells no ticket at");
  assert.ok(ctb > 0, "Citybus records the drop-off tail of a run");
});

test("a blank fare says which kind of blank it is", () => {
  /*
   * Two things make a fare column empty and they are not the same sentence: a kerb the
   * operator lists but sells no ticket at — KMB's tunnel interchanges, every line's
   * terminating stop, Citybus's drop-off tail — and a journey with no price list at all.
   * KMB publishes AirFare 0 for the first, and dropping those rows made the lookup fall back
   * to the full fare, so the app quoted $14.30 at a bus-bus interchange nobody can board at.
   */
  const book: FareBook = {
    "KMB:40E:O": { full: 14.3, cheap: { cheapStop: 6.7 }, noboard: ["bbiStop", "terminus"] },
    "KMB:45:I": { full: 7.9, cheap: { anotherStop: 7.4 } },
  };
  assert.equal(boardingFare(book, "KMB", "40E", "O", "bbiStop"), null);
  assert.equal(boardingFareStatus(book, "KMB", "40E", "O", "bbiStop"), "no-boarding");
  assert.equal(boardingFareStatus(book, "KMB", "40E", "O", "terminus"), "no-boarding");
  // A priced stop is priced, whichever side of the sectional table it sits on.
  assert.equal(boardingFareStatus(book, "KMB", "40E", "O", "cheapStop"), "priced");
  assert.equal(boardingFareStatus(book, "KMB", "40E", "O", "fullFareStop"), "priced");
  // Nothing published for the number at all — a different blank.
  assert.equal(boardingFareStatus(book, "KMB", "999", "O", "bbiStop"), "unpublished");
  assert.equal(boardingFareStatus(undefined, "KMB", "40E", "O", "bbiStop"), "unpublished");
});

test(
  "every KMB number and direction is priced, however many rows the website prints",
  { skip },
  () => {
    /*
     * Three KMB directions had no fare at all — 45 inbound, 78 outbound, 241X outbound — because
     * the operator's own stop list and the open data's did not line up: KMB prints a second
     * "ALIGHTING STOP" row for the terminus, and for 78 prints Sha Tau Kok twice. A
     * position-by-position join rejected the whole run over one extra row, and the app showed an
     * empty fare column down the entire route.
     *
     * The join now walks both lists in order and may pass over rows the open data does not list.
     * This pins the result: every KMB number and direction in the catalogue has a table, and no
     * alignment invents a stop the feed does not have.
     */
    const pairs = new Set(
      (routes ?? []).filter((row) => row.o === "KMB").map((row) => `${row.code}:${row.dir}`),
    );
    const priced = new Set(
      Object.keys(stopFares)
        .filter((key) => key.startsWith("KMB:"))
        .map((key) => key.slice(4)),
    );
    const publishedPairs = new Set(
      Object.keys(publishedKmb).map((key) => key.split("|").slice(0, 2).join(":")),
    );
    const missing = [...pairs].filter((pair) => !priced.has(pair));
    const unalignedPublished = missing.filter((pair) => publishedPairs.has(pair));
    assert.deepEqual(
      unalignedPublished,
      [],
      `published KMB fares could not be aligned to native stops: ${unalignedPublished.join(", ")}`,
    );
    // A route/direction with no positive operator fare has nothing to align. Keep the allowance
    // proportional so a broad alignment regression still fails, while new free/event shuttles
    // do not make the whole catalogue look broken.
    const unpublished = missing.filter((pair) => !publishedPairs.has(pair));
    const allowed = Math.max(2, Math.ceil(pairs.size * 0.01));
    assert.ok(
      unpublished.length <= allowed,
      `no fare table for: ${unpublished.join(", ")} (${unpublished.length} of ${pairs.size})`,
    );

    for (const [key, table] of Object.entries(aligned)) {
      const [code, direction] = key.split("|");
      /*
       * An alignment outlives the number it was measured for. `data/fare-stops.json` is a cache of
       * KMB's own price pages, so it still lists numbers the feed has since withdrawn — 8A went out
       * of the open-data route list on 8 November and the cached table was the last thing that
       * mentioned it. Nothing can price a number the catalogue does not publish, so only the
       * alignments that meet a catalogue row are asked for a table; the rest are history.
       */
      if (!pairs.has(`${code}:${direction}`)) continue;
      assert.ok(table.ids.length > 0, `${key} aligned no stops`);
      assert.equal(table.f.length, table.ids.length, `${key} fares and stops disagree`);
      assert.ok(
        stopFares[`KMB:${code}:${direction}`],
        `${key} aligned but the fare book has no ${code} ${direction}`,
      );
    }
  },
);

test("a KMB stop that sells no ticket is one the operator priced at zero", { skip }, () => {
  /*
   * KMB answers `AirFare 0` at a stop nobody boards at: the bus-bus interchange kerbs inside
   * Shing Mun Tunnels, and the stop where the run ends. The fold used to drop those rows, and
   * the lookup then fell through to the full fare — so the app quoted $14.30 at an interchange
   * with no ticket window and at the last stop of the line. They are recorded as unpriced now,
   * and every one of them must be a zero the operator actually published: nothing is inferred.
   */
  const zeroes = new Set<string>();
  for (const [key, table] of Object.entries(aligned)) {
    const [code, direction] = key.split("|");
    table.ids.forEach((id, i) => {
      const fare = table.f[i] ?? null;
      if (fare === null || fare <= 0) zeroes.add(`${code}:${direction}:${id}`);
    });
  }

  let recorded = 0;
  for (const [key, table] of Object.entries(stopFares)) {
    if (!key.startsWith("KMB:")) continue;
    for (const stopId of table.noboard ?? []) {
      const [, code, direction] = key.split(":");
      assert.ok(
        zeroes.has(`${code}:${direction}:${stopId}`),
        `${key} calls ${stopId} no-boarding without a zero from the operator`,
      );
      recorded += 1;
    }
  }
  assert.ok(recorded > 0, "KMB no-boarding stops are recorded at all");
});
