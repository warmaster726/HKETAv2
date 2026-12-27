import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  SCHEDULED_CRONS,
  dispatchWorkflow,
  isGmbFaresRefreshDue,
  isPublicHolidaysRefreshDue,
  isReferencePublishDue,
  isReferenceStopCensusDue,
  isUpcomingFullRefreshDue,
  scheduledJobs,
} from "../../workers/api/src/scheduledJobs.js";

/**
 * The Worker is the repository's only clock.
 *
 * These tests pin the contract between three files that cannot import each other: the cron list
 * in `wrangler.jsonc`, the routing table in `scheduledJobs.ts`, and the workflows those jobs
 * dispatch. A drift between them is silence — a deployed cron with no branch logs once and does
 * nothing, and a workflow that keeps a `schedule:` of its own would quietly run twice.
 */

const REPO = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, REPO), "utf8");

test("every deployed cron is routed, and every route is deployed", () => {
  const config = read("wrangler.jsonc");
  const cronBody = [...config.matchAll(/"crons":\s*\[([\s\S]*?)\]/g)][0]![1]!;
  const crons = [...cronBody.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
  assert.deepEqual(crons, [...SCHEDULED_CRONS], "wrangler.jsonc and SCHEDULED_JOBS disagree");
  assert.equal(new Set(SCHEDULED_CRONS).size, SCHEDULED_CRONS.length, "a cron is declared twice");
});

test("no workflow carries a schedule of its own", () => {
  // The Worker owns all standing time triggers; a GitHub `schedule:` would be a second owner.
  for (const file of [
    "ci.yml",
    "ctb-pattern-monitor.yml",
    "kmb-gtfs-overlap-monitor.yml",
    "publish-reference-data.yml",
    "rollback-reference-data.yml",
    "security-audit.yml",
  ]) {
    const text = read(`.github/workflows/${file}`);
    assert.doesNotMatch(text, /^\s{2}schedule:/m, `${file} still has a schedule: trigger`);
    assert.doesNotMatch(text, /^\s*- cron:/m, `${file} still declares a cron entry`);
  }
});

test("the KMB final-unresolved scan is dispatched to a workflow with a visible JSON artifact", async () => {
  const at = new Date("2026-12-07T04:00:00Z");
  const job = scheduledJobs("0 * * * *", at)[0]!;
  assert.equal(job.name, "kmb-final-unresolved-pattern-monitor");
  assert.equal(job.workflow, "kmb-gtfs-overlap-monitor.yml");
  assert.deepEqual(job.inputs!(at), {
    trigger: "worker-schedule",
    requested_at: "2026-12-07T04:00:00.000Z",
  });
  const workflow = read(".github/workflows/kmb-gtfs-overlap-monitor.yml");
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s{2}schedule:/m);
  assert.match(workflow, /monitor:kmb-runtime/);
  assert.match(workflow, /final unresolved/i);
  assert.match(workflow, /actions\/upload-artifact@v6/);
  assert.match(workflow, /monitor-weekly-rollup\.mts/);
  assert.match(workflow, /name: kmb-weekly-report/);
  assert.match(workflow, /retention-days: 7/);

  let request: { url: string; init?: RequestInit } | undefined;
  const result = await dispatchWorkflow(
    {
      GITHUB_REPOSITORY: "warmaster726/HKETAv2",
      GITHUB_DISPATCH_TOKEN: "test-token",
      GITHUB_WORKFLOW_REF: "main",
    },
    job.workflow!,
    job.inputs!(at),
    async (url, init) => {
      request = { url: String(url), init };
      return new Response(null, { status: 204 });
    },
  );
  assert.equal(result.ok, true);
  assert.ok(request);
  assert.match(request.url, /actions\/workflows\/kmb-gtfs-overlap-monitor\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(String(request.init?.body)), {
    ref: "main",
    inputs: job.inputs!(at),
  });
});

test("the Citybus workflow always runs its runtime shard and gates only GTFS evaluation", () => {
  const at = new Date("2026-12-07T01:00:00Z");
  const job = scheduledJobs("0 * * * *", at)[0]!;
  assert.equal(job.name, "ctb-feed-watch");
  assert.equal(job.kind, "worker");
  assert.match(job.cadence, /rotating live-ETA shard/);

  const workflow = read(".github/workflows/ctb-pattern-monitor.yml");
  assert.match(workflow, /runtime_shard:\n\s+description:.*Zero-based live-ETA shard/);
  assert.match(workflow, /runtime_shards:\n\s+description:.*Six gives bounded runs/);
  assert.match(workflow, /id: runtime\n\s+continue-on-error: true/);
  assert.match(workflow, /monitor:ctb-runtime/);
  assert.match(workflow, /name: ctb-final-unresolved-patterns-\$\{\{ github\.run_id \}\}/);
  assert.match(
    workflow,
    /steps\.monitor\.outputs\.failed == 'true' \|\| steps\.runtime\.outcome == 'failure'/,
  );
  assert.ok(
    workflow.indexOf("id: runtime") < workflow.indexOf("id: revision"),
    "the routine runtime scan must not sit behind the GTFS revision gate",
  );
  assert.match(
    workflow,
    /No GTFS refresh or focused GTFS test ran; the routine runtime result above is independent/,
  );
});

test("the weekly publisher runs on Saturdays, and only after the anchor", () => {
  const saturday = (day: string): Date => new Date(`${day}T01:45:00Z`);
  assert.equal(isReferencePublishDue(saturday("2026-12-05")), true);
  assert.equal(isReferencePublishDue(saturday("2026-12-12")), true);
  assert.equal(
    isReferencePublishDue(saturday("2026-12-06")),
    false,
    "a Sunday is not a publish day",
  );
  assert.equal(
    isReferencePublishDue(saturday("2026-12-15")),
    false,
    "a Tuesday is not a publish day",
  );
  assert.equal(isReferencePublishDue(saturday("2026-11-28")), false, "before the anchor");
});

test("the full stop census runs every 28 days from the approved anchor", () => {
  const censusDays: Array<[string, boolean]> = [
    ["2026-12-05", true],
    ["2026-12-19", false],
    ["2027-01-02", true],
    ["2027-01-16", false],
    ["2027-01-30", true],
    ["2027-02-13", false],
    ["2027-02-27", true],
  ];
  for (const [day, expected] of censusDays) {
    assert.equal(isReferenceStopCensusDue(new Date(`${day}T01:45:00Z`)), expected, day);
  }
  assert.throws(() => isReferenceStopCensusDue(new Date("invalid")), /valid Date/);
  assert.throws(() => isReferencePublishDue(new Date("invalid")), /valid Date/);
});

test("GMB fares refresh every 28 days on alternate Saturdays from the full stop census", () => {
  const cases: Array<[string, boolean]> = [
    ["2026-12-05", false],
    ["2026-12-12", false],
    ["2026-12-19", true],
    ["2026-12-26", false],
    ["2027-01-02", false],
    ["2027-01-16", true],
    ["2027-01-30", false],
    ["2027-02-13", true],
  ];
  for (const [day, expected] of cases) {
    assert.equal(isGmbFaresRefreshDue(new Date(`${day}T01:45:00Z`)), expected, day);
  }
  assert.throws(() => isGmbFaresRefreshDue(new Date("invalid")), /valid Date/);
});

test("the government holiday calendar refreshes quarterly, every 84 days from the anchor", () => {
  const cases: Array<[string, boolean]> = [
    ["2026-12-05", false],
    ["2027-02-27", true],
    ["2027-05-22", true],
    ["2027-06-19", false],
    ["2027-08-14", true],
  ];
  for (const [day, expected] of cases) {
    assert.equal(isPublicHolidaysRefreshDue(new Date(`${day}T01:45:00Z`)), expected, day);
  }
  assert.throws(() => isPublicHolidaysRefreshDue(new Date("invalid")), /valid Date/);
});

test("the upcoming Saturday publish triggers a one-time full refresh only on 2027-01-02", () => {
  assert.equal(isUpcomingFullRefreshDue(new Date("2026-12-26T01:45:00Z")), false);
  assert.equal(isUpcomingFullRefreshDue(new Date("2027-01-02T01:45:00Z")), true);
  assert.equal(isUpcomingFullRefreshDue(new Date("2027-01-09T01:45:00Z")), false);
  assert.throws(() => isUpcomingFullRefreshDue(new Date("invalid")), /valid Date/);
});

test("the grouped hourly trigger alternates KMB and CTB at minute zero", () => {
  const hourly = "0 * * * *";
  assert.deepEqual(
    scheduledJobs(hourly, new Date("2026-12-07T00:00:00Z")).map((job) => job.name),
    ["kmb-final-unresolved-pattern-monitor"],
  );
  assert.deepEqual(
    scheduledJobs(hourly, new Date("2026-12-07T01:00:00Z")).map((job) => job.name),
    ["ctb-feed-watch"],
  );
  assert.deepEqual(
    scheduledJobs(hourly, new Date("2026-12-07T02:00:00Z")).map((job) => job.name),
    ["kmb-final-unresolved-pattern-monitor"],
  );
  assert.deepEqual(
    scheduledJobs(hourly, new Date("2026-12-07T01:17:00Z")),
    [],
    "the old CTB minute-17 slot must not run after consolidation",
  );
  // An expression nobody declared starts nothing; the handler logs that rather than guessing.
  assert.deepEqual(scheduledJobs("0 0 * * *", new Date("2026-12-13T01:45:00Z")), []);
});

test("the grouped Saturday/Monday trigger routes only the publisher and audit slots", () => {
  const grouped = "5,45 1,2 * * SAT,MON";
  assert.deepEqual(
    scheduledJobs(grouped, new Date("2026-12-05T01:45:00Z")).map((job) => job.name),
    ["reference-data-publish"],
  );
  assert.deepEqual(
    scheduledJobs(grouped, new Date("2026-12-07T02:05:00Z")).map((job) => job.name),
    ["dependency-audit"],
  );
  for (const time of [
    "2026-12-05T01:05:00Z",
    "2026-12-05T02:05:00Z",
    "2026-12-05T02:45:00Z",
    "2026-12-06T01:45:00Z",
    "2026-12-07T01:05:00Z",
    "2026-12-07T01:45:00Z",
    "2026-12-07T02:45:00Z",
    "2026-11-28T01:45:00Z",
  ])
    assert.deepEqual(scheduledJobs(grouped, new Date(time)), [], time);
});

test("the publisher workflow consumes GMB, holiday and detached OD staging decisions", () => {
  const workflow = read(".github/workflows/publish-reference-data.yml");
  assert.match(workflow, /refresh_gmb_fares:\n\s+description:.*GMB fare XML/);
  assert.match(
    workflow,
    /GMB_FARES_REFRESH:\s*\$\{\{ inputs\.force_full_run == true && 'true' \|\| inputs\.refresh_gmb_fares \}\}/,
  );
  assert.match(workflow, /refresh_public_holidays:\n\s+description:.*84 days/);
  assert.match(
    workflow,
    /PUBLIC_HOLIDAYS_REFRESH:\s*\$\{\{ inputs\.force_full_run == true && 'true' \|\| inputs\.refresh_public_holidays \}\}/,
  );
  assert.match(workflow, /publish_gmb_od:\n\s+description:.*staging key/);
  assert.match(workflow, /publish_reference_snapshot:\n\s+description:.*active five-dataset/);
  assert.match(workflow, /PUBLISH_REFERENCE" != "true"/);
  assert.match(workflow, /Assemble the validated release for the source snapshot/);
  assert.match(
    workflow,
    /Publish immutable datasets, then switch the manifest\n\s+id: publish\n\s+if: inputs\.validate_only != true && inputs\.publish_reference_snapshot == true/,
  );
  assert.match(workflow, /publish:gmb-od-staging/);
  assert.match(
    workflow,
    /refresh_gmb_fares, refresh_stop_directory and refresh_public_holidays require refresh_sources=true/,
  );
  assert.match(
    workflow,
    /PUBLIC_HOLIDAYS_REFRESH:\s*\$\{\{ inputs\.force_full_run == true && 'true' \|\| inputs\.refresh_public_holidays \}\}/,
  );
  assert.match(workflow, /inputs\.publish_gmb_od == true/);
  assert.match(workflow, /publish_gmb_od requires refresh_sources=true and refresh_gmb_fares=true/);
  assert.match(workflow, /validated OD sidecar/);
});

test("the dispatcher asks for the sources weekly, runs a full refresh on 2027-01-02, and resumes variable cycles", () => {
  const cron = "5,45 1,2 * * SAT,MON";
  const anchorSaturday = scheduledJobs(cron, new Date("2026-12-05T01:45:00Z"))[0]!;
  assert.deepEqual(anchorSaturday.inputs!(new Date("2026-12-05T01:45:00Z")), {
    trigger: "worker-schedule",
    requested_at: "2026-12-05T01:45:00.000Z",
    refresh_sources: true,
    force_full_run: false,
    refresh_stop_directory: true,
    refresh_gmb_fares: false,
    publish_gmb_od: false,
    publish_reference_snapshot: true,
    refresh_public_holidays: false,
  });
  const upcomingFullSaturday = scheduledJobs(cron, new Date("2027-01-02T01:45:00Z"))[0]!;
  assert.deepEqual(upcomingFullSaturday.inputs!(new Date("2027-01-02T01:45:00Z")), {
    trigger: "worker-schedule",
    requested_at: "2027-01-02T01:45:00.000Z",
    refresh_sources: true,
    force_full_run: true,
    refresh_stop_directory: true,
    refresh_gmb_fares: true,
    publish_gmb_od: true,
    publish_reference_snapshot: true,
    refresh_public_holidays: true,
  });
  const plainSaturday = scheduledJobs(cron, new Date("2027-01-09T01:45:00Z"))[0]!;
  assert.equal(plainSaturday.inputs!(new Date("2027-01-09T01:45:00Z")).force_full_run, false);
  assert.equal(
    plainSaturday.inputs!(new Date("2027-01-09T01:45:00Z")).refresh_stop_directory,
    false,
  );
  assert.equal(plainSaturday.inputs!(new Date("2027-01-09T01:45:00Z")).refresh_gmb_fares, false);
  assert.equal(plainSaturday.inputs!(new Date("2027-01-09T01:45:00Z")).publish_gmb_od, false);
  assert.equal(
    plainSaturday.inputs!(new Date("2027-01-09T01:45:00Z")).refresh_public_holidays,
    false,
  );
  const gmbSaturday = scheduledJobs(cron, new Date("2027-01-16T01:45:00Z"))[0]!;
  assert.equal(gmbSaturday.inputs!(new Date("2027-01-16T01:45:00Z")).force_full_run, false);
  assert.equal(gmbSaturday.inputs!(new Date("2027-01-16T01:45:00Z")).refresh_stop_directory, false);
  assert.equal(gmbSaturday.inputs!(new Date("2027-01-16T01:45:00Z")).refresh_gmb_fares, true);
  assert.equal(gmbSaturday.inputs!(new Date("2027-01-16T01:45:00Z")).publish_gmb_od, true);
  const holidaySaturday = scheduledJobs(cron, new Date("2027-02-27T01:45:00Z"))[0]!;
  assert.equal(holidaySaturday.inputs!(new Date("2027-02-27T01:45:00Z")).force_full_run, false);
  assert.equal(
    holidaySaturday.inputs!(new Date("2027-02-27T01:45:00Z")).refresh_public_holidays,
    true,
  );
});

test("a dispatch names the workflow, the branch and the token without leaking it", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  };
  const env = {
    GITHUB_REPOSITORY: "warmaster726/HKETAv2",
    GITHUB_DISPATCH_TOKEN: "test-token",
    GITHUB_WORKFLOW_REF: "main",
  };
  const result = await dispatchWorkflow(
    env,
    "security-audit.yml",
    { trigger: "worker-schedule" },
    fetcher,
  );
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0]!.url,
    "https://api.github.com/repos/warmaster726/HKETAv2/actions/workflows/security-audit.yml/dispatches",
  );
  assert.equal(calls[0]!.url.includes("test-token"), false);
  assert.equal(
    (calls[0]!.init?.headers as Record<string, string>).authorization,
    "Bearer test-token",
  );
  assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), {
    ref: "main",
    inputs: { trigger: "worker-schedule" },
  });
});

test("the scheduled publisher dispatch explicitly requests the active release and due OD stage", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  };
  const at = new Date("2027-01-16T01:45:00Z");
  const publisher = scheduledJobs("5,45 1,2 * * SAT,MON", at)[0]!;
  const result = await dispatchWorkflow(
    {
      GITHUB_REPOSITORY: "warmaster726/HKETAv2",
      GITHUB_DISPATCH_TOKEN: "test-token",
      GITHUB_WORKFLOW_REF: "main",
    },
    publisher.workflow!,
    publisher.inputs!(at),
    fetcher,
  );
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /actions\/workflows\/publish-reference-data\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), {
    ref: "main",
    inputs: {
      trigger: "worker-schedule",
      requested_at: "2027-01-16T01:45:00.000Z",
      refresh_sources: true,
      force_full_run: false,
      refresh_stop_directory: false,
      refresh_gmb_fares: true,
      publish_gmb_od: true,
      publish_reference_snapshot: true,
      refresh_public_holidays: false,
    },
  });
});

test("a refused dispatch is reported, not thrown", async () => {
  const fetcher: typeof fetch = async () =>
    new Response('{"message":"Bad credentials"}', { status: 401 });
  const refused = await dispatchWorkflow(
    { GITHUB_REPOSITORY: "o/r", GITHUB_DISPATCH_TOKEN: "t" },
    "security-audit.yml",
    {},
    fetcher,
  );
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /401/);

  // A missing token is the failure mode that would silently stop every weekly job, so it gets
  // its own sentence and no request is attempted.
  let called = false;
  const missing = await dispatchWorkflow(
    { GITHUB_REPOSITORY: "o/r" },
    "security-audit.yml",
    {},
    async () => {
      called = true;
      return new Response(null, { status: 204 });
    },
  );
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /GITHUB_DISPATCH_TOKEN/);
  assert.equal(called, false);
});
