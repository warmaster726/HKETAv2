import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(
  new URL("../../.github/workflows/ctb-pattern-monitor.yml", import.meta.url),
  "utf8",
);

function section(from: string, to: string): string {
  const start = workflow.indexOf(from);
  const end = workflow.indexOf(to, start + from.length);
  assert.notEqual(start, -1, `missing workflow section: ${from}`);
  assert.notEqual(end, -1, `missing next workflow section: ${to}`);
  return workflow.slice(start, end);
}

test("forced CTB evaluations still probe a revision that can be recorded after success", () => {
  const revisionStep = section(
    "- name: Decide whether the feed revision moved",
    "- name: Evaluation not required",
  );
  assert.match(revisionStep, /npm run gtfs:ctb-revision-gate -- gate/);
  assert.match(revisionStep, /Always read the marker, including on forced runs/);
  assert.doesNotMatch(revisionStep, /revision=\"?\"?/);
  const evaluationStep = section(
    "- name: Refresh Citybus schedules",
    "- name: Record the evaluated revision",
  );
  assert.match(evaluationStep, /inputs\.force_evaluate/);
});

test("the monitor is manual/Worker-dispatch only, not automatic on PRs or pushes", () => {
  const triggers = section("on:", "permissions:");
  assert.match(triggers, /^  workflow_dispatch:/m);
  assert.doesNotMatch(triggers, /^  (?:pull_request|push):/m);

  const evaluationStep = section(
    "- name: Refresh Citybus schedules",
    "- name: Record the evaluated revision",
  );
  assert.match(evaluationStep, /steps\.revision\.outputs\.should_evaluate == 'true'/);
  assert.match(evaluationStep, /inputs\.force_evaluate/);
  assert.doesNotMatch(evaluationStep, /github\.event_name == '(?:pull_request|push)'/);
});

test("direct Citybus artifact changes do not add automatic PR or push triggers", () => {
  const triggers = section("on:", "permissions:");
  assert.doesNotMatch(triggers, /data\/ctb-gtfs-schedules\.json/);
});

test("the workflow shows a rolling seven-day collective result", () => {
  assert.match(workflow, /monitor-weekly-rollup\.mts/);
  assert.match(workflow, /name: ctb-weekly-report/);
  assert.match(workflow, /write-ctb-monitor-result\.mts/);
  assert.match(workflow, /retention-days: 7/);
  assert.doesNotMatch(workflow, /retention-days: 14/);
});
