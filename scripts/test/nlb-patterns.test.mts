import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nlbPatternMetadata, nlbPageData, nlbOptionalStops } from "../lib/nlb-patterns.mts";
import { buildNlbIndex, decorateNlbJourneys, nlbRouteRows } from "../lib/nlb-index.mts";

test("NLB page decoding reads route data without executing embedded scripts", () => {
  const data = [
    ["ShallowReactive", 1],
    { data: 2 },
    ["ShallowReactive", 3],
    { routes: 4 },
    { data: 5 },
    [6],
    { routeId: 7 },
    "1",
  ];
  const html = `<script id="__NUXT_DATA__">${JSON.stringify(data)}</script><script>throw Error('never execute')</script>`;
  assert.equal(nlbPageData(html).routes.data[0].routeId, "1");
  assert.throws(() => nlbPageData("missing"), /no embedded route data/);
});

const call = (label: string, websiteId: string, nativeId: string, partialService = false) => ({
  web: {
    id: websiteId,
    name: { en: `Stop ${label}`, tc: `${label}站` },
    latitude: "22.3" as string | undefined,
    longitude: "114.1" as string | undefined,
    partialService: partialService as boolean | undefined,
  },
  api: {
    stopId: nativeId as string | undefined,
    stopName_e: `Stop ${label}`,
    stopName_c: `${label}站`,
    latitude: "22.3" as string | undefined,
    longitude: "114.1" as string | undefined,
  },
});
const calls = [call("A", "website-A", "native-1", true), call("B", "website-B", "native-2")];
const detail = () => ({
  routeId: "test",
  stops: structuredClone(calls.map((c) => c.web)),
  timetableHtml: undefined as { en: string; tc: string } | undefined,
});
const api = () => structuredClone(calls.map((c) => c.api));

test("timetable footnotes survive with printed markers and Chinese, without copying timetable cells", () => {
  const metadata = nlbPatternMetadata(
    {
      ...detail(),
      timetableHtml: {
        en: "<p>Daily</p><table><tr><td>10:00</td><td>T</td></tr></table><p>T via Old Town</p>",
        tc: "<p>每日</p><table><tr><td>10:00</td><td>T</td></tr></table><p>T 經舊墟</p>",
      },
    },
    {},
    api(),
  );
  assert.deepEqual(metadata.patterns, [{ note: "T via Old Town", noteTc: "T 經舊墟" }]);
  assert.deepEqual(metadata.optionalStops, ["native-1"]);
  assert.equal(metadata.specialDeparture, false);
});

test("all published journeys have a source; explicit special departures beat route length", () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../data/stops.index.json", import.meta.url), "utf8"),
  ) as {
    nlbJourneys: Array<{
      routeId: number;
      variant?: number;
      specialDeparture?: boolean;
      stops: string[];
      optionalStops: string[];
    }>;
  };
  const journeys = decorateNlbJourneys(structuredClone(raw.nlbJourneys));
  assert.equal(journeys.find((j) => j.routeId === 9)?.variant, undefined);
  assert.equal(journeys.find((j) => j.routeId === 10)?.variant, undefined);
  for (const id of [8, 11, 12, 17, 18]) {
    const row = journeys.find((j) => j.routeId === id)!;
    assert.equal(row.specialDeparture, true);
    assert.ok((row.variant ?? 0) > 0);
  }
  const source = JSON.parse(
    readFileSync(new URL("../../data/nlb-patterns.json", import.meta.url), "utf8"),
  ) as {
    journeys: Record<string, { patterns: unknown[] }>;
  };
  assert.equal(Object.keys(source.journeys).length, journeys.length);
  assert.equal(source.journeys["1"]!.patterns.length, 3);
});

test("pattern decoration is idempotent and keeps all journey IDs and their fare keys", () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../data/stops.index.json", import.meta.url), "utf8"),
  ) as {
    nlbJourneys: any[];
  };
  const journeys = structuredClone(raw.nlbJourneys);
  const once = nlbRouteRows(journeys);
  assert.deepEqual(nlbRouteRows(journeys), once);
  const book = (
    JSON.parse(readFileSync(new URL("../../data/routes.index.json", import.meta.url), "utf8")) as {
      stopFares: Record<string, unknown>;
    }
  ).stopFares;
  for (const row of once) assert.ok(book[`NLB:${row.code}:${row.dir}:${row.rid}`]);
});

test("partial-service labels use API stop IDs, never website row IDs or coincidental collisions", () => {
  const d = detail();
  const rows = api();
  d.stops[0]!.id = "native-2";
  assert.deepEqual(nlbOptionalStops(d, rows), ["native-1"]);
  assert.throws(
    () => (nlbOptionalStops as (detail: unknown, apiStops?: unknown) => unknown)(d),
    /counts do not match/,
  );
});

test("mismatched counts, order, either language or coordinates fail closed", () => {
  assert.throws(() => nlbOptionalStops(detail(), api().slice(1)), /counts do not match/);
  assert.throws(() => nlbOptionalStops(detail(), api().reverse()), /names do not match/);
  for (const field of ["stopName_e", "stopName_c"] as const) {
    const rows = api();
    rows[0]![field] = "Wrong stop";
    assert.throws(() => nlbOptionalStops(detail(), rows), /names do not match/);
  }
  for (const value of ["22.31", "", undefined, "invalid"] as const) {
    const rows = api();
    rows[0]!.latitude = value;
    assert.throws(() => nlbOptionalStops(detail(), rows), /coordinates do not match/);
  }
  const rows = api();
  delete rows[0]!.stopId;
  assert.throws(() => nlbOptionalStops(detail(), rows), /missing native stop ID/);
  const invalid = detail();
  delete invalid.stops[0]!.partialService;
  assert.throws(() => nlbOptionalStops(invalid, api()), /missing partial-service flag/);
});

test("repeated calls preserve order and cannot smear conflicting flags over the same pole", () => {
  const d = detail();
  const rows = api();
  d.stops.push(structuredClone(d.stops[0]!));
  rows.push(structuredClone(rows[0]!));
  assert.deepEqual(nlbOptionalStops(d, rows), ["native-1"]);
  d.stops[2]!.partialService = false;
  assert.throws(() => nlbOptionalStops(d, rows), /conflicting partial-service flags/);
});

test("a timetable-only omission never manufactures a partial-service flag", () => {
  const d = detail();
  d.stops.forEach((s) => {
    s.partialService = false;
  });
  d.timetableHtml = { en: "<p># Not via Stop A</p>", tc: "<p># 不經 A 站</p>" };
  assert.deepEqual(nlbPatternMetadata(d, {}, api()).optionalStops, []);
});

test("all native optional stops survive full, route-only and targeted catalogue decoration", () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../data/stops.index.json", import.meta.url), "utf8"),
  ) as {
    nlbJourneys: any[];
  };
  const source = JSON.parse(
    readFileSync(new URL("../../data/nlb-patterns.json", import.meta.url), "utf8"),
  ) as {
    stopIdNamespace: string;
    journeys: Record<string, { optionalStops: string[] }>;
  };
  assert.equal(source.stopIdNamespace, "nlb-api");
  const catalogue = JSON.parse(
    readFileSync(new URL("../../data/routes.index.json", import.meta.url), "utf8"),
  ) as {
    routes: Array<{ o: string; rid?: number; optionalStops?: string[] }>;
  };
  const built = nlbRouteRows(structuredClone(raw.nlbJourneys));
  for (const row of built) {
    assert.deepEqual(row.optionalStops, source.journeys[row.rid]!.optionalStops);
    assert.deepEqual(
      row.optionalStops,
      catalogue.routes.find((r) => r.o === "NLB" && r.rid === row.rid)?.optionalStops,
    );
    for (const id of row.optionalStops)
      assert.ok(row.stops.includes(id), `${row.rid}: ${id} is not a native call`);
  }
  const invalid = structuredClone(raw.nlbJourneys);
  invalid.find((j: any) => j.optionalStops.length).stops = [];
  assert.throws(() => decorateNlbJourneys(invalid), /optional stop is absent/);
});

test("the shared full/targeted index builder carries native optional IDs through its API fetch path", async () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../data/stops.index.json", import.meta.url), "utf8"),
  ) as {
    stops: Array<{ o: string; id: string; n: [string, string, string]; lat: number; lng: number }>;
    nlbJourneys: Array<{
      routeId: number;
      code: string;
      orig: [string, string, string];
      dest: [string, string, string];
      stops: string[];
      optionalStops: string[];
    }>;
  };
  const native = new Map(raw.stops.filter((s) => s.o === "NLB").map((s) => [s.id, s] as const));
  const routes = raw.nlbJourneys.map((j) => ({
    routeId: j.routeId,
    routeNo: j.code,
    routeName_e: `${j.orig[0]} > ${j.dest[0]}`,
    routeName_c: `${j.orig[1]} > ${j.dest[1]}`,
    routeName_s: `${j.orig[2]} > ${j.dest[2]}`,
  }));
  const result = await buildNlbIndex(async (url: string) => {
    if (url.endsWith("route.php?action=list")) return { routes };
    const id = Number(new URL(url).searchParams.get("routeId"));
    const journey = raw.nlbJourneys.find((j) => j.routeId === id)!;
    return {
      stops: journey.stops.map((stopId) => {
        const stop = native.get(stopId)!;
        return {
          stopId,
          stopName_e: stop.n[0],
          stopName_c: stop.n[1],
          stopName_s: stop.n[2],
          latitude: stop.lat,
          longitude: stop.lng,
          fare: 1,
          fareHoliday: 1,
        };
      }),
    };
  });
  for (const row of result.routeRows) {
    const expected = raw.nlbJourneys.find((j) => j.routeId === row.rid)!;
    assert.deepEqual(row.optionalStops, expected.optionalStops);
    assert.deepEqual(row.stops, expected.stops);
  }
  assert.equal(result.journeys.length, raw.nlbJourneys.length);
});
