# Citybus pattern-resolution monitor

The `Citybus pattern monitor` workflow (`.github/workflows/ctb-pattern-monitor.yml`) is a blocking QA gate for Citybus GTFS-to-catalogue crosswalk regressions.

## The two halves, and which one you configure

| | Where it runs | What it decides | Configuration |
|---|---|---|---|
| **Scheduler** | Cloudflare Worker cron, `0 * * * *` on odd UTC hours | *Start the workflow* | none; optional KV suppresses unchanged dispatches |
| **Revision gate** | the workflow itself | *Did the feed move?* | none — a GitHub Actions cache |
| **Evaluation** | the workflow itself | *Do the patterns still resolve?* | none |

The expensive part — downloading the TD English headway feed (`stop_times.txt` alone was about 51 MB in the `2026-11-18` revision), rebuilding the crosswalk, running the tests — needs Node, the repository's test files and more CPU than a Worker invocation gets. So it never runs at the edge.

The cheap question is "did the feed change?", and it only needs one request for a one-row CSV. **That decision runs in the workflow too**, not in the Worker: the durable baseline is a GitHub Actions cache entry, which means no Cloudflare KV namespace, no second account, and a baseline that is visible and auditable in the Actions UI. The Worker's only job is to make sure something asks periodically.

## When it runs

- At odd UTC hours (01:00, 03:00, …), the Worker probes the revision marker and dispatches the Citybus workflow. Even UTC hours are reserved for the KMB workflow. This works without KV, which is the default; if `FEED_WATCH` is bound, the Worker can suppress dispatches for revisions it has already sent. A failed Worker-side probe does not block the dispatch; the workflow probes independently.
- **Worker dispatches and ordinary manual runs** re-check the revision against the Actions-cache baseline. If it has not moved, the workflow stops before refresh: no GTFS download and no focused tests. Thus the default still creates an Actions run every two hours, but does not repeat the expensive evaluation for an unchanged feed.
- **Forced manual runs** (`force_evaluate=true`) still read the revision marker, but bypass the unchanged-revision skip. That lets a successful forced evaluation record the revision it actually checked. `simulate_failure=true` deliberately fails the gate to test alerting.
- Code changes on pull requests and pushes do not start this monitor. The repository's ordinary CI still validates those changes; this separate monitor runs only when dispatched by the Worker or started manually.

Dispatched and manual runs create or update one deduplicated issue titled **[Citybus pattern monitor] Resolution gate failed**, assigned to the repository owner. The issue body is refreshed with the latest diagnostic output; a later clean evaluation comments on and closes it.

## Why not a GitHub cron

No workflow in this repository carries a `schedule:`; every cadence is a Cloudflare Worker cron
routed by [`scheduledJobs.ts`](../workers/api/src/scheduledJobs.ts). The measurement below is why
that rule exists rather than being a preference.

GitHub cron does not run on its schedule under load. Measured on this repository over the 33 hours to 2026-12-01, a `17 * * * *` trigger produced **four** runs (gaps of 5.7 h, 12.1 h, 15.4 h), each about 35 s, and every one rebuilt the same unchanged artifact. The Worker schedule asks often; the workflow's revision gate keeps the expensive work to about one run a day.

## Do you need KV?

**No.** This was the open question, so here is the reasoning and the trade-off.

The revision gate needs a durable store for one value: the last revision that was evaluated. KV was the first choice; it is now optional because the cache entry does the job.

| | GitHub Actions cache (current) | Cloudflare KV (optional) |
|---|---|---|
| Stores the baseline | yes — `.cache/feed-watch/state.json` | yes — key `td-headway-revision` |
| Required configuration | none | create a namespace, put its id in `wrangler.jsonc` |
| Blocks `wrangler deploy` if unset | no | **yes** — Wrangler rejects an unresolved id |
| Extra account/knowledge needed | none | Cloudflare dashboard |
| Visible to review | yes, in the Actions log and cache UI | no |
| Prevents duplicate runs while one is in flight | no | **yes** |
| Prevents *missed* evaluations | yes | yes |

The one thing KV does that the Actions cache cannot is stop the Worker from starting a short workflow run for an unchanged revision. The workflow's `concurrency` group serialises runs (`cancel-in-progress: false`), and the Actions-cache gate skips the expensive refresh and tests. The trade-off without KV is a lightweight workflow run every two hours; the trade-off with KV is an extra Cloudflare binding that can block deployment if misconfigured. So KV remains an optional optimization and is off by default.

### Enabling KV (optional, for run suppression)

Only if you see duplicate dispatches in practice:

1. **Cloudflare dashboard → Storage & Databases → KV → Create namespace.** Name it `feed-watch`. Copy the generated id.
2. **Open `wrangler.jsonc`** and uncomment the `kv_namespaces` block at the end of the file, replacing `<namespace id from the dashboard>` with the id. Commit and merge that change.
3. After merge, the main-only GitHub Actions deploy job must succeed after its review gate. The next cron cycle can then suppress duplicates.

The Worker also needs `GITHUB_REPOSITORY` and `GITHUB_DISPATCH_TOKEN` before it dispatches anything at all — see below. Those are required for the schedule regardless of KV.

## Configuration

Everything here is done in a browser. No CLI is required, and none of it touches the repository.

### Step 1 — a GitHub token the Worker can use

The Worker needs its own credential; it cannot borrow a workflow's `GITHUB_TOKEN`.

1. Go to **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Repository access:** *Only select repositories* → `HKETAv2`.
3. **Permissions → Repository permissions → Actions:** *Read and write*. This is the one that dispatches the workflow. Leave everything else at *No access*.
4. **Expiration:** set a date you will remember. A lapsed token makes the trigger fail closed — it logs the failure every cycle and dispatches nothing — so put the renewal in the same place you track certificate renewals.
5. Generate and copy the token. It is shown once.

A classic token with `repo` and `workflow` scope also works but grants far more than needed.

### Step 2 — add the token as a Worker secret

**Cloudflare dashboard → Workers & Pages → `hketa` → Settings → Variables and Secrets → Add.**

| Name | Type | Value |
|---|---|---|
| `GITHUB_DISPATCH_TOKEN` | **Secret** (Encrypt) | the token from step 1 |

Use *Secret* so the dashboard never displays it again. Then **Save and deploy**.

**Nothing else is a dashboard variable.** The repository and dispatch ref are committed in
[`wrangler.jsonc`](../wrangler.jsonc) under `vars`, so they are reviewed and versioned like the code.
The workflow filename is not configurable: `feedWatch.ts` dispatches the fixed
`ctb-pattern-monitor.yml` workflow.

| Variable | Source | Value |
|---|---|---|
| `GITHUB_REPOSITORY` | `wrangler.jsonc` `vars` | `warmaster726/HKETAv2` |
| `GITHUB_WORKFLOW_REF` | `wrangler.jsonc` `vars` | `main` |

Do not set these in the dashboard as well. A committed value overrides the dashboard copy on the
next deploy, with no log line saying so.

#### Why `keep_vars` is in the configuration

Wrangler treats `wrangler.jsonc` as the source of truth for plain environment variables: on every
deploy it **deletes the vars it does not find there**, including ones added in the dashboard.
The main-only GitHub Actions deployment uses Wrangler after the review gate. Without
`keep_vars`, an uncommitted dashboard variable can be removed by the next deployment.

`"keep_vars": true` is therefore set in [`wrangler.jsonc`](../wrangler.jsonc). It makes vars
additive — the committed `vars` are still applied, and anything set in the dashboard is left
alone. Secrets were never affected; a deploy does not delete them.

The trade-off: a variable **removed** from `wrangler.jsonc` is no longer removed from the Worker, so
delete it in the dashboard too. If an older deployment has a dashboard `GITHUB_WORKFLOW_FILE` value,
remove it there as cleanup; the Worker no longer reads that setting. `scripts/test/wrangler-config.test.mts`
pins `keep_vars`, the committed vars, and the absence of any committed token.

#### Changing a value for a branch test

`GITHUB_WORKFLOW_REF` cannot be changed in the dashboard, because the committed `main` value wins.
To test a branch before merging, either:

- run the workflow by hand from the Actions tab with that branch selected, or
- temporarily edit `vars` in `wrangler.jsonc` on the branch, deploy it, and revert before merging.
  Do not merge a branch value.

### Step 3 — confirm the cron trigger is deployed

**Cloudflare dashboard → Workers & Pages → `hketa` → Settings → Triggers.** The repository now
uses two grouped Worker cron expressions from `wrangler.jsonc` — Worker triggers, not GitHub
schedules. The hourly monitor expression is:

```
0 * * * *    Cron Trigger (odd UTC hours route to Citybus)
```

If it is missing, the deployed version predates this change; merge the fix to `main` and let the CI-gated deployment complete.

### Step 4 — check that it works

**Read the Worker's log.** **Workers & Pages → `hketa` → Logs** (real-time) shows one line per cron cycle:

```text
feed-watch cron="0 * * * *" at=2026-12-01T09:00:00.000Z outcome=scheduled revision=2026-11-18 previous=none dispatch=true :: FEED_WATCH is not bound; dispatching this cycle and relying on the workflow's cached revision gate to skip unchanged feeds. Dispatched ctb-pattern-monitor.yml on main.
```

| `outcome` | Meaning | dispatch |
|---|---|---|
| `scheduled` | KV is absent; the Worker dispatched and the workflow cache decides whether to evaluate | `true` |
| `first-observation` | KV is bound and has no baseline; dispatch once | `true` |
| `changed` | KV is bound and the revision moved forward | `true` |
| `unchanged` | KV is bound and the revision matches the last dispatch | `false` |
| `older-revision` | the mirror served an older date; KV baseline kept | `false` |
| `unreadable` | the marker was not a valid ISO date while KV is bound | `false` |
| `unreachable` | the probe failed while KV is bound | `false` |
| `dispatch-failed` | GitHub refused the scheduled dispatch | `false` |

`outcome=scheduled` with `dispatch=true` is the expected default without KV. A workflow run should appear every odd UTC hour; unchanged revisions are skipped inside that workflow before the GTFS refresh and focused tests.

**Read the workflow run.** When a dispatch does happen, the run appears in **GitHub → Actions → Citybus pattern monitor**, triggered by the token owner. Open the run and read the summary table:

| field | value |
|---|---|
| Requested by | `feed-revision` |
| Dispatcher-observed revision | `2026-11-18` |
| Dispatcher requested at | `…` |

Then read the steps and the **Citybus pattern monitor — rolling 7 days** section appended to the run summary:

- **Decide whether the feed revision moved** prints `outcome=… should_evaluate=…`. If it says `should_evaluate=false`, the next step prints *No evaluation: the feed revision has not moved* and the run ends green in about 30 seconds. That is a successful skip, not a failure.
- **Refresh Citybus schedules and run focused resolution checks** only runs when the revision gate requests evaluation or `force_evaluate=true`. It prints a `PASSED:`/`FAILED:` line per check.
- **Build rolling seven-day Citybus report** restores the previous run's `ctb-weekly-report` artifact, merges this run's structured result, and removes runs outside a seven-day window. The summary and artifact therefore show collective evaluations, failures and unchanged skips for the whole workflow, not only the current run. Runs are deduplicated by Actions run id; the summary shows recent runs and the JSON artifact holds the complete window.
- **Record the evaluated revision** and **Save the feed-revision baseline** run only after a clean evaluation. If they are skipped, the evaluation either failed or was not required — either way the revision is *not* marked done, and the next trigger retries it.

Each run uploads `ctb-weekly-report` (JSON plus Markdown) and its own `ctb-pattern-monitor-<run-id>` diagnostic artifact, all with a seven-day retention period.

**Prove the whole path without waiting.** **Actions → Citybus pattern monitor → Run workflow → `force_evaluate` ✔ → Run workflow.** This skips the revision check and runs the evaluation immediately.

## The branch trap

`GITHUB_WORKFLOW_REF` is `main` in `wrangler.jsonc`, and GitHub reads `workflow_dispatch` inputs **from the ref it dispatches**. Two consequences:

- Until this change is merged, `main`'s workflow declares the old input set. The Worker sends `force_evaluate`/`trigger`/`revision`/`requested_at`, and an undeclared input is refused with **HTTP 422 `Unexpected inputs provided to workflow`**. The cycle logs it and retries later; nothing is corrupted, but no run starts.
- To exercise a branch before merging, run the workflow by hand from the Actions tab with that branch selected. Overriding the ref for the deployed Worker means temporarily editing `vars` in `wrangler.jsonc` on that branch — a dashboard override will not work, because the committed value wins on the next deploy.

After the merge, `main` declares the inputs and the committed value is correct.

## Where the state lives

| State | Stored in | Written when | If lost |
|---|---|---|---|
| Last evaluated revision | `.cache/feed-watch/state.json`, saved as a GitHub Actions cache entry | after a clean evaluation only | one extra evaluation, never a missed one |
| Last dispatched revision (optional) | KV key `td-headway-revision` | after GitHub accepts a dispatch | one duplicate dispatch |

The baseline is deliberately advanced **only after a clean evaluation**. A failed refresh, a broken test or a cancelled run leaves it unchanged, so the next trigger retries instead of remembering a broken run as done. The record step also refuses to move the baseline backwards, which is what an older overlapping run would otherwise do.

Action caches expire after about seven days of no reads. A miss costs one extra evaluation, and the run still writes a fresh entry, so the schedule self-heals.

## Gate checks

Each evaluating run installs the locked dependencies, rebuilds the Citybus crosswalk from the published TD English GTFS feed, then checks:

1. Catalogue pattern mapping coverage agrees with the schedule artifact and route index.
2. No catalogue-pattern crosswalk is left ambiguous after applying the approved unique, strict-dominant, and exact-equivalent rules.
3. Attached schedule profiles have the expected Citybus namespace, native ordered calls, a 25% journey-duration tolerance, and usable journey-duration evidence.
4. Focused crosswalk, core schedule/resolution, and web following tests pass.

Expected `no exact GTFS route` and `no ordered stop-sequence match` cases are summarized but are **not** gate failures. A many-to-one GTFS-record-to-catalogue-pattern mapping is allowed. This keeps the gate focused on catalogue-pattern ambiguity and broken evidence, rather than raw GTFS record counts.

## Scope and limitation

This monitor checks the latest published schedule feed and the repository's current Citybus catalogue. It does not poll every live Citybus ETA, and it cannot detect unreported browser-only runtime incidents. A separate privacy-safe telemetry path would be needed to open issues from actual rider sessions; no such event sink is currently part of this app.

Two limits follow from the design and are not defects to work around:

- **Revision detection is day-granular.** `DATA_LAST_UPDATED_DATE.csv` carries a date, not a timestamp or hash. Two publishes on one day are indistinguishable by this probe; the next day's revision still triggers, and a same-day republication is picked by the pull-request/push checks or a manual run with `force_evaluate`.
- **A probe is not evidence.** A moved revision starts an evaluation; it is not proof that a pattern changed. An unchanged revision is not proof the shipped artifact is still correct. The gate's own checks remain the only source of truth.
