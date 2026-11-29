import test from "node:test";
import assert from "node:assert/strict";
import { serviceBoardingFare, serviceFareAtStop } from "../src/fares.js";
import {
  gmbStopFare,
  mapGmbStopFareTable,
  parseGmbFareTables,
  selectGmbFareTable,
  type GmbFareSectionStop,
} from "../src/gmbStopFares.js";

const page = `
<table>
<tr><td>Section</td><td>Alpha Estate</td></tr>
<tr><td>1</td><td class="fareCell">8.5</td><td class="whiteSpaceNoWrap">Central Station</td></tr>
<tr><td>2</td><td class="fareCell">8.5</td><td class="fareCell">5.0</td><td class="whiteSpaceNoWrap">Harbour Terminal</td></tr>
</table>`;

const stops: GmbFareSectionStop[] = [
  { stopId: "s1", name: "Alpha Estate Bus Terminus" },
  { stopId: "s2", name: "Alpha Estate Road, near Market" },
  { stopId: "s3", name: "Central Station" },
  { stopId: "s4", name: "University Road" },
  { stopId: "s5", name: "Harbour Terminal" },
];

test("parses a section matrix and maps only its named boundaries in route order", () => {
  const parsed = parseGmbFareTables(page);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0]!.table.sections.map((section) => section.name), [
    "Alpha Estate", "Central Station", "Harbour Terminal",
  ]);
  const selected = selectGmbFareTable(stops, parsed);
  assert.ok(selected);
  const mapped = mapGmbStopFareTable(stops, selected, 8.5);
  assert.ok(mapped);
  assert.deepEqual(mapped.ids, ["s1", "s2", "s3", "s4", "s5"]);
  assert.deepEqual(mapped.f, [8.5, 8.5, 5, 5, null]);
  assert.deepEqual(mapped.sections, [
    { name: "Alpha Estate", stopId: "s1" },
    { name: "Central Station", stopId: "s3" },
    { name: "Harbour Terminal", stopId: "s5" },
  ]);
  assert.deepEqual(mapGmbStopFareTable(stops, selected, 9)!.f, [9, 9, 5, 5, null]);
});

test("refuses ambiguous place names, missing sections, and non-monotone alignments", () => {
  const parsed = parseGmbFareTables(page)[0]!.table;
  const ambiguous = stops.map((stop) => ({ ...stop }));
  ambiguous.splice(2, 0, { stopId: "duplicate", name: "Central Station" });
  assert.equal(mapGmbStopFareTable(ambiguous, parsed, 8.5), null);
  const broadTable = {
    ...parsed,
    sections: parsed.sections.map((section) => section.index === 2 ? { ...section, name: "Central" } : section),
  };
  assert.equal(mapGmbStopFareTable(ambiguous, broadTable, 8.5), null);
  const repeatedRoad = stops.map((stop) => ({ ...stop, name: `${stop.name} Wo Yi Hop Road` }));
  const roadTable = {
    ...parsed,
    sections: parsed.sections.map((section) => section.index === 2 ? { ...section, name: "Wo Yi Hop Road" } : section),
  };
  assert.equal(mapGmbStopFareTable(repeatedRoad, roadTable, 8.5), null);
  assert.equal(mapGmbStopFareTable(stops.slice(2), parsed, 8.5), null);
  const reversed = [...stops].reverse();
  assert.equal(mapGmbStopFareTable(reversed, parsed, 8.5), null);
});

test("selects a table by its first section and declines equally plausible directions", () => {
  const first = parseGmbFareTables(page)[0]!;
  const second = { ...first, header: "Alpha Estate Terminus" };
  assert.equal(selectGmbFareTable(stops, [first, second]), first.table);
  const tied = {
    ...first,
    header: "Alpha Estate",
    table: { ...first.table, rows: first.table.rows.map((row, i) => i === 1 ? { ...row, fares: [9, 5] } : row) },
  };
  assert.equal(selectGmbFareTable(stops, [first, tied]), null);
});

test("distinguishes absent route maps, unknown stops, priced stops, and explicit no-fare stops", () => {
  const fares = { "42|1": { ids: ["s1", "s2"], f: [7.5, null], sections: [] } };
  assert.equal(gmbStopFare(fares, undefined, 1, "s1"), undefined);
  assert.equal(gmbStopFare(fares, 42, 1, "missing"), undefined);
  assert.equal(gmbStopFare(fares, 42, 1, "s1"), 7.5);
  assert.equal(gmbStopFare(fares, 42, 1, "s2"), null);
});

test("fare adapters prefer mapped boarding prices, preserve explicit gaps, and keep route fallbacks", () => {
  const service = { kind: "gmb" as const, operator: "GMB" as const, region: "NT" as const, routeId: 42, routeSeq: 1, routeCode: "X" };
  const fares = { "42|1": { ids: ["s1", "s2"], f: [7.5, null], sections: [] } };
  assert.equal(serviceBoardingFare({}, service, "s1", {}, undefined, fares), 7.5);
  assert.equal(serviceFareAtStop({}, [], service, "s1", {}, { "42|1": 10 }, undefined, fares)?.amount, 7.5);
  assert.equal(serviceFareAtStop({}, [], service, "s2", {}, { "42|1": 10 }, undefined, fares), null);
  assert.equal(serviceFareAtStop({}, [], service, "unknown", {}, { "42|1": 10 })?.amount, 10);
});
