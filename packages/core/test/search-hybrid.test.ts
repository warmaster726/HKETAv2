import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expandRouteRow } from "../src/catalogue.js";
import { scoreStopName, searchStops, searchRoutes, warmSearchIndex } from "../src/search.js";
import type { RouteEntry, StopInfo } from "../src/types.js";

const university = "Hong Kong University of Science and Technology";
const origin = { lat: 22.3, lng: 114.17 };
const stop = (id: string, en: string, tc = ""): StopInfo => ({
  operator: "KMB",
  stopId: id,
  name: { en, tc, sc: null },
  ...origin,
});
const route = (code: string, from: string, to: string): RouteEntry => ({
  operator: "NLB",
  code,
  direction: "O",
  routeId: Number(code),
  origin: { en: from, tc: "起點", sc: null },
  destination: { en: to, tc: "終點", sc: null },
});
const matches = (name: string, query: string) => Number.isFinite(scoreStopName(name, query));

for (const [name, queries] of [
  [
    "Central Ferry Piers",
    ["cen fp", "cenfp", "centralfp", "c ferry p", "cf piers", "central f p", "ＣＥＮ ＦＰ"],
  ],
  ["Tsim Sha Tsui", ["tsim st", "tsimst", "ts tsui", "t sha tsui", "tsim-s-t", "tsimsha t"]],
  [
    university,
    [
      "hong k uni",
      "h k univ",
      "hk uni",
      "hk un",
      "hkuni",
      "hkuniv",
      "hongk ust",
      "hongkust",
      "honkusci",
      "hk uni of sc and te",
    ],
  ],
] as const) {
  test(`mixed word fragments and initials find ${name}`, () => {
    for (const query of queries) assert.ok(matches(name, query), `${query} must match ${name}`);
  });
}

test("function words are optional in the query as well as in the published name", () => {
  for (const name of [university, "Hong Kong University Science Technology"]) {
    for (const query of ["the hk uni", "of the hk uni", "hong k uni of st"]) {
      assert.ok(matches(name, query), `${query} must match ${name}`);
      assert.equal(
        searchStops([stop("u", name)], query, origin).length,
        1,
        "the prepared-name mask must not reject function words omitted by the source",
      );
    }
  }
});

test("hybrid matching finds meaningful suffixes of a longer stop description", () => {
  assert.ok(matches("Salisbury Road near Tsim Sha Tsui Ferry Pier", "tsim st ferry p"));
  assert.ok(matches("Bus stop at Hong Kong University of Science and Technology", "hongkust"));
});

test("compact matching respects word order, word boundaries and distinct name words", () => {
  for (const query of ["hkust", "hkustat"]) {
    // The longer spelling can explicitly mean HKU + Station, but HKUST must not.
    assert.equal(matches("HKU Station", query), query === "hkustat");
  }
  for (const [name, query] of [
    ["Pok Fu Lam Road near HKU Station Exit C1", "hkust"],
    [university, "hhuni"],
    [university, "khuni"],
    ["Central Ferry Piers", "cenpf"],
    ["Central Ferry Piers", "cntrlfp"],
    ["Tsim Sha Tsui", "tsimstx"],
  ] as const)
    assert.equal(
      matches(name, query),
      false,
      `${query} is not an ordered boundary expansion of ${name}`,
    );
  assert.ok(matches("HKU Station", "hku st"), "an explicit space permits a two-letter word prefix");
});

test("literal and ordinary acronym matches outrank hybrid expansions", () => {
  const hybrid = scoreStopName("Central Ferry Piers", "cen fp");
  assert.ok(Number.isFinite(hybrid));
  assert.ok(scoreStopName("Cen FP", "cen fp") < hybrid, "exact literal first");
  assert.ok(scoreStopName("Cen FP Terminal", "cen fp") < hybrid, "literal prefix first");
  assert.ok(
    scoreStopName("Cedar Elm Nursery Ferry Piers", "cen fp") < hybrid,
    "ordinary initials before an expanded fragment",
  );
  assert.ok(
    hybrid < scoreStopName("Ferry Central Piers", "central ferry"),
    "ordered hybrids before the existing loose unordered fallback",
  );
});

test("stop search uses the same rule before and after warming its caches, without hiding other operators", () => {
  const stops = [
    stop("central", "Central Ferry Piers"),
    { ...stop("central-gmb", "Central Ferry Piers"), operator: "GMB" as const },
    stop("tst", "Tsim Sha Tsui"),
  ];
  const before = searchStops(stops, "cenfp", origin);
  warmSearchIndex(stops, []);
  const after = searchStops(stops, "cenfp", origin);
  assert.deepEqual(after, before);
  assert.equal(after.length, 2);
  assert.deepEqual(new Set(after.flatMap((hit) => hit.cluster.operators)), new Set(["KMB", "GMB"]));
});

test("route origins and destinations support the same hybrid spelling while code matches stay first", () => {
  const catalogue = [
    route("1", "Origin", university),
    route("2", university, "Destination"),
    route("3", "Other", "Elsewhere"),
  ];
  for (const query of ["hongkust", "hk uni", "hkuni"]) {
    assert.deepEqual(
      searchRoutes(catalogue, query).map((hit) => hit.entry.code),
      ["1", "2"],
    );
    assert.ok(searchRoutes(catalogue, query).every((hit) => hit.match === "name"));
  }
  const nameAsCode = { ...route("4", "Origin", "Elsewhere"), code: "HKUNI" };
  assert.equal(searchRoutes([...catalogue, nameAsCode], "hkuni")[0]?.match, "code");
  assert.equal(searchRoutes([...catalogue, nameAsCode], "hkuni")[0]?.entry.code, "HKUNI");
});

test("Chinese, punctuation, plural folding and numerical route searches retain their established behaviour", () => {
  const stops = [
    stop("c", "Central Ferry Piers", "中環碼頭"),
    stop("g", "Holford Garden", "海福花園"),
  ];
  assert.equal(searchStops(stops, "中環", origin)[0]?.cluster.poles[0]?.stopId, "c");
  assert.equal(searchStops(stops, "holford gardens", origin)[0]?.cluster.poles[0]?.stopId, "g");
  assert.ok(matches("H.K.U.S.T.", "hkust"));
  assert.equal(searchStops(stops, "   ", origin).length, 0);
  const routes = [route("5", "Origin", "Other"), { ...route("6", "Origin", "Other"), code: "5C" }];
  assert.deepEqual(
    searchRoutes(routes, "5").map((hit) => hit.entry.code),
    ["5", "5C"],
  );
});

test("real shipped names and route endpoints are reachable by mixed abbreviations", () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../../data/stops.index.json", import.meta.url), "utf8"),
  );
  const stops: StopInfo[] = raw.stops.map((s: any) => ({
    operator: s.o,
    stopId: s.id,
    name: { en: s.n[0], tc: s.n[1], sc: s.n[2] },
    lat: s.lat,
    lng: s.lng,
  }));
  const catalogue: RouteEntry[] = JSON.parse(
    readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
  ).routes.map(expandRouteRow);
  for (const [query, expected] of [
    ["cenfp", /central ferry/i],
    ["tsimst", /tsim sha tsui/i],
    ["hongkust", /hong kong university of science/i],
  ]) {
    const hits = searchStops(stops, query as string, origin, 30);
    assert.ok(
      hits.some((hit) => (expected as RegExp).test(hit.matchedText)),
      `${query} must reach the published stop name`,
    );
  }
  assert.ok(
    searchRoutes(catalogue, "hongkust", 30).some((hit) =>
      /hong kong university of science/i.test(hit.entry.origin.en + " " + hit.entry.destination.en),
    ),
  );
});

test("ambiguous repeated-word prefixes remain bounded without materializing abbreviation combinations", () => {
  // A memoized state graph, not 2^N candidate strings; a failed suffix must terminate.
  const name = Array.from({ length: 30 }, () => "Abacus").join(" ");
  assert.equal(matches(name, "aba".repeat(15) + "bc"), false);
});

test("all word/initial/three-letter-prefix combinations survive arbitrary query-token grouping", () => {
  const words = ["Alpha", "Beta", "Gamma", "Delta"];
  const source = words.join(" ");
  const expand = (parts: string[], index: number) => {
    if (index === words.length) {
      for (let spaces = 0; spaces < 8; spaces++) {
        let query = parts[0]!;
        for (let i = 1; i < parts.length; i++)
          query += ((spaces >> (i - 1)) & 1 ? " " : "") + parts[i];
        assert.ok(matches(source, query), `${query} must expand to ${source}`);
      }
      return;
    }
    const word = words[index]!.toLowerCase();
    for (const part of [word[0]!, word.slice(0, 3), word]) expand([...parts, part], index + 1);
  };
  expand([], 0);
});
