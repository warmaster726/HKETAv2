import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { routeDisplayOperator, serviceKey, type ServiceRef } from "../src/index.js";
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
  for (const code of ["1", "101", "A1", "A10", "E11", "E22", "N1", "NA11", "S56", "R1", "UNKNOWN", ""]) {
    assert.equal(routeDisplayOperator("KMB", code), "KMB", code);
  }
  assert.equal(routeDisplayOperator("KMB"), "KMB");
});

test("the same printed number never relabels another operator or overrides an explicit LWB identity", () => {
  for (const code of LWB_ROUTE_CODES) for (const op of ["CTB", "GMB", "NLB", "LWB"] as const) {
    assert.equal(routeDisplayOperator(op, code), op);
  }
  assert.equal(routeDisplayOperator("LWB", "UNKNOWN"), "LWB");
});

test("presentation does not alter native services, stop namespaces or persisted service keys", () => {
  const service: ServiceRef = {kind: "kmb", operator: "KMB", route: "A31", direction: "O", serviceType: 1};
  const before = JSON.stringify(service);
  const key = serviceKey(service);
  assert.equal(routeDisplayOperator(service.operator, service.route), "LWB");
  assert.equal(JSON.stringify(service), before);
  assert.equal(serviceKey(service), key);
});

test("published LWB branding is covered by the shipped native KMB catalogue", () => {
  const raw = JSON.parse(readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"));
  const codes = new Set(raw.routes.filter((r: {o: string}) => r.o === "KMB").map((r: {code: string}) => r.code));
  for (const code of LWB_ROUTE_CODES) assert.ok(codes.has(code), `missing native route ${code}`);
});
