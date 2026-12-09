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

test("relevant PRs and main pushes always evaluate; unchanged dispatches may skip", () => {
  const skipStep = section("- name: Evaluation not required", "- name: Refresh Citybus schedules");
  const evaluationStep = section(
    "- name: Refresh Citybus schedules",
    "- name: Record the evaluated revision",
  );
  assert.match(skipStep, /github\.event_name == 'workflow_dispatch'/);
  assert.match(
    evaluationStep,
    /github\.event_name == 'pull_request' \|\| github\.event_name == 'push'/,
  );
  assert.match(evaluationStep, /steps\.revision\.outputs\.should_evaluate == 'true'/);
});

test("direct changes to the Citybus schedule artifact trigger the monitor on PRs and main", () => {
  assert.equal((workflow.match(/- ["']data\/ctb-gtfs-schedules\.json["']/g) ?? []).length, 2);
});
