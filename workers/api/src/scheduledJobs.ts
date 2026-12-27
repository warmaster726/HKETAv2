/**
 * Fixed-time work owned by the Worker, and the one place that decides what a cron means.
 *
 * Cloudflare Cron Triggers are the only standing clock. Jobs that need a checkout or a long
 * runner are dispatched to GitHub Actions; workflows themselves do not declare `schedule:`.
 * The grouped cron expressions intentionally serve more than one job, and each job's due gate
 * routes only the exact UTC slot intended for it.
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
  /** Runs only when this job owns the particular time slot represented by a grouped cron. */
  due?: (at: Date) => boolean;
  /** Workflow inputs, computed from the trigger time. Never contains a credential. */
  inputs?: (at: Date) => Record<string, string | boolean>;
  /** How this cadence is described in docs and logs. */
  cadence: string;
}

const DAY_MS = 24 * 60 * 60 * 1_000;
const HOURLY_MONITORS_CRON = "0 * * * *";
const SATURDAY_MONDAY_CRON = "5,45 1,2 * * SAT,MON";
/** The approved UTC anchor for the four-weekly cycle: a Saturday, the day the weekly publish runs. */
const REFERENCE_ANCHOR_UTC = Date.UTC(2026, 11, 5);
/** One-time full refresh scheduled for the upcoming Saturday publish after open-data migration. */
const UPCOMING_FULL_REFRESH_UTC = Date.UTC(2027, 0, 2);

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

/** The full stop-directory census: every 28 days from the anchor. */
export function isReferenceStopCensusDue(at: Date): boolean {
  assertValidCadenceDate(at);
  const days = daysSinceAnchor(at);
  return days >= 0 && days % 28 === 0;
}

/** Refresh the TD GMB fare matrix every 28 days, offset by 14 days from the stop census. */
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

/** One-time full refresh for the upcoming Saturday publish (`2027-01-02` UTC). */
export function isUpcomingFullRefreshDue(at: Date): boolean {
  assertValidCadenceDate(at);
  const todayUtc = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  return todayUtc === UPCOMING_FULL_REFRESH_UTC;
}

/** The weekly source refresh: every Saturday from the approved anchor onward. */
export function isReferencePublishDue(at: Date): boolean {
  assertValidCadenceDate(at);
  return at.getUTCDay() === 6 && daysSinceAnchor(at) >= 0;
}

function atUtcSlot(at: Date, weekday: number, hour: number, minute: number): boolean {
  return at.getUTCDay() === weekday && at.getUTCHours() === hour && at.getUTCMinutes() === minute;
}

/*
 * Two Cloudflare expressions cover every standing cadence:
 *
 *   "0 * * * *"                         top of every hour: KMB workflow on even hours,
 *                                        CTB routine runtime + feed-watch on odd hours.
 *   "5,45 1,2 * * SAT,MON"              Saturday 01:45 reference publish and Monday 02:05 audit;
 *                                        the other listed combinations are deliberate no-ops.
 *
 * KMB and CTB therefore remain two-hourly and alternate at minute zero. Both runtime scans are
 * GitHub workflows so their JSON reports are available as Actions artifacts. The CTB Worker job
 * also probes the GTFS revision; its workflow runs a runtime shard even when that revision is
 * unchanged and gates only the expensive GTFS evaluation independently.
 */
export const SCHEDULED_JOBS: readonly ScheduledJob[] = [
  {
    cron: HOURLY_MONITORS_CRON,
    name: "kmb-final-unresolved-pattern-monitor",
    kind: "workflow",
    workflow: "kmb-gtfs-overlap-monitor.yml",
    cadence: "every two hours at minute 0 on even UTC hours; report uploaded by GitHub Actions",
    due: (at) => at.getUTCMinutes() === 0 && at.getUTCHours() % 2 === 0,
    inputs: (at) => ({ trigger: "worker-schedule", requested_at: at.toISOString() }),
  },
  {
    cron: HOURLY_MONITORS_CRON,
    name: "ctb-feed-watch",
    kind: "worker",
    cadence:
      "every two hours at minute 0 on odd UTC hours; rotating live-ETA shard plus GTFS revision probe",
    due: (at) => at.getUTCMinutes() === 0 && at.getUTCHours() % 2 === 1,
  },
  {
    cron: SATURDAY_MONDAY_CRON,
    name: "reference-data-publish",
    kind: "workflow",
    workflow: "publish-reference-data.yml",
    cadence:
      "Saturdays at 01:45 UTC; stop census and GMB fares alternate every 28 days; holidays every 84 days",
    due: (at) => atUtcSlot(at, 6, 1, 45) && isReferencePublishDue(at),
    inputs: (at) => {
      const fullRefresh = isUpcomingFullRefreshDue(at);
      const gmbDue = fullRefresh || isGmbFaresRefreshDue(at);
      return {
        trigger: "worker-schedule",
        requested_at: at.toISOString(),
        refresh_sources: true,
        force_full_run: fullRefresh,
        refresh_stop_directory: fullRefresh || isReferenceStopCensusDue(at),
        refresh_gmb_fares: gmbDue,
        publish_gmb_od: gmbDue,
        publish_reference_snapshot: true,
        refresh_public_holidays: fullRefresh || isPublicHolidaysRefreshDue(at),
      };
    },
  },
  {
    cron: SATURDAY_MONDAY_CRON,
    name: "dependency-audit",
    kind: "workflow",
    workflow: "security-audit.yml",
    cadence: "Mondays at 02:05 UTC",
    due: (at) => atUtcSlot(at, 1, 2, 5),
    inputs: (at) => ({ trigger: "worker-schedule", requested_at: at.toISOString() }),
  },
] as const;

/** Unique cron expressions the Worker answers to; the deployed config must declare these exactly. */
export const SCHEDULED_CRONS: readonly string[] = [
  ...new Set(SCHEDULED_JOBS.map((job) => job.cron)),
];

/** The job an expression starts at this scheduled time. Unowned grouped slots start no work. */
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

/** Ask GitHub to run one workflow, on the configured branch, with JSON inputs. */
export async function dispatchWorkflow(
  env: WorkflowDispatchEnv,
  workflow: string,
  inputs: Record<string, string | boolean>,
  fetcher: typeof fetch = fetch,
  timeoutMs = 8_000,
): Promise<WorkflowDispatchResult> {
  const repository = env.GITHUB_REPOSITORY?.trim();
  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!repository) return { ok: false, reason: "GITHUB_REPOSITORY is not configured." };
  if (!token) return { ok: false, reason: "GITHUB_DISPATCH_TOKEN is not configured." };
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
        "user-agent": "hketa-scheduled-workflow-dispatch/0.1",
        "x-github-api-version": "2022-11-28",
      },
      body: JSON.stringify({ ref, inputs }),
    });
    if (response.status === 204) return { ok: true, reason: `Dispatched ${workflow} on ${ref}.` };
    const body = (await response.text()).slice(0, 300);
    return { ok: false, reason: `GitHub refused the dispatch (HTTP ${response.status}): ${body}` };
  } catch (error) {
    return {
      ok: false,
      reason: `Dispatch request failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
