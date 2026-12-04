import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isReferenceStopCensusDue } from "../lib/reference-refresh-cadence.mjs";

test("full stop census runs every 14 days from the approved Sunday anchor", () => {
  const cases = [
    ["2026-12-05", false],
    ["2026-12-06", true],
    ["2026-12-13", false],
    ["2026-12-20", true],
    ["2026-12-27", false],
    ["2027-01-03", true],
    ["2027-01-10", false],
    ["2027-01-17", true],
  ];
  for (const [day, expected] of cases) {
    assert.equal(isReferenceStopCensusDue(new Date(`${day}T18:17:00Z`)), expected, day);
  }
});

test("cadence evaluation rejects an invalid date", () => {
  assert.throws(() => isReferenceStopCensusDue(new Date("invalid")), /valid Date/);
});

test("publish workflow runs weekly and uses the tested census-due marker", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/publish-reference-data.yml", import.meta.url), "utf8");
  const crons = [...workflow.matchAll(/^\s+- cron:\s*['\"](.+?)['\"]\s*$/gm)].map((match) => match[1]);
  assert.deepEqual(crons, ["17 18 * * 0"]);
  assert.match(workflow, /run: node scripts\/mark-reference-stop-census-due\.mjs/);
  assert.match(workflow, /steps\.stop_census_cadence\.outputs\.due == 'true'/);
});
