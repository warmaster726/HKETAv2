import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {createGmbOdStagingValue} from "../lib/gmb-od-staging.mjs";

const source = {
  version: 3,
  generatedAt: "2026-11-29T15:42:55.321Z",
  sources: {dataset: "TD Routes and fares (XML)"},
  counts: {variants: 1, fareRows: 2},
  flat: {"2001|1": 5},
  lowest: {},
  full: {"2001|1": 5},
  byStop: {"2001|1": {ids: ["A", "B", "C"], f: [5, 5, null]}},
  od: {"2001|1": {ids: ["A", "B", "C"], fares: [[1, 2, 5], [1, 3, 5]]}},
};

test("staging value contains the OD matrix and provenance only, not an active snapshot dataset", () => {
  const staged = createGmbOdStagingValue(source);
  const parsed = JSON.parse(staged.bytes.toString("utf8"));
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.source, "data/gmb-fares.json:od");
  assert.equal(parsed.sourceGeneratedAt, source.generatedAt);
  assert.deepEqual(parsed.counts, {variants: 1, fareRows: 2});
  assert.deepEqual(parsed.od, source.od);
  assert.equal("flat" in parsed, false);
  assert.equal("byStop" in parsed, false);
  assert.match(staged.sha256, /^[a-f0-9]{64}$/);
  assert.match(staged.odSha256, /^[a-f0-9]{64}$/);
});

test("the committed full OD matrix fits within one KV value", () => {
  const committed = JSON.parse(readFileSync(new URL("../../data/gmb-fares.json", import.meta.url), "utf8"));
  const staged = createGmbOdStagingValue(committed);
  assert.deepEqual(staged.value.counts, {
    variants: committed.counts.variants,
    fareRows: committed.counts.fareRows,
  });
  assert.ok(staged.bytes.byteLength < 24 * 1024 * 1024);
});

test("malformed, duplicate or count-mismatched OD cells are refused", () => {
  assert.throws(() => createGmbOdStagingValue({...source, counts: {variants: 1, fareRows: 3}}), /counts do not match/);
  assert.throws(() => createGmbOdStagingValue({...source, od: {"2001|1": {...source.od["2001|1"], fares: [[1, 2, 5], [1, 2, 5]]}}}), /Duplicate/);
  assert.throws(() => createGmbOdStagingValue({...source, od: {"2001|1": {...source.od["2001|1"], fares: [[1, 4, 5]]}}}), /Out-of-range/);
});
