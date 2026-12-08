import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createGmbOdStagingValue, type GmbOdCell } from "../lib/gmb-od-staging.mts";

const source = {
  version: 3,
  generatedAt: "2026-11-29T15:42:55.321Z",
  sources: { dataset: "TD Routes and fares (XML)" },
  counts: { variants: 1, fareRows: 2 },
  flat: { "2001|1": 5 },
  lowest: {},
  full: { "2001|1": 5 },
  byStop: { "2001|1": { ids: ["A", "B", "C"], f: [5, 5, null] } },
  od: {
    "2001|1": {
      ids: ["A", "B", "C"],
      fares: [
        [1, 2, 5],
        [1, 3, 5],
      ] as GmbOdCell[],
    },
  },
};

test("staging value contains the OD matrix and provenance only, not an active snapshot dataset", () => {
  const staged = createGmbOdStagingValue(source);
  const parsed = JSON.parse(staged.bytes.toString("utf8")) as Record<string, unknown>;
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.source, "TD GMB ROUTE_GMB.xml + RSTOP_GMB.xml + FARE_GMB.xml");
  assert.equal(parsed.sourceGeneratedAt, source.generatedAt);
  assert.deepEqual(parsed.counts, { variants: 1, fareRows: 2 });
  assert.deepEqual(parsed.od, source.od);
  assert.equal("flat" in parsed, false);
  assert.equal("byStop" in parsed, false);
  assert.match(staged.sha256, /^[a-f0-9]{64}$/);
  assert.match(staged.odSha256, /^[a-f0-9]{64}$/);
});

test("the committed GitHub fare source keeps compatibility projections but excludes the OD matrix", () => {
  const committed = JSON.parse(
    readFileSync(new URL("../../data/gmb-fares.json", import.meta.url), "utf8"),
  ) as {
    odStaging: { key: string };
    byStop: Record<string, unknown>;
    counts: { variants: number };
  };
  assert.equal("od" in committed, false);
  assert.equal(committed.odStaging.key, "staging/gmb-od/current.json");
  assert.equal(Object.keys(committed.byStop).length, committed.counts.variants);
  assert.ok(Buffer.byteLength(JSON.stringify(committed)) < 1_000_000);
  assert.throws(() => createGmbOdStagingValue(committed), /no OD matrix object/);

  const staged = createGmbOdStagingValue(source);
  assert.deepEqual(staged.value.counts, { variants: 1, fareRows: 2 });
  assert.ok(staged.bytes.byteLength < 24 * 1024 * 1024);
});

test("malformed, duplicate or count-mismatched OD cells are refused", () => {
  assert.throws(
    () => createGmbOdStagingValue({ ...source, counts: { variants: 1, fareRows: 3 } }),
    /counts do not match/,
  );
  assert.throws(
    () =>
      createGmbOdStagingValue({
        ...source,
        od: {
          "2001|1": {
            ...source.od["2001|1"],
            fares: [
              [1, 2, 5],
              [1, 2, 5],
            ],
          },
        },
      }),
    /Duplicate/,
  );
  assert.throws(
    () =>
      createGmbOdStagingValue({
        ...source,
        od: { "2001|1": { ...source.od["2001|1"], fares: [[1, 4, 5]] } },
      }),
    /Out-of-range/,
  );
});
