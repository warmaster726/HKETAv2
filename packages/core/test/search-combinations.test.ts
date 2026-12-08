import { test } from "node:test";
import assert from "node:assert/strict";

import { codeMatchList, parseRouteQuery, searchRoutes } from "../src/search.js";
import type { RouteEntry } from "../src/types.js";

/**
 * A search is one question with up to three parts.
 *
 * A rider looking for a bus has three things they can say — the number on the plate, where it
 * goes, and who runs it — and usually says more than one of them at once: "KMB 5C", "23 Wan
 * Chai", "NT GMB 69". These cover the reading of those words and what each part is allowed to
 * narrow, including the two places it must not narrow: a terminus whose name ends in a number
 * ("Central Pier 3"), and a company name without a route or a place.
 */

const names = (en: string, tc = en) => ({ en, tc, sc: null });

const route = (
  operator: RouteEntry["operator"],
  code: string,
  direction: RouteEntry["direction"],
  origin: string,
  destination: string,
  extra: Partial<RouteEntry> = {},
): RouteEntry => ({
  operator,
  code,
  direction,
  origin: names(origin),
  destination: names(destination),
  ...extra,
});

/*
 * The same number at three companies, three minibus regions, a Long Win number the catalogue
 * files under KMB, and two termini whose names contain a number.
 */
const catalogue: RouteEntry[] = [
  route("KMB", "5C", "I", "STAR FERRY", "TSZ WAN SHAN (CENTRAL)"),
  route("KMB", "5C", "O", "TSZ WAN SHAN (CENTRAL)", "STAR FERRY"),
  route("CTB", "5B", "O", "Kennedy Town", "Wan Chai"),
  route("CTB", "5B", "I", "Wan Chai", "Kennedy Town"),
  route("KMB", "104", "O", "Kennedy Town", "Sham Shui Po"),
  route("KMB", "104", "I", "Sham Shui Po", "Kennedy Town"),
  route("KMB", "104X", "O", "Kennedy Town", "Sham Shui Po"),
  route("GMB", "69", "O", "Cyberport", "Quarry Bay", { routeId: 1, routeSeq: 1 }),
  route("GMB", "69", "I", "Quarry Bay", "Cyberport", { routeId: 1, routeSeq: 1 }),
  route("GMB", "69", "O", "Kowloon City", "Laguna City", { routeId: 2, routeSeq: 1 }),
  route("GMB", "69", "I", "Laguna City", "Kowloon City", { routeId: 2, routeSeq: 1 }),
  route("GMB", "69", "O", "Sheung Shui", "Tai Po", { routeId: 3, routeSeq: 1 }),
  route("NLB", "3M", "O", "Mui Wo", "Tung Chung", { routeId: 300 }),
  route("KMB", "A41", "O", "Airport", "Sha Tin"),
  // The Chinese name of this pier carries a number of its own, which the reader must not eat.
  route("CTB", "12", "O", "Robinson Road / Park Road", "Central Pier 3", {
    destination: { en: "Central Pier 3", tc: "中環3號碼頭", sc: "中环3号码头" },
  }),
  route("CTB", "25", "O", "Braemar Hill", "Central (Pier 3/5)"),
  route("CTB", "307", "O", "Tai Po Centre", "Central (Ferry Piers) / Sheung Wan"),
  {
    operator: "CTB",
    code: "10",
    direction: "O",
    origin: { en: "North Point Ferry Pier", tc: "北角碼頭", sc: null },
    destination: { en: "Kennedy Town", tc: "堅尼地城", sc: null },
  },
];

/** The published region of each fixture minibus route, as the browser would answer it. */
const regionOf = (entry: RouteEntry) =>
  entry.routeId === 1 ? "HKI" : entry.routeId === 2 ? "KLN" : entry.routeId === 3 ? "NT" : null;

const search = (query: string, limit = 30) => searchRoutes(catalogue, query, limit, { regionOf });
const codes = (query: string, limit = 30) => search(query, limit).map((hit) => hit.entry.code);

/* ------------------------------------------------------------------- reading -- */

test("a query is read as a company, a number and a place, in any order", () => {
  const first = parseRouteQuery("KMB 5C Tsim Sha Tsui");
  assert.deepEqual(first.operators, ["KMB"]);
  assert.equal(first.code, "5C");
  assert.equal(first.name, "tsim sha tsui");
  assert.equal(first.literal, "5c tsim sha tsui");
  assert.equal(first.region, null);

  const reversed = parseRouteQuery("star ferry 5c kmb");
  assert.deepEqual(reversed.operators, ["KMB"]);
  assert.equal(reversed.code, "5C");
  assert.equal(reversed.name, "star ferry");
});

test("companies are recognised in both languages and in their published spellings", () => {
  assert.deepEqual(parseRouteQuery("九巴 5c").operators, ["KMB"]);
  assert.deepEqual(parseRouteQuery("城巴 5b").operators, ["CTB"]);
  assert.deepEqual(parseRouteQuery("city bus 5b").operators, ["CTB"]);
  assert.deepEqual(parseRouteQuery("大嶼山巴士 3m").operators, ["NLB"]);
  assert.deepEqual(parseRouteQuery("long win a41").operators, ["LWB"]);
  assert.deepEqual(parseRouteQuery("龍運 a41").operators, ["LWB"]);
  // A company word is a filter, not part of a place: it is not left in the name.
  assert.equal(parseRouteQuery("citybus 5b").literal, "5b");
});

test("a minibus region is only read when the rider also says minibus", () => {
  const nt = parseRouteQuery("NT GMB 69");
  assert.deepEqual(nt.operators, ["GMB"]);
  assert.equal(nt.region, "NT");
  assert.equal(nt.code, "69");
  assert.equal(nt.name, "");

  assert.equal(parseRouteQuery("新界小巴 69").region, "NT");
  assert.equal(parseRouteQuery("九龍區專線小巴 69").region, "KLN");
  assert.equal(parseRouteQuery("New Territories minibus 69").region, "NT");
  assert.equal(parseRouteQuery("香港島小巴 69").region, "HKI");

  // 九龍 is Kowloon before it is a minibus region, and Kowloon Bay is a place even beside "gmb".
  const place = parseRouteQuery("kowloon 5c");
  assert.equal(place.region, null);
  assert.equal(place.code, "5C");
  assert.equal(place.name, "kowloon");
  assert.equal(parseRouteQuery("gmb kowloon bay").name, "kowloon bay");
});

test("a Chinese company and number typed without a space are still two words", () => {
  // Chinese is written without spaces, so "九巴5C" arrives as one run; the letters and digits
  // are still a separate word to the reader.
  const parsed = parseRouteQuery("九巴5C");
  assert.deepEqual(parsed.operators, ["KMB"]);
  assert.equal(parsed.code, "5C");
  assert.equal(parsed.name, "");
  assert.equal(parseRouteQuery("新界小巴69").region, "NT");
  assert.equal(parseRouteQuery("新界小巴69").code, "69");
});

test("a number typed with spaces is still one number", () => {
  assert.equal(parseRouteQuery("5 C").code, "5C");
  assert.equal(parseRouteQuery("5 C").name, "");
  assert.equal(parseRouteQuery("N 21").code, "N21");
  assert.equal(parseRouteQuery("5c 970x").code, "5C");
});

test("a number inside a place name is left readable as the place", () => {
  const parsed = parseRouteQuery("central pier 3");
  assert.equal(parsed.code, "3");
  assert.equal(parsed.name, "central pier");
  assert.equal(parsed.literal, "central pier 3", "the whole words survive for the place reading");
});

test("an empty or company-only query asks for nothing yet", () => {
  for (const query of ["", "   ", "citybus", "NT GMB", "minibus", "k.m.b."]) {
    assert.deepEqual(search(query), [], `"${query}" must not list a company's catalogue`);
  }
});

test("a destination is searched in either published language", () => {
  const chinese = search("城巴 10 堅尼地城");
  assert.deepEqual(
    chinese.map((hit) => hit.entry.code),
    ["10"],
  );
  assert.equal(chinese[0]?.match, "code");
  assert.deepEqual(
    search("城巴10堅尼地城").map((hit) => hit.entry.code),
    ["10"],
  );
  // A Chinese place on its own still finds the terminus, which is what the code query narrows.
  assert.ok(search("堅尼地城").some((hit) => hit.entry.code === "10"));
});

/* ------------------------------------------------------------------ the parts -- */

test("a company narrows a number to that company's rows", () => {
  const kmb = search("KMB 5C");
  assert.deepEqual(
    kmb.map((hit) => hit.entry.operator),
    ["KMB", "KMB"],
  );
  assert.deepEqual(search("CTB 5C"), [], "5C is not a Citybus number");
  assert.deepEqual(codes("九巴 5c"), ["5C", "5C"]);
  assert.deepEqual(codes("city bus 5b"), ["5B", "5B"]);
});

test("a company without a number narrows where the routes go", () => {
  const citybus = search("citybus kennedy town");
  assert.equal(citybus.length, 3, "the two 5B journeys and 10 reach Kennedy Town");
  assert.ok(
    citybus.every((hit) => hit.entry.operator === "CTB"),
    "no other company's row",
  );
  assert.ok(citybus.every((hit) => hit.match === "name"));
  // The same place without the company word reaches the KMB rows too.
  assert.ok(
    search("kennedy town").some((hit) => hit.entry.operator === "KMB"),
    "a place on its own is not restricted to one company",
  );
});

test("a number and a destination are one question, not two lists", () => {
  assert.deepEqual(codes("5c wan chai"), [], "5C does not go to Wan Chai");
  assert.deepEqual(codes("kmb 5c wan chai"), []);
  const starFerry = search("5c star ferry");
  assert.ok(starFerry.length > 0);
  assert.ok(starFerry.every((hit) => hit.entry.code === "5C"));
  assert.ok(
    starFerry.every((hit) =>
      /star ferry/i.test(`${hit.entry.origin.en} ${hit.entry.destination.en}`),
    ),
  );
  // The same question asked with the place first.
  assert.deepEqual(codes("star ferry 5c"), codes("5c star ferry"));
});

test("a minibus region narrows the number across the three companies", () => {
  assert.equal(search("gmb 69").length, 5, "every published 69 minibus");
  assert.deepEqual(
    search("NT GMB 69").map((hit) => hit.entry.origin.en),
    ["Sheung Shui"],
  );
  assert.deepEqual(
    search("hki minibus 69")
      .map((hit) => hit.entry.origin.en)
      .sort(),
    ["Cyberport", "Quarry Bay"],
  );
  assert.deepEqual(
    search("九龍小巴 69")
      .map((hit) => hit.entry.origin.en)
      .sort(),
    ["Kowloon City", "Laguna City"],
  );
  // A region the catalogue cannot place is not evidence for the filter.
  assert.deepEqual(searchRoutes(catalogue, "NT GMB 69"), []);
});

test("company labels follow the plate the app prints, so Long Win is LWB", () => {
  const lwb = search("LWB A41");
  assert.equal(lwb.length, 1);
  assert.equal(lwb[0]?.entry.code, "A41");
  assert.deepEqual(search("KMB A41"), [], "a Long Win number is not painted red");
});

test("a number that merely contains the typed digits does not join a place query", () => {
  const hits = search("central pier 3");
  assert.deepEqual(
    hits.map((hit) => hit.entry.code),
    ["12", "25"],
  );
  assert.ok(
    hits.every((hit) => hit.match === "name"),
    "Central Pier 3 is a place, not a request for every 3 in the catalogue",
  );
  assert.ok(
    !hits.some((hit) => hit.entry.code === "307"),
    "307's Central (Ferry Piers) is not Central Pier 3",
  );
});

test("the exact number still leads, with its neighbours kept in reserve", () => {
  const pool = searchRoutes(catalogue, "KMB 104", 24, { regionOf });
  const listed = codeMatchList(pool, "KMB 104").map((hit) => hit.entry.code);
  assert.deepEqual(listed, ["104", "104", "104X"]);

  const combined = codeMatchList(
    searchRoutes(catalogue, "kmb 104 kennedy town", 24),
    "kmb 104 kennedy town",
  ).map((hit) => hit.entry.code);
  assert.deepEqual(combined, ["104", "104", "104X"], "the place narrows without losing the family");
});

/* ------------------------------------------------------- the words around them -- */

test("a connector word is a direction, not part of the place", () => {
  const plain = parseRouteQuery("5C star ferry");
  for (const word of ["to", "towards", "toward", "via", "going to", "at", "for", "direction"]) {
    const parsed = parseRouteQuery(`5C ${word} star ferry`);
    assert.equal(parsed.code, "5C", `"${word}" must not become part of the number`);
    assert.equal(parsed.name, "star ferry", `"${word}" must not become part of the name`);
    assert.equal(parsed.literal, plain.literal);
  }
  // The same question still answers when it is asked with the connector in it.
  assert.deepEqual(codes("5c to star ferry"), codes("5c star ferry"));
  assert.deepEqual(codes("5c via star ferry"), codes("5c star ferry"));
});

test("a route marker is a label on the number, not a place", () => {
  for (const query of [
    "No. 5C",
    "no 5C",
    "number 5C",
    "route 5C",
    "rte 5C",
    "line 5C",
    "5C bus",
    "5C號線",
  ]) {
    const parsed = parseRouteQuery(query);
    assert.equal(parsed.code, "5C", `"${query}" is still route 5C`);
    assert.equal(parsed.name, "", `"${query}" asks for no place`);
  }
  assert.deepEqual(codes("5C號線"), codes("5C"));
});

test("Chinese connectors glued to the place are peeled off it", () => {
  const cases = [
    "5C往尖沙咀",
    "往尖沙咀5C",
    "5C 往尖沙咀方向",
    "5C 往 尖沙咀 方向",
    "5C 途經 旺角",
    "5C 經旺角",
  ];
  for (const query of cases) {
    const parsed = parseRouteQuery(query);
    assert.equal(parsed.code, "5C", `"${query}" keeps its number`);
    assert.ok(
      !/往|經|方向|途/.test(parsed.name),
      `"${query}" leaves the connector out of the name`,
    );
  }
  assert.equal(parseRouteQuery("5C往尖沙咀").name, "尖沙咀");
  assert.equal(parseRouteQuery("往尖沙咀5C").name, "尖沙咀");
  assert.equal(parseRouteQuery("5C 往尖沙咀方向").name, "尖沙咀");

  // A company, a marker and a place in one Chinese run, and the answer is still the route.
  const citybus = parseRouteQuery("城巴10號線 去堅尼地城");
  assert.deepEqual(citybus.operators, ["CTB"]);
  assert.equal(citybus.code, "10");
  assert.equal(citybus.name, "堅尼地城");
  assert.deepEqual(codes("城巴10號線 去堅尼地城"), ["10"]);
});

test("a company typed without a space is still a company", () => {
  const glued: [string, string[]][] = [
    ["kmb5c", ["KMB"]],
    ["citybus5b", ["CTB"]],
    ["ctb5b", ["CTB"]],
    ["minibus69", ["GMB"]],
    ["九巴5C", ["KMB"]],
    ["城巴5B", ["CTB"]],
  ];
  for (const [query, operators] of glued) {
    const parsed = parseRouteQuery(query);
    assert.deepEqual(parsed.operators, operators, `"${query}" names its company`);
    assert.ok(parsed.code !== null, `"${query}" still carries a number`);
  }
  assert.deepEqual(codes("kmb5c"), ["5C", "5C"]);
  assert.equal(search("minibus69").length, 5, "every published 69 minibus");
  // A word that only starts like a company is left alone: "kmb" over a place is not a prefix.
  assert.equal(parseRouteQuery("kmb5c star ferry").name, "star ferry");
});

test("a minibus region named after the minibus word is still a region", () => {
  for (const query of ["gmb nt 69", "gmb 69 nt", "minibus nt 69", "香港島小巴69", "九龍小巴69"]) {
    const parsed = parseRouteQuery(query);
    assert.equal(parsed.code, "69", `"${query}" keeps its number`);
    assert.notEqual(parsed.region, null, `"${query}" names a region`);
    assert.equal(parsed.name, "", `"${query}" leaves no place behind`);
  }
  assert.deepEqual(
    search("gmb nt 69").map((hit) => hit.entry.origin.en),
    ["Sheung Shui"],
  );
  assert.deepEqual(codes("gmb 69 nt"), codes("NT GMB 69"));
  assert.deepEqual(
    search("gmb kowloon 69")
      .map((hit) => hit.entry.origin.en)
      .sort(),
    ["Kowloon City", "Laguna City"],
  );
  // Kowloon Bay is a place, not a region, and a region word without a number asks for nothing.
  assert.equal(parseRouteQuery("gmb kowloon bay").region, null);
  assert.equal(parseRouteQuery("gmb kowloon bay").name, "kowloon bay");
  assert.deepEqual(parseRouteQuery("gmb nt").name, "");
});

test("a Chinese place keeps the number that belongs to it", () => {
  const pier = parseRouteQuery("中環3號碼頭");
  assert.equal(pier.code, null, "the 3 is part of the pier's name, not a route");
  assert.equal(pier.name, "中環3號碼頭");
  assert.equal(pier.compactCode, "", "there is no number reading of a Chinese name");
  const hits = search("中環3號碼頭");
  assert.deepEqual(
    hits.map((hit) => hit.entry.code),
    ["12"],
  );
  assert.equal(hits[0]?.match, "name");

  // Numbers the reader did type apart are still numbers.
  assert.equal(parseRouteQuery("城巴 12 中環3號碼頭").code, "12");
  assert.deepEqual(codes("城巴12 中環3號碼頭"), ["12"]);
  // A number written onto the front of a place is a number: "城巴10堅尼地城".
  assert.equal(parseRouteQuery("城巴10堅尼地城").code, "10");
  assert.deepEqual(codes("城巴10堅尼地城"), ["10"]);
});

test("only the words that cannot belong to a terminus are dropped", () => {
  // Dropping "the" still leaves a place that can be found, and "to" leaves To Kwa Wan findable.
  assert.equal(parseRouteQuery("the peak").name, "peak");
  assert.equal(parseRouteQuery("to kwa wan").name, "kwa wan");
  // Words that a published terminus may contain are kept, so the place is not cut in half.
  assert.equal(
    parseRouteQuery("airport cargo and catering area").name,
    "airport cargo and catering area",
  );
  assert.ok(
    parseRouteQuery("ping yuen road near tsuen wan").name.includes("near"),
    'a terminus may say "near"; the search must not drop it',
  );
  // A name that ends in a marker keeps the marker when it carries no number.
  assert.equal(parseRouteQuery("循環線").name, "循環線");
  assert.equal(
    parseRouteQuery("屯門方向").name,
    "屯門",
    "a direction word names where the route goes",
  );
});
