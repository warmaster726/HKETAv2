/**
 * Fixed-time work owned by the Worker, and the one place that decides what a cron means.
 *
 * Three ideas are kept apart on purpose:
 *
 *   - **Trigger.** Cloudflare's Cron Triggers in `wrangler.jsonc` are the only clock. A GitHub
 *     `schedule:` is not used for any standing cadence: a schedule that needs a repository
 *     checkout is still started here, by asking GitHub to run a workflow that has no schedule
 *     of its own.
 *   - **Gate.** Each trigger may describe a cheaper question — "is this job due today?" — that
 *     the Worker can answer without spending a runner. The daily trigger has to answer it,
 *     because one expression must cover a weekly publish, two 28-day jobs and a quarterly refresh.
 *   - **Job.** The work itself, either inside the Worker or as a dispatched workflow.
 *
 * Everything here is pure apart from the injected `fetch`, so the routing table, the cadence
 * maths and the request it sends are all testable without Cloudflare, GitHub or the clock.
 *
 * Cloudflare calls `scheduled()` once per matching expression; with overlapping expressions it
 * calls it once per expression, so `scheduledJobs` is a list and every entry runs.
 */

/** Whether a job runs in this Worker or as a GitHub Actions workflow. */
export type ScheduledJobKind = "worker" | "workflow";

export interface ScheduledJob {
  /** The exact `triggers.crons` expression that starts this job. */
  cron: string;
  /** Stable name for log lines and tests. */
  name: string;
  kind: ScheduledJobKind;
  /** Workflow file name for `kind: "workflow"`; ignored for a Worker job. */
  workflow?: string;
  /**
   * Required for the daily trigger: the job runs only on days this returns true, so one
   * expression can carry a weekly job and an every-other-week job without firing both daily.
   */
  due?: (at: Date) => boolean;
  /** Workflow inputs, computed from the trigger time. Never contains a credential. */
  inputs?: (at: Date) => Record<string, string | boolean>;
  /** How this cadence is described in docs and logs. */
  cadence: string;
}

const DAY_MS = 24 * 60 * 60 * 1_000;
/** The approved UTC anchor for the four-weekly cycle: a Sunday, the day the weekly publish runs. */
const REFERENCE_ANCHOR_UTC = Date.UTC(2026, 11, 6);

/** Whole UTC days since the anchor; negative before the anchor. */
function daysSinceAnchor(at: Date): number {
  const todayUtc = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  return Math.floor((todayUtc - REFERENCE_ANCHOR_UTC) / DAY_MS);
}

/** Validate dates before evaluating any reference-data cadence. */
function assertValidCadenceDate(at: Date): void {
  if (!(at instanceof Date) || !Number.isFinite(at.getTime())) {
    throw new TypeError("A valid Date is required to evaluate a reference-data cadence");
  }
}

/**
 * The full stop-directory census: every 28 days from the anchor.
 *
 * It used to be every 14 days. Four weeks keeps the thousand-plus rate-limited Citybus requests
 * on one Sunday a month. The cadence lives here, next to the trigger, so the workflow does not
 * need a second copy of the rule.
 */
export function isReferenceStopCensusDue(at: Date): boolean {
  assertValidCadenceDate(at);
  const days = daysSinceAnchor(at);
  return days >= 0 && days % 28 === 0;
}

/**
 * Refresh the TD GMB fare matrix every 28 days, offset by 14 days from the stop census.
 *
 * GMB fare refreshes therefore run on the alternate fortnightly Sunday: they remain less
 * frequent than the weekly catalogue refresh while not sharing the stop census's large CTB
 * request load. The normal weekly publisher can reuse the last validated GMB fare artefact.
 */
export function isGmbFaresRefreshDue(at: Date): boolean {
  assertValidCadenceDate(at);
  const days = daysSinceAnchor(at);
  return days >= 14 && (days - 14) % 28 === 0;
}

/** Refresh the government holiday calendar every 84 days (12 weeks) from the reference anchor. */
export function isPublicHolidaysRefreshDue(at: Date): boolean {
  assertValidCadenceDate(at);
  const days = daysSinceAnchor(at);
  return days >= 84 && days % 84 === 0;
}

/** The weekly source refresh: every Sunday, which the daily trigger covers by asking. */
export function isReferencePublishDue(at: Date): boolean {
  if (!(at instanceof Date) || !Number.isFinite(at.getTime())) {
    throw new TypeError("A valid Date is required to evaluate the publish cadence");
  }
  return at.getUTCDay() === 0 && daysSinceAnchor(at) >= 0;
}

/*
 * The schedule, in one table. (Written as a line comment: the expressions contain the block
 * comment terminator, which would end a doc comment early.)
 *
 *   "0 * / 2 * * *"  KMB duplicate scan, in the Worker.
 *   "17 * / 2 * * *" Citybus feed-revision probe; dispatches the evaluation when the feed moved.
 *   "45 1 * * *"     daily reference-data decision; dispatches the publisher on Sundays.
 *                     GMB OD is staged every 28 days; holidays refresh every 84 days.
 *   "5 2 * * 1"      weekly dependency audit; dispatches `security-audit.yml`.
 *
 * The daily and weekly expressions are deliberately separate: merging the audit into the daily
 * one would make three jobs share a day-dependent gate, and a missed daily run (Cloudflare can
 * skip an invocation around a deploy) would silently skip the week's audit.
 */
export const SCHEDULED_JOBS: readonly ScheduledJob[] = [
  {
    cron: "0 */2 * * *",
    name: "kmb-runtime-duplicate-monitor",
    kind: "worker",
    cadence: "every two hours at minute 0 (UTC)",
  },
  {
    cron: "17 */2 * * *",
    name: "ctb-feed-watch",
    kind: "worker",
    cadence: "every two hours at minute 17 (UTC)",
  },
  {
    cron: "45 1 * * *",
    name: "reference-data-publish",
    kind: "workflow",
    workflow: "publish-reference-data.yml",
    cadence: "daily decision at 01:45 UTC; publishes Sundays; stop census and GMB fares alternate every 28 days; holidays every 84 days",
    due: isReferencePublishDue,
    inputs: (at) => ({
      trigger: "worker-schedule",
      requested_at: at.toISOString(),
      refresh_sources: true,
      refresh_stop_directory: isReferenceStopCensusDue(at),
      refresh_gmb_fares: isGmbFaresRefreshDue(at),
      publish_gmb_od: isGmbFaresRefreshDue(at),
      publish_reference_snapshot: true,
      refresh_public_holidays: isPublicHolidaysRefreshDue(at),
    }),
  },
  {
    cron: "5 2 * * 1",
    name: "dependency-audit",
    kind: "workflow",
    workflow: "security-audit.yml",
    cadence: "Mondays at 02:05 UTC",
    inputs: (at) => ({trigger: "worker-schedule", requested_at: at.toISOString()}),
  },
] as const;

/** Every expression the Worker answers to; the deployed config must declare exactly these. */
export const SCHEDULED_CRONS: readonly string[] = SCHEDULED_JOBS.map((job) => job.cron);

/** The jobs an expression starts, after its day gate. Unknown expressions start nothing. */
export function scheduledJobs(cron: string, at: Date): ScheduledJob[] {
  return SCHEDULED_JOBS.filter((job) => job.cron === cron && (job.due ? job.due(at) : true));
}

export interface WorkflowDispatchEnv {
  /** Owner/repository whose workflow is dispatched, e.g. `warmaster726/HKETAv2`. */
  GITHUB_REPOSITORY?: string;
  /** Fine-grained token with Actions:write on that repository, and nothing else. */
  GITHUB_DISPATCH_TOKEN?: string;
  /** Branch the workflow runs from. `main` in the committed config. */
  GITHUB_WORKFLOW_REF?: string;
}

export interface WorkflowDispatchResult {
  ok: boolean;
  reason: string;
}

/**
 * Ask GitHub to run one workflow, on the configured branch, with JSON inputs.
 *
 * A 204 is the only success. The token travels in the request header and never in the URL, and
 * the caller gets a reason rather than a thrown error: a scheduled handler that dies leaves a
 * schedule running blind.
 */
export async function dispatchWorkflow(
  env: WorkflowDispatchEnv,
  workflow: string,
  inputs: Record<string, string | boolean>,
  fetcher: typeof fetch = fetch,
  timeoutMs = 8_000,
): Promise<WorkflowDispatchResult> {
  const repository = env.GITHUB_REPOSITORY?.trim();
  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!repository) return {ok: false, reason: "GITHUB_REPOSITORY is not configured."};
  if (!token) return {ok: false, reason: "GITHUB_DISPATCH_TOKEN is not configured."};
  const ref = env.GITHUB_WORKFLOW_REF?.trim() || "main";

  const url = `https://api.github.com/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  try {
    const response = await fetcher(url, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "user-agent": "hketa-feed-watch/0.1",
        "x-github-api-version": "2022-11-28",
      },
      body: JSON.stringify({ref, inputs}),
    });
    if (response.status === 204) return {ok: true, reason: `Dispatched ${workflow} on ${ref}.`};
    const body = (await response.text()).slice(0, 300);
    return {ok: false, reason: `GitHub refused the dispatch (HTTP ${response.status}): ${body}`};
  } catch (error) {
    return {
      ok: false,
      reason: `Dispatch request failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
