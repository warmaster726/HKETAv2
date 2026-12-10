import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { endCall, withBoardingEndpoints } from "../lib/boarding-endpoints.mts";
import type { FareStopsFile, RouteRow, StopIndexFile } from "../lib/data-types.mts";

const data = <T = unknown,>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), "utf8")) as T;

test("final-call evidence uses native order and records repeated final IDs", () => {
  assert.deepEqual(endCall(["A", "B", "C"]), ["C", false, 3]);
  assert.deepEqual(endCall(["A", "B", "A"]), ["A", true, 3]);
  assert.equal(endCall([]), undefined);
  assert.equal(endCall(["A", ""]), undefined);
});

test("endpoint enrichment ignores fare values and separates KMB service types", async () => {
  const routes: RouteRow[] = [
    { o: "KMB", code: "1", dir: "O", st: 1 },
    { o: "KMB", code: "1", dir: "O", st: 2 },
  ];
  const tables: FareStopsFile = {
    kmb: { "1|O|1": { ids: ["A", "B"], f: [9, 9] }, "1|O|2": { ids: ["A", "C"], f: [] } },
  };
  const result = await withBoardingEndpoints(routes, tables, () => {
    throw Error("Unexpected fetch");
  });
  assert.deepEqual(
    result.map((r: RouteRow) => r.end),
    [
      ["B", false, 2],
      ["C", false, 2],
    ],
  );
  assert.equal(routes[0]?.end, undefined);
});

test("Citybus retains existing native pattern sequences rather than replacing them with ordinary journeys", async () => {
  const row: RouteRow = { o: "CTB", code: "1", dir: "O", v: 1, stops: ["A", "SPECIAL"] };
  const result = await withBoardingEndpoints(
    [row],
    { ctb: { "1|O": { ids: ["A", "NORMAL"], f: [] } } },
    () => {
      throw Error("Unexpected fetch");
    },
  );
  assert.equal(result[0], row);
});

test("missing native order is fetched at build time, and unavailable sources fail open", async () => {
  const rows: RouteRow[] = [
    { o: "KMB", code: "1", dir: "O" },
    { o: "CTB", code: "1", dir: "I" },
  ];
  let fetched = 0;
  const result = await withBoardingEndpoints(rows, {}, async () => {
    fetched++;
    return ["A", "B"];
  });
  assert.equal(fetched, 2);
  assert.deepEqual(result[0]?.end, ["B", false, 2]);
  assert.deepEqual(result[1]?.stops, ["A", "B"]);
  const unavailable = await withBoardingEndpoints(rows, {}, async () => []);
  assert.deepEqual(unavailable, rows);
});

test("an unavailable refreshed stop sequence retains the previously published order", async () => {
  const rows: RouteRow[] = [
    { o: "CTB", code: "20R", dir: "I" },
    { o: "KMB", code: "1", dir: "O", st: 1 },
    { o: "KMB", code: "2", dir: "O", st: 1 },
  ];
  const previous: RouteRow[] = [
    { o: "CTB", code: "20R", dir: "I", stops: ["A", "B"] },
    { o: "KMB", code: "1", dir: "O", st: 1, end: ["B", false, 2] },
  ];
  const result = await withBoardingEndpoints(rows, {}, async () => [], previous);
  assert.deepEqual(result[0]?.stops, ["A", "B"]);
  assert.deepEqual(result[1]?.end, ["B", false, 2]);
  assert.deepEqual(result[2], rows[2]);
});

test("GMB metadata survives enrichment without using a franchised-bus number namespace", async () => {
  const row: RouteRow = {
    o: "GMB",
    code: "1",
    dir: "O",
    rid: 10,
    rseq: 2,
    end: ["GMB-END", false],
  };
  const result = await withBoardingEndpoints(
    [row],
    { kmb: { "1|O|1": { ids: ["A", "KMB-END"], f: [] } } },
    () => {
      throw Error("Unexpected fetch");
    },
  );
  assert.equal(result[0], row);
});

test("every shipped native journey has final-call order, independently of fare coverage", () => {
  const { routes } = data<{ routes: Array<RouteRow & { end?: [string, boolean, number?] }> }>(
    "routes.index",
  );
  assert.ok(routes.length > 3000);
  for (const row of routes) {
    if (row.o === "KMB" || row.o === "GMB") {
      assert.equal(typeof row.end?.[0], "string", JSON.stringify(row));
      assert.equal(typeof row.end?.[1], "boolean", JSON.stringify(row));
    } else assert.ok(endCall(row.stops), `${row.o} ${row.code} ${row.dir} missing published order`);
  }
});

test("KMB final-call metadata agrees with every already-shipped native ordered fare-table ID list", () => {
  const { routes } = data<{ routes: RouteRow[] }>("routes.index");
  const tables = data<FareStopsFile>("fare-stops");
  let checked = 0;
  for (const row of routes.filter((r) => r.o === "KMB")) {
    const ids = tables.kmb?.[`${row.code}|${row.dir}|${row.st ?? 1}`]?.ids;
    if (!ids) continue;
    assert.deepEqual(row.end, endCall(ids), `${row.code}|${row.dir}|${row.st}`);
    checked++;
  }
  assert.ok(checked >= 1600);
});

test("GMB endpoint evidence survives the stop-index to route-catalogue refresh path", () => {
  const { gmbRoutes = [] } = data<StopIndexFile>("stops.index");
  const catalogue = new Map(
    data<{ routes: RouteRow[] }>("routes.index")
      .routes.filter((r) => r.o === "GMB")
      .map((r) => [`${r.rid}:${r.rseq}`, r] as const),
  );
  assert.equal(gmbRoutes.length, catalogue.size);
  for (const row of gmbRoutes)
    assert.deepEqual(catalogue.get(`${row.routeId}:${row.routeSeq}`)?.end, row.end);
});
