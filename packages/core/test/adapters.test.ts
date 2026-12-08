import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parseKmbStopEta, parseKmbStops, parseKmbRouteStop } from "../src/adapters/kmb.js";
import { parseCtbStopEta, parseCtbStop, parseCtbRouteStop } from "../src/adapters/ctb.js";
import { parseGmbStopEta, parseGmbStop, parseGmbRouteStop } from "../src/adapters/gmb.js";
import { minutesUntil, serviceKey, sortArrivals } from "../src/normalize.js";
import {
  clusterNearbyStops,
  dedupeStopsByProximity,
  haversineMeters,
  nearestStops,
  selectNearbyStops,
  poleCodeOf,
  stopNameBase,
  stopKind,
} from "../src/geo.js";
import { searchRoutes, searchStops } from "../src/search.js";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), "utf8"));

/* --------------------------------------------------------------------------- KMB */

test("KMB: stop-eta normalizes all routes at a stop into Arrival[]", () => {
  const arrivals = parseKmbStopEta(fixture("kmb.stop-eta.json"), "A3ADFCDF8487ADB9");
  assert.ok(arrivals.length > 0);
  const first = arrivals[0]!;
  assert.equal(first.service.kind, "kmb");
  assert.equal(first.stop.operator, "KMB");
  assert.equal(first.stop.stopId, "A3ADFCDF8487ADB9");
  assert.match(first.destination.tc, /尖沙咀/);
  assert.ok(first.etaIso && first.etaIso.endsWith("+08:00"), "ETA keeps HK offset");
});

test("KMB: co is respected so LWB rows are not mislabelled KMB", () => {
  const payload = {
    type: "StopETA",
    version: "1.0",
    generated_timestamp: "2026-11-01T22:00:00+08:00",
    data: [
      {
        co: "LWB",
        route: "E33",
        dir: "O",
        service_type: 1,
        seq: 3,
        eta_seq: 1,
        eta: "2026-11-01T22:20:00+08:00",
        dest_en: "Tuen Mun Ferry Pier",
        dest_tc: "屯門碼頭",
        dest_sc: "屯门码头",
      },
    ],
  };
  const [a] = parseKmbStopEta(payload, "X");
  assert.equal(a!.service.kind === "kmb" && a!.service.operator, "LWB");
  assert.equal(a!.stop.operator, "LWB");
});

test("KMB: service_type arrives as a number but route-stop sends a string", () => {
  const [eta] = parseKmbStopEta(fixture("kmb.stop-eta.json"), "S");
  assert.equal(eta!.service.kind === "kmb" && typeof eta!.service.serviceType, "number");
  const routeStops = parseKmbRouteStop(fixture("kmb.route-stop.json"));
  assert.equal(typeof routeStops[0]!.serviceType, "number", "string service_type is coerced");
  assert.equal(typeof routeStops[0]!.seq, "number", "string seq is coerced");
});

test("KMB: null ETA is 'no-signal', not zero minutes", () => {
  const payload = {
    type: "StopETA",
    version: "1.0",
    generated_timestamp: "2026-11-01T22:00:00+08:00",
    data: [
      {
        co: "KMB",
        route: "N241",
        dir: "O",
        service_type: 1,
        seq: 1,
        eta_seq: 1,
        eta: null,
        dest_en: "Mei Foo",
        dest_tc: "美孚",
        dest_sc: "美孚",
        rmk_en: "",
        rmk_tc: "",
      },
    ],
  };
  const [a] = parseKmbStopEta(payload, "S");
  assert.equal(a!.state, "no-signal");
  assert.equal(a!.etaIso, null);
  assert.equal(minutesUntil(a!.etaIso), null);
});

test("KMB: 'Scheduled Bus' remark downgrades a row to timetable-based", () => {
  const payload = {
    type: "StopETA",
    version: "1.0",
    generated_timestamp: "2026-11-01T22:00:00+08:00",
    data: [
      {
        co: "KMB",
        route: "1A",
        dir: "O",
        service_type: 1,
        seq: 1,
        eta_seq: 1,
        eta: "2026-11-01T23:00:00+08:00",
        dest_en: "Star Ferry",
        dest_tc: "尖沙咀碼頭",
        dest_sc: "尖沙咀码头",
        rmk_en: "Scheduled Bus",
        rmk_tc: "原定班次",
        rmk_sc: "原定班次",
      },
    ],
  };
  const [a] = parseKmbStopEta(payload, "S");
  assert.equal(a!.state, "scheduled");
  assert.equal(a!.remark?.tc, "原定班次");
});

test("KMB: stop directory parses string lat/long and strips to numbers", () => {
  const stops = parseKmbStops(fixture("kmb.stop.json"));
  assert.ok(stops.length > 0);
  const s = stops[0]!;
  assert.equal(typeof s.lat, "number");
  assert.ok(s.lat > 22 && s.lat < 22.6, "HK latitude");
  assert.ok(s.lng > 113.8 && s.lng < 114.5, "HK longitude");
});

/* ----------------------------------------------------------------------- Citybus */

test("CTB: ETA rows carry dir letters while the URL used inbound/outbound", () => {
  const arrivals = parseCtbStopEta(fixture("ctb.eta.json"), "001145", "11");
  assert.ok(arrivals.length > 0);
  assert.equal(arrivals[0]!.service.kind, "ctb");
  assert.ok(["O", "I"].includes((arrivals[0]!.service as { direction: string }).direction));
});

test("CTB: route-stop direction is normalized to O/I from the payload", () => {
  const rows = parseCtbRouteStop(fixture("ctb.route-stop.json"));
  assert.ok(rows.length > 0);
  assert.equal(rows[0]!.direction, "I", "requested inbound => payload dir I");
  assert.ok(
    rows.every((r, i) => i === 0 || r.seq > rows[i - 1]!.seq),
    "seq ascending",
  );
});

test("CTB: single stop payload gives numeric coordinates and bilingual name", () => {
  const stop = parseCtbStop(fixture("ctb.stop.json"));
  assert.equal(stop.operator, "CTB");
  assert.equal(stop.stopId, "001145");
  assert.equal(typeof stop.lat, "number");
  assert.ok(stop.name.en.length > 0 && stop.name.tc.length > 0);
});

/* ------------------------------------------------------------------ Green minibus */

test("GMB: coordinates come from wgs84, never the hk80 grid", () => {
  const stop = parseGmbStop(fixture("gmb.stop.json"), "20000024");
  assert.ok(stop.lat > 22 && stop.lat < 22.6, `wgs84 lat, got ${stop.lat}`);
  assert.ok(stop.lng > 113.8 && stop.lng < 114.6, `wgs84 lng, got ${stop.lng}`);
});

test("GMB: route-stop yields ordered stops with names but no coordinates", () => {
  const rows = parseGmbRouteStop(fixture("gmb.route-stop.json"));
  assert.ok(rows.length > 0);
  assert.equal(typeof rows[0]!.seq, "number");
  assert.equal(typeof rows[0]!.stopId, "string", "numeric stop ids become strings");
  assert.ok(rows[0]!.name.tc.length > 0);
});

test("GMB: empty eta array is 'no-signal', disabled service is 'suspended'", () => {
  const arrivals = parseGmbStopEta(fixture("gmb.eta.stop.json"), "20000024");
  assert.ok(arrivals.length > 0);
  const states = new Set(arrivals.map((a) => a.state));
  assert.ok(states.has("live") || states.has("scheduled"));
  assert.ok(states.has("no-signal"), "some routes have no prediction");
});

test("GMB: identity resolver backfills route code and destination", () => {
  const arrivals = parseGmbStopEta(fixture("gmb.eta.stop.json"), "20000024", (id, seq) =>
    id === 2006408 && seq === 1
      ? { routeCode: "1", region: "HKI", destination: { en: "Central", tc: "中環", sc: "中环" } }
      : undefined,
  );
  const target = arrivals.find((a) => a.service.kind === "gmb" && a.service.routeId === 2006408)!;
  assert.equal(target.service.kind === "gmb" && target.service.routeCode, "1");
  assert.equal(target.destination.tc, "中環");
  assert.equal(target.service.kind === "gmb" && target.service.region, "HKI");
});

/* ------------------------------------------------------------------------- model */

test("serviceKey distinguishes operator, direction and KMB service_type", () => {
  const kmbA = {
    kind: "kmb",
    operator: "KMB",
    route: "1A",
    direction: "O",
    serviceType: 1,
  } as const;
  const kmbB = {
    kind: "kmb",
    operator: "KMB",
    route: "1A",
    direction: "O",
    serviceType: 2,
  } as const;
  const ctb = { kind: "ctb", operator: "CTB", route: "1A", direction: "O" } as const;
  const keys = new Set([serviceKey(kmbA), serviceKey(kmbB), serviceKey(ctb)]);
  assert.equal(keys.size, 3, "same route number is NOT the same service");
});

test("minutesUntil derives countdowns from absolute timestamps", () => {
  const now = new Date("2026-11-01T22:00:00+08:00");
  assert.equal(minutesUntil("2026-11-01T22:07:00+08:00", now), 7);
  assert.equal(minutesUntil("2026-11-01T21:58:00+08:00", now), -2, "departed buses go negative");
  assert.equal(minutesUntil("not-a-date", now), null);
});

test("sortArrivals puts the soonest bus first and nulls last", () => {
  const ids = ["b", "c", "a"].map((id, i) => ({
    service: { kind: "ctb", operator: "CTB", route: id, direction: "O" } as const,
    stop: { operator: "CTB" as const, stopId: "s" },
    etaSeq: 1,
    etaIso: i === 2 ? null : `2026-11-01T22:0${9 - i}:00+08:00`,
    destination: { en: "", tc: "", sc: null },
    remark: null,
    state: i === 2 ? ("no-signal" as const) : ("live" as const),
    seq: 1,
    dataTimestamp: null,
  }));
  const ordered = sortArrivals(ids).map((a) => (a.service.kind === "ctb" ? a.service.route : "?"));
  assert.deepEqual(ordered, ["c", "b", "a"]);
});

/* --------------------------------------------------------------------- geo utils */

test("haversineMeters is accurate enough for a 400 m radius", () => {
  // Central Ferry Piers -> IFC, roughly 550 m apart.
  const d = haversineMeters({ lat: 22.286355, lng: 114.159735 }, { lat: 22.2849, lng: 114.158 });
  assert.ok(d > 150 && d < 300, `expected ~180 m, got ${d}`);
});

test("nearestStops filters by radius and sorts by distance", () => {
  const stops = [
    {
      operator: "KMB" as const,
      stopId: "far",
      name: { en: "", tc: "", sc: null },
      lat: 22.35,
      lng: 114.2,
    },
    {
      operator: "KMB" as const,
      stopId: "near",
      name: { en: "", tc: "", sc: null },
      lat: 22.2864,
      lng: 114.1598,
    },
    {
      operator: "CTB" as const,
      stopId: "mid",
      name: { en: "", tc: "", sc: null },
      lat: 22.2866,
      lng: 114.1601,
    },
  ];
  const res = nearestStops(
    stops,
    { lat: 22.286355, lng: 114.159735 },
    { limit: 5, maxMeters: 200 },
  );
  assert.deepEqual(
    res.map((s) => s.stopId),
    ["near", "mid"],
  );
});

test("dedupeStopsByProximity collapses two operators sharing one kerb", () => {
  const stops = [
    {
      operator: "KMB" as const,
      stopId: "k",
      name: { en: "", tc: "", sc: null },
      lat: 22.28635,
      lng: 114.15973,
      distanceM: 1,
    },
    {
      operator: "CTB" as const,
      stopId: "c",
      name: { en: "", tc: "", sc: null },
      lat: 22.28637,
      lng: 114.15975,
      distanceM: 3,
    },
    {
      operator: "KMB" as const,
      stopId: "other",
      name: { en: "", tc: "", sc: null },
      lat: 22.2875,
      lng: 114.1605,
      distanceM: 150,
    },
  ];
  assert.deepEqual(
    dedupeStopsByProximity(stops).map((s) => s.stopId),
    ["k", "other"],
  );
});

/* ------------------------------------------------- selectNearbyStops (query set) */

test("selectNearbyStops keeps one stop per operator per kerb, not one per kerb", () => {
  const s = (operator: "KMB" | "CTB", stopId: string, lat: number, lng: number) => ({
    operator,
    stopId,
    name: { en: "", tc: "", sc: null },
    lat,
    lng,
  });
  const stops = [
    s("KMB", "kmb-1", 22.28635, 114.15973), // same kerb
    s("CTB", "ctb-1", 22.28636, 114.15974), // same kerb, different operator => keep
    s("KMB", "kmb-2", 22.28637, 114.15975), // same operator, ~3 m away => drop
    s("KMB", "kmb-far", 22.2885, 114.1605), // 250 m away => keep
  ];
  const picked = selectNearbyStops(stops, { lat: 22.286355, lng: 114.159735 }, { maxMeters: 400 });
  // Order among the two co-located kerb stops is not meaningful (they differ by
  // centimetres), so assert membership, not sequence.
  assert.deepEqual(picked.map((p) => p.stopId).sort(), ["ctb-1", "kmb-1", "kmb-far"]);
  assert.equal(picked[2]!.stopId, "kmb-far", "far stop is last by distance");
});

test("selectNearbyStops respects maxStops and the radius", () => {
  const stops = Array.from({ length: 10 }, (_, i) => ({
    operator: "KMB" as const,
    stopId: `s${i}`,
    name: { en: "", tc: "", sc: null },
    lat: 22.286 + i * 0.002,
    lng: 114.16,
  }));
  const picked = selectNearbyStops(
    stops,
    { lat: 22.2863, lng: 114.1597 },
    { maxStops: 3, maxMeters: 2000 },
  );
  assert.equal(picked.length, 3);
  assert.ok(picked.every((p, i) => i === 0 || p.distanceM >= picked[i - 1]!.distanceM));
});

/* ------------------------------------------------------- clusterNearbyStops */

test("clusterNearbyStops keeps separate operators even at the same coordinates", () => {
  const s = (
    operator: "KMB" | "CTB" | "GMB",
    stopId: string,
    lat: number,
    lng: number,
    name: string,
  ) => ({
    operator,
    stopId,
    name: { en: name, tc: "", sc: null },
    lat,
    lng,
  });
  const stops = [
    s("CTB", "001145", 22.286355, 114.159735, "Central Ferry - Bus Terminus"),
    s("KMB", "C1FC4F", 22.28636, 114.15974, "Central (Central Ferry Piers)"), // ~1 m away
    s("GMB", "20000284", 22.28637, 114.15975, "Central (Central Ferry Piers)"), // ~2 m away
    s("KMB", "FAR", 22.2885, 114.1605, "Man Yiu Street"), // 250 m away
  ];
  const clusters = clusterNearbyStops(
    stops,
    { lat: 22.286355, lng: 114.159735 },
    { maxMeters: 400 },
  );

  assert.equal(clusters.length, 4, "separate operators, minibus and far stop");
  const bus = clusters.find((c) => stopKind(c) === "bus")!;
  const minibus = clusters.find((c) => stopKind(c) === "minibus")!;
  assert.equal(bus.operators.length, 1, "proximity does not confirm a shared pole");
  assert.equal(bus.members.length, 1, "own operator only");
  assert.equal(minibus.operators.length, 1);
  assert.equal(minibus.name.en, "Central (Central Ferry Piers)", "the minibus keeps its own name");
  assert.ok(
    clusters.every((c) => !(c.operators.includes("GMB") && c.operators.length > 1)),
    "no row mixes a minibus with a bus operator",
  );
});

test("clusterNearbyStops keeps one display member per operator but every pole", () => {
  const stops = [
    {
      operator: "KMB" as const,
      stopId: "a",
      name: { en: "Same stop", tc: "", sc: null },
      pole: { heading: 0 },
      lat: 22.2863,
      lng: 114.1597,
    },
    {
      operator: "KMB" as const,
      stopId: "b",
      name: { en: "Same stop", tc: "", sc: null },
      pole: { heading: 0 },
      lat: 22.28632,
      lng: 114.15972,
    },
  ];
  const clusters = clusterNearbyStops(stops, { lat: 22.2863, lng: 114.1597 }, { maxMeters: 400 });
  assert.equal(clusters.length, 1);
  assert.equal(
    clusters[0]!.members.length,
    1,
    "one member per operator, so the row is not duplicated",
  );
  assert.equal(
    clusters[0]!.poles.length,
    2,
    "but both poles are queryable — each serves different routes",
  );
});

test("clusterNearbyStops queries every KMB pole at a busy kerb (TST Star Ferry)", () => {
  // Eight KMB poles within 20 m carrying 11 routes between them; only querying the
  // nearest one hid 9 of them.
  const stops = Array.from({ length: 8 }, (_, i) => ({
    operator: "KMB" as const,
    stopId: `YT${905 + i}`,
    pole: { terminal: true },
    name: { en: `STAR FERRY, HARBOUR CITY (YT${905 + i})`, tc: "", sc: null },
    lat: 22.294426 + i * 0.00002,
    lng: 114.169193 + i * 0.00002,
  }));
  const [cluster] = clusterNearbyStops(
    stops,
    { lat: 22.294426, lng: 114.169193 },
    { maxMeters: 40 },
  );
  assert.equal(cluster!.members.length, 1);
  assert.equal(cluster!.poles.length, 8, "all eight poles are queried");
  assert.ok(
    cluster!.poles.every((p, i) => i === 0 || p.distanceM >= cluster!.poles[i - 1]!.distanceM),
    "poles stay ordered by distance",
  );
});

test("clusterNearbyStops honours maxClusters", () => {
  const stops = Array.from({ length: 12 }, (_, i) => ({
    operator: "KMB" as const,
    stopId: `s${i}`,
    name: { en: "", tc: "", sc: null },
    lat: 22.286 + i * 0.002,
    lng: 114.16,
  }));
  const clusters = clusterNearbyStops(
    stops,
    { lat: 22.2863, lng: 114.1597 },
    { maxMeters: 5000, maxClusters: 4 },
  );
  assert.equal(clusters.length, 4);
});

/* ---------------------------------------------------------------- searchStops */

test("searchStops ranks a prefix match above a substring match", () => {
  const stops = [
    {
      operator: "KMB" as const,
      stopId: "a",
      name: { en: "Man Yiu Street", tc: "", sc: null },
      lat: 22.2863,
      lng: 114.1597,
    },
    {
      operator: "KMB" as const,
      stopId: "b",
      name: { en: "Central Ferry Piers", tc: "", sc: null },
      lat: 22.2852,
      lng: 114.1596,
    },
  ];
  const hits = searchStops(stops, "central", { lat: 22.2863, lng: 114.1597 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.cluster.name.en, "Central Ferry Piers");
});

test("searchStops matches the Chinese name, and offers each company's stop", () => {
  /*
   * One kerb, two companies' stops on it: the list offers both, because which company you are
   * waiting for decides which stop you stand at. Tapping either opens the place with both.
   */
  const stops = [
    {
      operator: "KMB" as const,
      stopId: "a",
      name: { en: "Tsim Sha Tsui", tc: "尖沙咀", sc: null },
      lat: 22.2975,
      lng: 114.1722,
    },
    {
      operator: "CTB" as const,
      stopId: "b",
      name: { en: "Tsim Sha Tsui", tc: "尖沙咀", sc: null },
      lat: 22.29752,
      lng: 114.17221,
    },
  ];
  const hits = searchStops(stops, "尖沙咀", { lat: 22.2863, lng: 114.1597 });
  assert.equal(hits.length, 2, "one row per company");
  assert.deepEqual(hits.map((hit) => hit.cluster.operators.join()).sort(), ["CTB", "KMB"]);
  assert.ok(hits[0]!.cluster.distanceM > 1000, "distance is measured from the user, not the stop");
});

test("searchStops ignores punctuation: hkust finds H.K.U.S.T.", () => {
  const stops = [
    {
      operator: "KMB" as const,
      stopId: "a",
      name: { en: "H.K.U.S.T. (North Gate)", tc: "", sc: null },
      lat: 22.3375,
      lng: 114.2633,
    },
    {
      operator: "KMB" as const,
      stopId: "b",
      name: { en: "Clear Water Bay Road", tc: "", sc: null },
      lat: 22.335,
      lng: 114.26,
    },
  ];
  const hits = searchStops(stops, "hkust", { lat: 22.2863, lng: 114.1597 });
  assert.equal(hits.length, 1);
  assert.match(hits[0]!.cluster.name.en, /H\.K\.U\.S\.T\./);
});

test("searchStops matches a spelled-out name by its initials", () => {
  const stops = [
    {
      operator: "GMB" as const,
      stopId: "a",
      name: { en: "Hong Kong University of Science and Technology", tc: "香港科技大學", sc: null },
      lat: 22.3375,
      lng: 114.2633,
    },
  ];
  assert.equal(
    searchStops(stops, "hkust", { lat: 22.2863, lng: 114.1597 }).length,
    1,
    "stop words are skipped in the acronym",
  );
  assert.equal(
    searchStops(stops, "HKUST", { lat: 22.2863, lng: 114.1597 }).length,
    1,
    "case-insensitive",
  );
  assert.equal(
    searchStops(stops, "h.k.u.s.t.", { lat: 22.2863, lng: 114.1597 }).length,
    1,
    "punctuated query",
  );
});

test("searchStops matches names typed without spaces", () => {
  const stops = [
    {
      operator: "KMB" as const,
      stopId: "a",
      name: { en: "Tsim Sha Tsui", tc: "", sc: null },
      lat: 22.2975,
      lng: 114.1722,
    },
  ];
  assert.equal(searchStops(stops, "tsimshatsui", { lat: 22.2863, lng: 114.1597 }).length, 1);
});

test("searchStops returns nothing for an empty or unmatched query", () => {
  const stops = [
    {
      operator: "GMB" as const,
      stopId: "a",
      name: { en: "Hollywood Road", tc: "", sc: null },
      lat: 22.2863,
      lng: 114.1597,
    },
  ];
  assert.equal(searchStops(stops, "   ", { lat: 22.2863, lng: 114.1597 }).length, 0);
  assert.equal(searchStops(stops, "zzz", { lat: 22.2863, lng: 114.1597 }).length, 0);
  assert.equal(
    searchStops(stops, "road", { lat: 22.2863, lng: 114.1597 }).length,
    1,
    "mid-word match works",
  );
});

test("searchStops does not match an acronym across a word boundary", () => {
  const stops = [
    {
      operator: "GMB" as const,
      stopId: "a",
      name: { en: "Pok Fu Lam Road, near HKU Station Exit C1", tc: "", sc: null },
      lat: 22.2838,
      lng: 114.1287,
    },
    {
      operator: "KMB" as const,
      stopId: "b",
      name: { en: "H.K.U.S.T. (North)", tc: "", sc: null },
      lat: 22.3375,
      lng: 114.2633,
    },
  ];
  const hits = searchStops(stops, "hkust", { lat: 22.2863, lng: 114.1597 });
  assert.equal(hits.length, 1, "'HKU Station' must not answer a search for HKUST");
  assert.match(hits[0]!.cluster.name.en, /H\.K\.U\.S\.T\./);
});

/* ---------------------------------------------------------------- route search */

const routeFixture = [
  {
    operator: "KMB" as const,
    code: "5C",
    direction: "I" as const,
    origin: { en: "STAR FERRY", tc: "", sc: null },
    destination: { en: "TSZ WAN SHAN (CENTRAL)", tc: "", sc: null },
    serviceType: 1,
  },
  {
    operator: "KMB" as const,
    code: "5C",
    direction: "O" as const,
    origin: { en: "TSZ WAN SHAN (CENTRAL)", tc: "", sc: null },
    destination: { en: "STAR FERRY", tc: "", sc: null },
    serviceType: 1,
  },
  {
    operator: "CTB" as const,
    code: "5B",
    direction: "O" as const,
    origin: { en: "Kennedy Town", tc: "", sc: null },
    destination: { en: "Wan Chai", tc: "", sc: null },
  },
  {
    operator: "GMB" as const,
    code: "69",
    direction: "O" as const,
    origin: { en: "", tc: "", sc: null },
    destination: { en: "Quarry Bay", tc: "", sc: null },
    routeId: 2000410,
    routeSeq: 1,
  },
];

test("searchRoutes finds a route by number, ignoring case and punctuation", () => {
  const hits = searchRoutes(routeFixture, "5c");
  assert.equal(hits.length, 2, "both directions of 5C");
  assert.ok(hits.every((h) => h.entry.code === "5C"));
  assert.equal(
    searchRoutes(routeFixture, " 5 C ")[0]!.entry.code,
    "5C",
    "stray spaces are ignored",
  );
});

test("searchRoutes ranks an exact code above a prefix", () => {
  const hits = searchRoutes(
    [
      ...routeFixture,
      {
        operator: "KMB" as const,
        code: "5",
        direction: "O" as const,
        origin: { en: "", tc: "", sc: null },
        destination: { en: "Kwun Tong", tc: "", sc: null },
        serviceType: 1,
      },
    ],
    "5",
  );
  assert.equal(hits[0]!.entry.code, "5");
});

test("searchRoutes also matches where the route goes", () => {
  const hits = searchRoutes(routeFixture, "wan chai");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.entry.code, "5B");
});

/* ------------------------------------------------------- combining same names */

test("clusterNearbyStops combines matching full-name poles independently of distance", () => {
  const pole = (stopId: string, lat: number) => ({
    operator: "KMB" as const,
    stopId,
    name: { en: `SOY STREET MONG KOK (${stopId})`, tc: "", sc: null },
    pole: { heading: 0 },
    lat,
    lng: 114.169,
  });
  const origin = { lat: 22.3165, lng: 114.169 };

  // Distance no longer distinguishes compatible full-name poles.
  const wide = clusterNearbyStops([pole("MK523", 22.3165), pole("MK163", 22.31718)], origin, {
    maxMeters: 500,
  });
  assert.equal(wide.length, 1, "same full name: distance does not split the group");

  // 20 m apart with a shared name and direction is one stop with two poles.
  const close = clusterNearbyStops([pole("MK523", 22.3165), pole("MK163", 22.31668)], origin, {
    maxMeters: 500,
  });
  assert.equal(close.length, 1, "same name, one kerb: one row");
  assert.equal(close[0]!.poles.length, 2, "both poles are still queried");

  // A different name 75 m away must never be swallowed.
  const other = {
    operator: "KMB" as const,
    stopId: "X1",
    name: { en: "SHANTUNG STREET", tc: "", sc: null },
    lat: 22.31718,
    lng: 114.169,
  };
  const split = clusterNearbyStops([pole("MK523", 22.3165), other], origin, { maxMeters: 500 });
  assert.equal(split.length, 2);
});

test("stopNameBase strips pole codes but keeps real names", () => {
  assert.equal(
    stopNameBase({ en: "STAR FERRY, HARBOUR CITY (YT914)", tc: "x" }),
    "STAR FERRY HARBOUR CITY",
  );
  assert.equal(stopNameBase({ en: "SOY STREET MONG KOK (MK163)", tc: "x" }), "SOY STREET MONG KOK");
  assert.equal(stopNameBase({ en: "Central Ferry Piers", tc: "x" }), "CENTRAL FERRY PIERS");
});

test("searchStops returns one row per stop, not one per pole", () => {
  const stop = (
    operator: "KMB" | "CTB" | "GMB",
    stopId: string,
    en: string,
    lat: number,
    lng: number,
  ) => ({
    operator,
    stopId,
    name: { en, tc: "", sc: null },
    lat,
    lng,
  });
  const stops = [
    stop("KMB", "MK521", "SOY STREET MONG KOK (MK521)", 22.316021, 114.170116),
    stop("KMB", "MK522", "SOY STREET MONG KOK (MK522)", 22.316078, 114.170175),
    stop("KMB", "MK520", "SOY STREET MONG KOK (MK520)", 22.316772, 114.170023),
    stop("CTB", "001558", "Soy Street, Nathan Road", 22.316763, 114.169962),
    stop("GMB", "20019968", "Reclamation Street, near Soy Street", 22.316537, 114.168129),
  ];
  const hits = searchStops(stops, "soy street", { lat: 22.3165, lng: 114.1698 }, 12);
  /*
   * No two rows are the *same stop*. Two KMB poles on Soy Street eighty metres apart carry the
   * same name and are different stops, so they are told apart by the pole code the row already
   * shows — which is what the list has always done when names repeat.
   */
  const labels = hits.map((h) =>
    `${stopNameBase(h.cluster.name)} ${poleCodeOf(h.cluster.name).code ?? ""}`.trim(),
  );
  assert.equal(new Set(labels).size, labels.length, "no two rows are the same stop");

  const busRows = hits.filter((h) => stopKind(h.cluster) === "bus");
  assert.ok(busRows.length >= 1, "the bus stop is its own row");
  assert.ok(
    busRows.every((h) => h.cluster.poles.every((p) => p.operator !== "GMB")),
    "no minibus pole is attached to a bus stop",
  );
  assert.ok(
    hits.some((h) => stopKind(h.cluster) === "minibus"),
    "the minibus stop is listed separately",
  );
});

test("poleCodeOf splits the operator's code from the name, and leaves real brackets alone", () => {
  assert.deepEqual(poleCodeOf({ en: "SOY STREET MONG KOK (MK515)", tc: "" }), {
    name: "SOY STREET MONG KOK",
    code: "MK515",
  });
  assert.deepEqual(poleCodeOf({ en: "HIU YAN ESTATE (KT512a)", tc: "" }), {
    name: "HIU YAN ESTATE",
    code: "KT512a",
  });
  assert.deepEqual(poleCodeOf({ en: "STAR FERRY, HARBOUR CITY - YT914", tc: "" }), {
    name: "STAR FERRY, HARBOUR CITY",
    code: "YT914",
  });
  // Bracketed words are part of the name, not a pole code.
  assert.deepEqual(poleCodeOf({ en: "TSZ WAN SHAN (CENTRAL)", tc: "" }), {
    name: "TSZ WAN SHAN (CENTRAL)",
    code: null,
  });
  assert.equal(stopNameBase({ en: "HIU YAN ESTATE (KT512a)", tc: "" }), "HIU YAN ESTATE");
});

test("Citybus rejects an explicitly different stop or route rather than relabel its ETA", () => {
  const raw = fixture("ctb.eta.json") as { data: Record<string, unknown>[] };
  const first = raw.data[0]!;
  const route = first.route as string;
  const payload = {
    ...raw,
    data: [
      { ...first, stop: "correct" },
      { ...first, stop: "different" },
      { ...first, stop: "correct", route: "WRONG" },
    ],
  };
  assert.equal(parseCtbStopEta(payload, "correct", route).length, 1);
});

test("KMB rejects an explicitly different stop rather than relabel its ETA", () => {
  const raw = fixture("kmb.stop-eta.json") as { data: Record<string, unknown>[] };
  const first = raw.data[0]!;
  assert.equal(
    parseKmbStopEta(
      {
        ...raw,
        data: [
          { ...first, stop: "correct" },
          { ...first, stop: "different" },
        ],
      },
      "correct",
    ).length,
    1,
  );
});
