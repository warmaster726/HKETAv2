import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  routeDisplayOperator,
  stopDisplayOperators,
  serviceKey,
  type ServiceRef,
} from "../src/index.js";
import { LWB_ROUTE_CODES } from "../src/data/lwbRoutes.js";

test("every published LWB code has a distinct rider-facing operator, including joint routes", () => {
  assert.equal(new Set(LWB_ROUTE_CODES).size, 57);
  for (const code of LWB_ROUTE_CODES) {
    assert.equal(routeDisplayOperator("KMB", code), "LWB", code);
    assert.equal(routeDisplayOperator("KMB", ` ${code.toLowerCase()} `), "LWB", code);
  }
  assert.equal(routeDisplayOperator("KMB", "R8"), "LWB");
  assert.equal(routeDisplayOperator("KMB", "S1"), "LWB");
});

test("LWB ownership does not infer an operator from an airport-looking prefix", () => {
  for (const code of [
    "1",
    "101",
    "A1",
    "A10",
    "E11",
    "E22",
    "N1",
    "NA11",
    "S56",
    "R1",
    "UNKNOWN",
    "",
  ]) {
    assert.equal(routeDisplayOperator("KMB", code), "KMB", code);
  }
  assert.equal(routeDisplayOperator("KMB"), "KMB");
});

test("the same printed number never relabels another operator or overrides an explicit LWB identity", () => {
  for (const code of LWB_ROUTE_CODES)
    for (const op of ["CTB", "GMB", "NLB", "LWB"] as const) {
      assert.equal(routeDisplayOperator(op, code), op);
    }
  assert.equal(routeDisplayOperator("LWB", "UNKNOWN"), "LWB");
});

test("presentation does not alter native services, stop namespaces or persisted service keys", () => {
  const service: ServiceRef = {
    kind: "kmb",
    operator: "KMB",
    route: "A31",
    direction: "O",
    serviceType: 1,
  };
  const before = JSON.stringify(service);
  const key = serviceKey(service);
  assert.equal(routeDisplayOperator(service.operator, service.route), "LWB");
  assert.equal(JSON.stringify(service), before);
  assert.equal(serviceKey(service), key);
});

test("published LWB branding is covered by the shipped native KMB catalogue", () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
  );
  const codes = new Set(
    raw.routes.filter((r: { o: string }) => r.o === "KMB").map((r: { code: string }) => r.code),
  );
  for (const code of LWB_ROUTE_CODES) assert.ok(codes.has(code), `missing native route ${code}`);
});

const stopNames = { en: "Shared Stop", tc: "共用巴士站", sc: null };
function familyPole(stopId: string, codes: string[], operator: "KMB" | "LWB" = "KMB") {
  return {
    operator,
    stopId,
    name: stopNames,
    lat: 22.3,
    lng: 114.17,
    distanceM: 0,
    pole: {
      routes: Object.fromEntries(
        codes.map((code) => [code, { bounds: ["O" as const], destinations: ["Terminal"] }]),
      ),
    },
  };
}
function stopCluster(poles: ReturnType<typeof familyPole>[]) {
  return {
    id: "one-existing-row",
    name: stopNames,
    lat: 22.3,
    lng: 114.17,
    distanceM: 0,
    poles,
    members: poles.slice(0, 1),
    operators: ["KMB" as const],
  };
}

test("a mixed KMB/LWB pole gets both display tags without changing or splitting its cluster", () => {
  const cluster = stopCluster([familyPole("shared", ["KMB:1", "KMB:A31"])]);
  const before = JSON.stringify(cluster);
  assert.deepEqual(stopDisplayOperators(cluster), ["KMB", "LWB"]);
  assert.equal(JSON.stringify(cluster), before);
  assert.equal(cluster.id, "one-existing-row");
  assert.deepEqual(cluster.operators, ["KMB"]);
});

test("KMB-only, LWB-only and missing-evidence poles keep accurate/fallback tags", () => {
  assert.deepEqual(stopDisplayOperators(stopCluster([familyPole("kmb", ["KMB:1"])])), ["KMB"]);
  assert.deepEqual(stopDisplayOperators(stopCluster([familyPole("lwb", ["KMB:A31"])])), ["LWB"]);
  assert.deepEqual(stopDisplayOperators(stopCluster([familyPole("unknown", [])])), ["KMB"]);
});

test("all own scoped poles contribute, not only the representative member", () => {
  const cluster = stopCluster([familyPole("kmb", ["KMB:1"]), familyPole("lwb", ["KMB:A31"])]);
  assert.equal(cluster.members.length, 1);
  assert.deepEqual(stopDisplayOperators(cluster), ["KMB", "LWB"]);
  cluster.poles = [cluster.poles[0]!];
  cluster.members.push(familyPole("outside-own-scope", ["KMB:A31"]));
  assert.deepEqual(stopDisplayOperators(cluster), ["KMB"]);
});

test("canonical joint keys label only the pole's own route company, without importing the partner", () => {
  assert.deepEqual(stopDisplayOperators(stopCluster([familyPole("joint", ["joint:R8"])])), ["LWB"]);
  assert.deepEqual(
    stopDisplayOperators(stopCluster([familyPole("joint", ["joint:104", "joint:R8"])])),
    ["KMB", "LWB"],
  );
});

test("a Citybus or minibus pole with the same route number cannot acquire an LWB tag", () => {
  for (const operator of ["CTB", "GMB", "NLB"] as const) {
    const pole = { ...familyPole("other", ["joint:R8", "KMB:A31"]), operator };
    assert.deepEqual(
      stopDisplayOperators({ operators: [operator], members: [pole], poles: [pole] }),
      [operator],
    );
  }
});

test("stop badges are unique and stable, with compatibility fallback for empty own-pole lists", () => {
  const member = familyPole("shared", ["KMB:A31", "KMB:A32", "KMB:1"]);
  assert.deepEqual(
    stopDisplayOperators({ operators: ["CTB", "KMB"], members: [member], poles: [] }),
    ["KMB", "LWB", "CTB"],
  );
  assert.deepEqual(
    stopDisplayOperators({ operators: ["LWB", "KMB", "CTB"], members: [], poles: [] }),
    ["KMB", "LWB", "CTB"],
  );
});

test("every shipped mixed pole from published native stop lists has both KMB and LWB tags", () => {
  const directory = JSON.parse(
    readFileSync(new URL("../../../data/stops.index.json", import.meta.url), "utf8"),
  );
  const fares = JSON.parse(
    readFileSync(new URL("../../../data/fare-stops.json", import.meta.url), "utf8"),
  );
  const ownership = new Map<string, Set<string>>();
  for (const [key, table] of Object.entries(fares.kmb) as [string, { ids: string[] }][]) {
    const operator = routeDisplayOperator("KMB", key.split("|")[0]);
    for (const id of table.ids) {
      const existing = ownership.get(id) ?? new Set<string>();
      existing.add(operator);
      ownership.set(id, existing);
    }
  }
  let checked = 0;
  for (const raw of directory.stops) {
    const owned = ownership.get(raw.id);
    if (raw.o !== "KMB" || !owned?.has("KMB") || !owned.has("LWB")) continue;
    const pole = { ...familyPole(raw.id, []), pole: raw.p };
    assert.deepEqual(stopDisplayOperators(stopCluster([pole])), ["KMB", "LWB"], raw.id);
    checked++;
  }
  assert.ok(
    checked >= 200,
    `audit every shipped native pole with published KMB and LWB calls: ${checked}`,
  );
});
