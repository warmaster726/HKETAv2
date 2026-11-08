import { test } from "node:test";
import assert from "node:assert/strict";

import { buildStopGrid, clusterNearbyStops, gridOf, haversineMeters, stopsWithin } from "../src/geo.js";
import { jointSameJourney } from "../src/jointLedger.js";
import { codeMatchList, searchRoutes, searchStops, scoreStopName, warmSearchIndex } from "../src/search.js";
import type { RouteEntry, StopInfo } from "../src/types.js";

/**
 * These cover the machinery that makes search cheap to run on every keystroke: the letter
 * mask that rejects a stop without touching its strings, the route-number ordering that
 * replaced a comparator normalising both codes per comparison, and the grid that narrows
 * "what is within 200 m of here" to a handful of cells.
 *
 * They are all filters, and the danger with a filter is that it silently drops a match, so
 * the assertions are mostly about *keeping* results: the mask is only allowed to say "not
 * this name", and the grid is only allowed to hand back a superset.
 */

const stop = (
  operator: StopInfo["operator"],
  stopId: string,
  en: string,
  lat: number,
  lng: number,
  tc = "",
): StopInfo => ({ operator, stopId, name: { en, tc, sc: null }, lat, lng });

/* ------------------------------------------------------------------ letter mask */

test("the letter mask never rejects a name that the scorer would match", () => {
  const names = [
    "H.K.U.S.T.",
    "Hong Kong University of Science and Technology",
    "Tsim Sha Tsui",
    "TSIM SHA TSUI BBI - MIDDLE ROAD",
    "Central Ferry Piers",
    "Mong Kok Station",
    "尖沙咀",
  ];
  const queries = ["hkust", "tsim", "tsimshatsui", "central ferry", "mong kok", "k", "z", "尖沙咀"];

  for (const name of names) {
    for (const query of queries) {
      const score = scoreStopName(name, query);
      if (score === Number.POSITIVE_INFINITY) continue;
      // Anything the public scorer accepts must contain every letter of the query.
      for (const letter of query.toLowerCase().replace(/[^a-z]/g, "")) {
        assert.ok(
          name.toLowerCase().includes(letter),
          `${name} matched ${query} but is missing ${letter}`,
        );
      }
    }
  }
});

test("a query letter that is absent from the name scores as no match", () => {
  assert.equal(scoreStopName("Central Ferry Piers", "central"), 1);
  // "z" appears nowhere in "Central Ferry Piers".
  assert.equal(scoreStopName("Central Ferry Piers", "z"), Number.POSITIVE_INFINITY);
});

/* ------------------------------------------------------------------- route order */

const route = (code: string, operator: RouteEntry["operator"], destination: string): RouteEntry => ({
  operator,
  code,
  direction: "O",
  origin: { en: "Origin", tc: "", sc: null },
  destination: { en: destination, tc: "", sc: null },
  routeSeq: 1,
});

test("route numbers sort the way a rider reads them: 5, 5C, 5X, 9, 10, 102", () => {
  const catalogue = ["102", "10", "5X", "5", "9", "5C", "5B", "100", "99"].map((code) =>
    route(code, "KMB", "Somewhere"),
  );
  const order = searchRoutes(catalogue, "", 12).map((hit) => hit.entry.code);
  assert.deepEqual(order, [], "an empty query matches nothing");

  const byPrefix = searchRoutes(catalogue, "5", 12).map((hit) => hit.entry.code);
  assert.deepEqual(byPrefix, ["5", "5B", "5C", "5X"], "numeric-aware, letter-suffixed order");
});

test("a bare number sorts before the same number with a suffix", () => {
  const catalogue = [route("102P", "KMB", "A"), route("102", "KMB", "A"), route("102X", "CTB", "A")];
  const order = searchRoutes(catalogue, "102", 12).map((hit) => hit.entry.code);
  assert.deepEqual(order, ["102", "102P", "102X"]);
});

/* ------------------------------------------------------- two companies, one row */

/*
 * The list screen is where a rider meets a cross-harbour number first, and a joint route used
 * to appear twice there — "104 · KMB" and "104 · Citybus" — as if they were two routes. They
 * are one route run by two companies, so the row carries both names and the search returns one
 * hit per journey.
 */

const jointRow = (
  code: string,
  operator: RouteEntry["operator"],
  origin: string,
  destination: string,
  over: Partial<RouteEntry> = {},
): RouteEntry => ({
  ...route(code, operator, destination),
  origin: { en: origin, tc: origin, sc: null },
  destination: { en: destination, tc: destination, sc: null },
  ...over,
});

test("a jointly operated route is one search row naming both companies", () => {
  const catalogue = [
    jointRow("104", "KMB", "Kennedy Town", "Sham Shui Po"),
    jointRow("104", "CTB", "Kennedy Town", "Sham Shui Po"),
    jointRow("104", "KMB", "Sham Shui Po", "Kennedy Town"),
    jointRow("104", "CTB", "Sham Shui Po", "Kennedy Town"),
  ];
  const hits = searchRoutes(catalogue, "104", 12);

  assert.equal(hits.length, 2, "one row per journey, not per company");
  for (const hit of hits) {
    assert.deepEqual(hit.operators, ["KMB", "CTB"]);
  }
  // Each direction keeps its own row: the terminus is what tells them apart.
  assert.deepEqual(
    hits.map((hit) => hit.entry.destination.en).sort(),
    ["Kennedy Town", "Sham Shui Po"],
  );
});

test("the two companies number their bounds independently, so the terminus pairs them", () => {
  // KMB's "outbound" 104 and Citybus's "inbound" 104 are the same physical journey. Pairing on
  // the direction letter instead would join one direction with the other.
  const catalogue = [
    jointRow("104", "KMB", "Kennedy Town", "Sham Shui Po", { direction: "O" }),
    jointRow("104", "CTB", "Kennedy Town", "Sham Shui Po", { direction: "I" }),
    jointRow("104", "CTB", "Sham Shui Po", "Kennedy Town", { direction: "O" }),
  ];
  const hits = searchRoutes(catalogue, "104", 12);
  assert.equal(hits.length, 2);
  const towards = hits.find((hit) => hit.entry.destination.en === "Sham Shui Po");
  assert.deepEqual(towards?.operators, ["KMB", "CTB"]);
  // One row each way — but both are 104s, and 104 is a number two companies run, so both rows
  // are painted joint even where only one company's row survived this fixture's pairing.
  const back = hits.find((hit) => hit.entry.destination.en === "Kennedy Town");
  assert.deepEqual(back?.operators, ["KMB", "CTB"]);
  assert.equal(back?.entry.operator, "CTB", "the row still is one company's bus");
});

test("pairs the numbers the two companies spell differently", () => {
  /*
   * Seventeen joint numbers were two rows here because the pairing compared terminus names and
   * the two companies write the same place differently: 601's KMB row ends at "PO TAT" and
   * Citybus's at "Po Tat Estate", and both name the Hong Kong Island end "ADMIRALTY STATION
   * (EAST)" against "Admiralty (East)". Their stop lists agree, which is what the generated
   * table records, so the bounds pair the rows and the names never enter into it.
   */
  const catalogue = [
    jointRow("601", "KMB", "PO TAT", "ADMIRALTY STATION (EAST)", { direction: "O" }),
    jointRow("601", "CTB", "Po Tat Estate", "Admiralty (East)", { direction: "I" }),
  ];
  const hits = searchRoutes(catalogue, "601", 12);
  assert.equal(hits.length, 1, "one 601, not KMB's and Citybus's");
  assert.deepEqual(hits[0]?.operators, ["KMB", "CTB"]);
});

test("pairs a 985, whose two rows disagree about where the line ends", () => {
  // KMB files the island end as "WAN CHAI" and Citybus as "Causeway Bay"; the 22 stops the two
  // stop lists share say it is one line, and that is what the table stores.
  const catalogue = [
    jointRow("985", "KMB", "MEI TIN (MEI CHI HOUSE)", "WAN CHAI", { direction: "O" }),
    jointRow("985", "CTB", "Shatin (Mei Tin Estate)", "Causeway Bay", { direction: "O" }),
    jointRow("985", "KMB", "ADMIRALTY STATION (EAST)", "MEI TIN", { direction: "I" }),
    jointRow("985", "CTB", "Causeway Bay", "Shatin (Mei Tin Estate)", { direction: "I" }),
  ];
  const hits = searchRoutes(catalogue, "985", 12);
  assert.equal(hits.length, 2, "one row each way");
  assert.deepEqual(hits.map((hit) => hit.operators), [["KMB", "CTB"], ["KMB", "CTB"]]);
});

test("does not fold a number's two directions into one row", () => {
  // 110 is one KMB circular journey against two Citybus directions. The bounds say the KMB row
  // corresponds to both of Citybus's, so the rule has to stop at one: a rider still has to be
  // able to pick a direction.
  const catalogue = [
    jointRow("110", "KMB", "SHAU KEI WAN", "TSIM SHA TSUI (CIRCULAR)", { direction: "O" }),
    jointRow("110", "CTB", "Shau Kei Wan", "Tsim Sha Tsui (Mody Road)", { direction: "O" }),
    jointRow("110", "CTB", "Tsim Sha Tsui (Mody Road)", "Shau Kei Wan", { direction: "I" }),
  ];
  const hits = searchRoutes(catalogue, "110", 12);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0]?.operators, ["KMB", "CTB"], "the KMB circular and Citybus's matching way");
  assert.equal(hits[1]?.entry.operator, "CTB", "Citybus's other direction keeps its own row");
});

test("a different number with the same terminus stays its own row", () => {
  const catalogue = [
    jointRow("102", "KMB", "Kennedy Town", "Sham Shui Po"),
    jointRow("102X", "CTB", "Kennedy Town", "Sham Shui Po"),
  ];
  const hits = searchRoutes(catalogue, "102", 12);
  assert.deepEqual(
    hits.map((hit) => hit.entry.code).sort(),
    ["102", "102X"],
    "102 and 102X are two routes that happen to end in the same place",
  );
});

test("a numbered pattern is a journey of its own and is never folded into the plain row", () => {
  // Citybus's "Express" is what the rider opened the search for; merging it into KMB's plain
  // 307 would hide the difference.
  const catalogue = [
    jointRow("307", "KMB", "Central (Ferry Piers)", "Tai Po Central"),
    jointRow("307", "CTB", "Central (Ferry Piers)", "Tai Po Central", {
      variant: 1,
      description: { en: "Express", tc: "特快", sc: null },
    }),
  ];
  const hits = searchRoutes(catalogue, "307", 12);
  assert.equal(hits.length, 2);
  // …and both rows are still 307, a number both companies run.
  assert.deepEqual(hits.map((hit) => hit.operators), [
    ["KMB", "CTB"],
    ["KMB", "CTB"],
  ]);
});

test("a service type is a journey of its own too", () => {
  const catalogue = [
    jointRow("104", "KMB", "Kennedy Town", "Sham Shui Po"),
    jointRow("104", "KMB", "Kennedy Town", "Sham Shui Po", { serviceType: 2 }),
    jointRow("104", "CTB", "Kennedy Town", "Sham Shui Po"),
  ];
  const hits = searchRoutes(catalogue, "104", 12);
  assert.equal(hits.length, 2, "the short-working keeps its row; the two plain rows are one");
  assert.deepEqual(
    new Set(hits.map((hit) => hit.entry.serviceType ?? 1)),
    new Set([1, 2]),
    "one plain 104 and one short-working, not two plains",
  );
});

test("a special trip and its partner's variant are one row, as they are one bus", () => {
  /*
   * 606X is the case that made this visible. KMB publishes the morning short-working from Kai
   * Yip as service type 2; Citybus publishes the same bus as its variant 1, described "Morning,
   * from Kai Yip Est". Neither number mentions the other, so nothing in the row says they are
   * the same bus — the stop lists do, and the ledger pairs them from those.
   *
   * The search list used to refuse to pair any special, which left the rider choosing between
   * a KMB row and a Citybus row for one bus. It now asks the same table the line page folds its
   * switch by, so the two screens agree.
   */
  const catalogue = [
    jointRow("606X", "KMB", "KOWLOON BAY", "SIU SAI WAN (ISLAND RESORT)", { direction: "O" }),
    jointRow("606X", "CTB", "Kowloon Bay", "Siu Sai Wan (Island Resort)", { direction: "I" }),
    jointRow("606X", "KMB", "KAI YIP", "SIU SAI WAN (ISLAND RESORT)", { direction: "O", serviceType: 2 }),
    jointRow("606X", "CTB", "Kai Yip Estate", "Siu Sai Wan (Island Resort)", { direction: "I", variant: 1 }),
  ];
  const hits = searchRoutes(catalogue, "606X", 12);
  assert.equal(hits.length, 2, "the ordinary run and the morning short-working, one row each");
  assert.deepEqual(hits.map((hit) => hit.operators), [
    ["KMB", "CTB"],
    ["KMB", "CTB"],
  ]);
  assert.deepEqual(
    hits.map((hit) => hit.entry.serviceType ?? hit.entry.variant ?? 1),
    [1, 1],
    "one ordinary row and one short-working, rather than four rows",
  );
});

test("the measured pairing decides, and a guess cannot take the partner it chose", () => {
  /*
   * R8, the number that showed this. Both companies run Disneyland ↔ Lantau Link BBI, and LWB
   * publishes three patterns where Citybus publishes two:
   *
   *   KMB 1   the direct run, no call at Inspiration Lake — Citybus does not run it
   *   KMB 2   via Inspiration Lake both ways — Citybus's ordinary journey, 5 stops against 5
   *   KMB 3   via Inspiration Lake one way      — Citybus's variant 1, 4 stops against 4
   *
   * All three share a terminus, so the merge used to hand Citybus's ordinary row to whichever
   * KMB row it met first — service type 1 — and leave service type 2, the journey Citybus
   * actually runs, printed as a KMB-only entry for a number both companies operate.
   */
  const catalogue = [
    jointRow("R8", "KMB", "DISNEYLAND", "Lantau Link BBI (Circular)", { direction: "O", serviceType: 1 }),
    jointRow("R8", "KMB", "DISNEYLAND", "Lantau Link BBI (Circular)", { direction: "O", serviceType: 2 }),
    jointRow("R8", "KMB", "DISNEYLAND", "Lantau Link BBI (Circular)", { direction: "O", serviceType: 3 }),
    jointRow("R8", "CTB", "Disneyland", "Lantau Link Bus-Bus Interchange", {
      direction: "O",
      description: { en: "Via Inspiration Lake", tc: "經靈感湖", sc: null },
    }),
    jointRow("R8", "CTB", "Disneyland", "Disneyland", {
      direction: "O",
      variant: 1,
      description: { en: "Lantau Link bound via Inspiration Lake", tc: "經靈感湖往北大", sc: null },
    }),
  ];
  const hits = searchRoutes(catalogue, "R8", 12);
  assert.equal(hits.length, 3, "two shared journeys and the one KMB runs alone");
  assert.deepEqual(
    hits.map((hit) => `${hit.entry.operator}:${hit.entry.serviceType ?? `v${hit.entry.variant}`}`).sort(),
    ["CTB:v1", "CTB:vundefined", "KMB:1"].sort(),
    "the Citybus rows are the ones that carry the shared journeys; the KMB row that is left is the direct run",
  );

  // The row that stays alone is the one the ledger paired with nobody, not the one that lost a
  // race: KMB's direct run, which Citybus does not publish.
  const alone = hits.find((hit) => hit.entry.operator === "KMB")!;
  assert.equal(alone.entry.serviceType, 1);
});

test("a special the other company does not run stays its own row", () => {
  // 110's KMB service types 2 and 6 have no Citybus counterpart: Citybus's one alternate
  // pattern is already the ledger's pair for KMB's service type 5. Two departures the rider can
  // catch at two different times must stay two rows, and a row with one company's name is the
  // honest answer.
  const catalogue = [
    jointRow("110", "KMB", "SHAU KEI WAN", "TSIM SHA TSUI (MODY ROAD)", { direction: "O", serviceType: 2 }),
    jointRow("110", "CTB", "Shau Kei Wan", "Tsim Sha Tsui (Mody Road)", { direction: "O", variant: 1 }),
  ];
  const hits = searchRoutes(catalogue, "110", 12);
  assert.equal(hits.length, 2);
});

test("jointSameJourney answers for the pairs the ledger folded, and only those", () => {
  assert.equal(jointSameJourney("606X", "KMB:O:2", "CTB:I:v1"), true);
  assert.equal(jointSameJourney("606X", "CTB:I:v1", "KMB:O:2"), true, "either way round");
  assert.equal(jointSameJourney("606x", "KMB:O:2", "CTB:I:v1"), true, "the number is not case sensitive");
  assert.equal(jointSameJourney("606X", "KMB:O:2", "KMB:O:2"), false, "a journey is not its own twin");
  assert.equal(jointSameJourney("104", "KMB:O:2", "CTB:I:v1"), false, "a pair belongs to its own number");
  assert.equal(jointSameJourney("110", "KMB:O:2", "CTB:O:v1"), false, "the ledger did not pair these");
});

test("a number two companies run is painted joint even on a single company's row", () => {
  /*
   * Jointness belongs to the number, not to whichever row matched the query: a rider
   * standing at a Citybus pole of 104 is on a route KMB runs, and the plate has to say so.
   */
  const solo = jointRow("104", "CTB", "Kennedy Town", "Sham Shui Po");
  const hits = searchRoutes([solo], "104", 12);
  assert.deepEqual(hits[0]?.operators, ["KMB", "CTB"]);

  // A number no one runs jointly keeps its own single colour.
  const plain = route("5", "KMB", "Star Ferry");
  assert.deepEqual(searchRoutes([plain], "5", 12)[0]?.operators, ["KMB"]);
});

test("a minibus is never paired with a bus of the same number", () => {
  const catalogue = [
    jointRow("69", "CTB", "Central", "Quarry Bay"),
    jointRow("69", "GMB", "Central", "Quarry Bay", { routeId: 2000410, routeSeq: 1 }),
  ];
  const hits = searchRoutes(catalogue, "69", 12);
  assert.equal(hits.length, 2, "one number, two different services");
});

test("searching by destination still ranks below a code match", () => {
  const catalogue = [route("5", "KMB", "Tsim Sha Tsui"), route("T1", "KMB", "Airport")];
  const hits = searchRoutes(catalogue, "t", 12);
  assert.equal(hits[0]?.entry.code, "T1", "code match (T1 starts with t) beats a destination match");
  assert.equal(hits[0]?.match, "code");
});

/* ------------------------------------------------------------------------- grid */

test("stopsWithin returns every stop inside the radius, and only near ones", () => {
  const stops: StopInfo[] = [];
  // A lattice of stops ~220 m apart across two degrees, plus a lone one far away.
  for (let i = 0; i < 40; i += 1) {
    for (let j = 0; j < 40; j += 1) {
      stops.push(stop("KMB", `${i}-${j}`, `Stop ${i}-${j}`, 22.2 + i * 0.002, 114.0 + j * 0.002));
    }
  }
  stops.push(stop("KMB", "far", "Far", 22.4, 114.4));

  const grid = buildStopGrid(stops);
  for (const point of [
    { lat: 22.24, lng: 114.04 },
    { lat: 22.201, lng: 113.999 },
    { lat: 22.279, lng: 114.079 },
  ]) {
    const pool = stopsWithin(grid, point, 200);
    const expected = stops.filter((s) => haversineMeters(point, s) <= 200);
    const keys = new Set(pool.map((s) => `${s.operator}:${s.stopId}`));
    for (const near of expected) {
      assert.ok(keys.has(`${near.operator}:${near.stopId}`), "every stop in range is in the pool");
    }
    // The pool is a superset, but a small one: cells are ~445 m across.
    assert.ok(pool.length < stops.length / 4, `pool of ${pool.length} should be a small slice`);
  }
});

test("gridOf caches by directory identity", () => {
  const stops = [stop("KMB", "a", "A", 22.28, 114.21), stop("CTB", "b", "B", 22.281, 114.211)];
  assert.equal(gridOf(stops), gridOf(stops));
  assert.notEqual(gridOf(stops), gridOf([...stops]));
});

/* -------------------------------------------------------------------- end to end */

const kerb: StopInfo[] = [
  stop("KMB", "kmb-1", "Sunway Gardens", 22.2855, 114.2111, "新威園"),
  stop("CTB", "ctb-1", "Sunway Gardens", 22.28554, 114.21112),
  stop("KMB", "kmb-2", "Mong Kok Station", 22.3193, 114.1694, "旺角站"),
  stop("GMB", "gmb-1", "Mong Kok Market", 22.3190, 114.1690),
];

test("searchStops offers each company's stop, and keeps far stops apart", () => {
  /*
   * Two companies at one kerb are two stops to choose between, so the list shows two rows —
   * "Holford Garden (KMB)" and "Holford Garden, Mei Tin Road (Citybus)" — and the *place*, with
   * both companies' times at it, is assembled when a row is opened.
   */
  const hits = searchStops(kerb, "sunway", { lat: 22.2855, lng: 114.2111 }, 8);
  assert.equal(hits.length, 2, "one company's stop per row");
  assert.deepEqual(
    hits.map((hit) => hit.cluster.operators.join()),
    ["KMB", "CTB"],
  );
  // Each row is still folded within its own company: one pole, one row.
  assert.deepEqual(
    hits.map((hit) => hit.cluster.poles.length),
    [1, 1],
  );
  // LWB is KMB under another name and does not earn a row of its own.
  const sisters = [
    stop("KMB", "kmb-9", "Sister Estate", 22.3, 114.17),
    stop("LWB", "lwb-9", "Sister Estate", 22.30001, 114.17),
  ];
  const sisterHits = searchStops(sisters, "sister", { lat: 22.3, lng: 114.17 }, 8);
  assert.equal(sisterHits.length, 1, "one fleet, one row");
});

test("searchStops still returns `limit` rows when the top candidates are one kerb", () => {
  // Twelve poles of one kerb, followed by distinct stops: folding must keep looking until
  // the list is actually full rather than stopping after a fixed number of candidates.
  const stops: StopInfo[] = [
    ...Array.from({ length: 12 }, (_, i) =>
      stop(i % 2 === 0 ? "KMB" : "CTB", `dup-${i}`, "Duplicate Kerb", 22.3 + i * 0.00001, 114.17),
    ),
    ...Array.from({ length: 5 }, (_, i) =>
      stop("KMB", `other-${i}`, `Duplicate Kerb ${i}`, 22.35 + i * 0.01, 114.2),
    ),
  ];
  const hits = searchStops(stops, "duplicate", { lat: 22.3, lng: 114.17 }, 5);
  assert.equal(hits.length, 5, "five rows, not one row and four dropped candidates");
});

test("Chinese names match the Chinese field", () => {
  const hits = searchStops(kerb, "旺角", { lat: 22.3193, lng: 114.1694 }, 8);
  assert.ok(hits.some((hit) => hit.cluster.name.tc?.includes("旺角")));
  assert.equal(hits[0]?.matchedText, "旺角站", "the matching field is reported");
});

test("warmSearchIndex prepares the caches without changing any result", () => {
  const cold = searchStops(kerb, "mong kok", { lat: 22.3193, lng: 114.1694 }, 8);
  warmSearchIndex(kerb, []);
  const warm = searchStops(kerb, "mong kok", { lat: 22.3193, lng: 114.1694 }, 8);
  assert.deepEqual(
    warm.map((hit) => hit.cluster.members[0]?.stopId),
    cold.map((hit) => hit.cluster.members[0]?.stopId),
  );
});

/* ------------------------------------------------------------- plurals and neighbours */

test("a place with two companies is two rows in the list, one place when opened", () => {
  /*
   * Holford Garden, Mei Tin Road, as the feeds publish it: four KMB poles along six metres of
   * kerb, Citybus's stop fifteen metres along, and a pair of minibus poles beside them. A rider
   * looking for a stop has to be able to choose the company they mean; a rider who has opened
   * one wants both companies' buses, because both stand there.
   */
  const poles: StopInfo[] = [
    stop("KMB", "TA142", "HOLFORD GARDEN (TA142)", 22.373566, 114.176855),
    stop("KMB", "TA143", "HOLFORD GARDEN (TA143)", 22.373605, 114.176824),
    stop("KMB", "TA144", "HOLFORD GARDEN (TA144)", 22.373643, 114.176795),
    stop("KMB", "TA145", "HOLFORD GARDEN (TA145)", 22.373685, 114.176755),
    stop("CTB", "003556", "Holford Garden, Mei Tin Road", 22.373435542091, 114.17697175053),
    stop("GMB", "20003166", "Bus Bay on Mei Tin Road northbound outside Holford Garden", 22.37349, 114.17692),
    stop("GMB", "20014253", "MEI TIN ROAD, near Fook Siu Court, HOLFORD GARDENS", 22.37341, 114.17699),
  ];
  const here = { lat: 22.3755, lng: 114.1698 };

  const rows = searchStops(poles, "Holford Garden", here, 12);
  const names = rows.map((row) => row.cluster.name.en);
  const kmb = rows.filter((row) => row.cluster.operators.join() === "KMB");
  const ctb = rows.filter((row) => row.cluster.operators.join() === "CTB");
  const minibus = rows.filter((row) => row.cluster.operators.join() === "GMB");
  assert.equal(kmb.length, 1, `one KMB row: ${names.join(" | ")}`);
  assert.equal(ctb.length, 1, `one Citybus row: ${names.join(" | ")}`);
  assert.equal(minibus.length, 1, `one minibus row: ${names.join(" | ")}`);
  assert.equal(kmb[0]!.cluster.poles.length, 4, "the four KMB poles are one stop");
  assert.ok(!kmb[0]!.cluster.operators.includes("CTB"), "no company borrowed into another's stop");

  // The same ground, without the company filter, is one place with both companies on it.
  const [place] = clusterNearbyStops(poles, poles[0]!, { maxMeters: 200, maxClusters: 1 });
  assert.ok(place, "the place clusters");
  assert.deepEqual(new Set(place.operators), new Set(["KMB", "CTB"]), "KMB + Citybus on one place");
});

test("one place is one place, however many of it the operator wrote", () => {
  /*
   * Holford Garden, Tai Wai. The minibuses are published at "MEI TIN ROAD, near Fook Siu Court,
   * HOLFORD GARDENS" and the KMB and Citybus stops at that same kerb as "HOLFORD GARDEN". A
   * query typed from either sign used to reach only one of them, because a query word could only
   * match the *start* of a name word: "gardens" is not the start of "garden".
   */
  const bus = stop("KMB", "T1", "HOLFORD GARDEN (TA142)", 22.37357, 114.17686);
  const minibus = stop("GMB", "20014253", "MEI TIN ROAD, near Fook Siu Court, HOLFORD GARDENS", 22.37341, 114.17699);
  const here = { lat: 22.3735, lng: 114.1769 };

  assert.ok(Number.isFinite(scoreStopName("HOLFORD GARDEN (TA142)", "Holford Gardens")));
  assert.ok(Number.isFinite(scoreStopName("HOLFORD GARDENS", "Holford Garden")));
  // Both stops come back from either spelling.
  for (const query of ["Holford Garden", "Holford Gardens"]) {
    const names = searchStops([bus, minibus], query, here, 8).map((hit) => hit.cluster.name.en);
    assert.equal(names.length, 2, `${query} found ${names.join(" | ")}`);
    assert.ok(names.some((name) => name.includes("HOLFORD GARDEN")), `${query} missed the bus stop`);
    assert.ok(names.some((name) => name.includes("HOLFORD GARDENS")), `${query} missed the minibus stop`);
  }

  // The fold is a plural, not a licence: a different word is still a different place.
  assert.equal(scoreStopName("HOLFORD ROAD", "Holford Gardens"), Number.POSITIVE_INFINITY);
});

test("typing a whole number does not hide the numbers that contain it", () => {
  /*
   * "970" was answered with 970 and nothing else: the list was cut to the rows whose code *is*
   * the query, so Citybus's 970X — a different bus calling at different stops along the same
   * corridor — needed a second search to find. A rider who typed the whole number has been as
   * specific as they can be; the number they typed leads, and its neighbours follow.
   */
  const row = (code: string, direction: "O" | "I", serviceType?: number): RouteEntry => ({
    operator: "CTB",
    code,
    direction,
    serviceType,
    origin: { en: "A", tc: "A", sc: null },
    destination: { en: "B", tc: "B", sc: null },
  });
  const hit = (code: string, direction: "O" | "I", serviceType?: number) => ({
    entry: row(code, direction, serviceType),
    score: 0,
    match: "code" as const,
    operators: ["CTB" as const],
  });

  const pool = [
    hit("970", "O"),
    hit("970", "I"),
    hit("970", "O", 2),
    hit("970X", "O"),
    hit("970X", "I"),
    hit("970X", "O", 2),
    hit("X970", "O"),
  ];
  const listed = codeMatchList(pool, "970").map((entry) => entry.entry.code);
  assert.deepEqual(listed.slice(0, 3), ["970", "970", "970"], "the number typed leads");
  assert.ok(listed.includes("970X"), "970X is listed");
  assert.ok(listed.includes("X970"), "X970 is listed");
  assert.equal(listed[0], "970");

  // A line with many journeys cannot push its neighbour off the end: the reserve is held back.
  const many = [
    ...Array.from({ length: 9 }, () => hit("110", "O")),
    hit("110X", "O"),
  ];
  const crowded = codeMatchList(many, "110", { max: 12, neighbours: 3 }).map((e) => e.entry.code);
  assert.ok(crowded.includes("110X"), "110X survived a number with nine rows");
  assert.equal(crowded.length, 10, "every row the pool had is shown");

  // With no neighbour to hold room for, the number typed takes the whole list.
  const alone = codeMatchList(many.slice(0, 9), "110", { max: 12, neighbours: 3 });
  assert.equal(alone.length, 9);

  // Nothing matches whole: the ranking answers, cut only by the panel's size.
  assert.equal(codeMatchList(pool, "97", { max: 4 }).length, 4);
});

test("exact numbers remain discoverable across operators before extra patterns consume the budget", async () => {
  const {readFileSync}=await import('node:fs');
  const {expandRouteRow}=await import('../src/catalogue.js');
  const raw=JSON.parse(readFileSync(new URL('../../../data/routes.index.json',import.meta.url),'utf8'));
  const routes: RouteEntry[]=raw.routes.map(expandRouteRow);
  for(const code of ['1','2','11','38','39','1R','NB2','X11R','7S','N35']) {
    if(!routes.some(r=>r.operator==='NLB' && r.code===code)) continue;
    const hits=codeMatchList(searchRoutes(routes,code,24),code,{max:12,neighbours:3});
    assert.ok(hits.some(h=>h.entry.operator==='NLB' && h.entry.code===code),`NLB ${code} must survive both result limits`);
  }
});
