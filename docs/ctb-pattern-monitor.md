# Citybus pattern-resolution monitor

The `Citybus pattern monitor` workflow (`.github/workflows/ctb-pattern-monitor.yml`) is a blocking QA gate for Citybus GTFS-to-catalogue crosswalk regressions.

## When it runs

The gate has no GitHub `schedule:` trigger. Scheduled evaluations are started by the **Cloudflare Worker feed watch** in [`workers/api/src/feedWatch.ts`](../workers/api/src/feedWatch.ts), which asks the Transport Department's feed whether it changed and dispatches this workflow only when it did.

- The Worker's cron trigger is `17 */2 * * *` (every two hours), declared under `triggers.crons` in [`wrangler.jsonc`](../wrangler.jsonc).
- Each cycle makes **one small request** for `DATA_LAST_UPDATED_DATE.csv`, the feed's single-row revision marker. It does not download the feed: `stop_times.txt` alone was about 51 MB in the `2026-11-18` revision, and the full evaluation needs Node, the repository's tests and more CPU time than a Worker invocation is given.
- When the revision advances, the Worker calls GitHub's workflow-dispatch API for `ctb-pattern-monitor.yml` and records the revision only after GitHub accepts the request. A refused dispatch is retried on the next two-hour cycle rather than parked until the feed moves again.
- A revision that moves **backwards** (an older mirror copy, a rollback) does not dispatch and does not overwrite the stored baseline.
- An unreadable marker is treated as **unknown**, not as "no change" and not as a date; the stored baseline survives the failed probe.
- On demand through `workflow_dispatch`. Set `simulate_failure=true` only for an explicit alert-path test; it intentionally creates or updates the monitoring issue without changing the GTFS data.
- On relevant pull requests and pushes to `main` that change the resolver, Citybus schedule builder, route/stop data, or focused tests.

The dispatch carries `trigger`, `revision` and `requested_at` inputs. They are recorded in the run summary and the issue body for operations, and are **informational only**: the gate re-reads the feed from scratch, because the deployed Worker's revision is not evidence about the runner's checkout.

A pull request receives a failing check when the gate fails, but does not create a repository issue. Scheduled (Worker-dispatched) and manual runs create or update one deduplicated issue titled **[Citybus pattern monitor] Resolution gate failed**, assigned to the repository owner so they receive an issue-assignment notification (subject to GitHub notification settings). The issue body is refreshed with the latest diagnostic output; a later clean run comments on and closes it.

## Why the schedule moved off GitHub Actions

GitHub cron does not run on its schedule under load. Measured on this repository over the 33 hours to 2026-12-01, a `17 * * * *` trigger produced **four** runs (gaps of 5.7 h, 12.1 h and 15.4 h), each about 35 s. Every one of those runs rebuilt and re-counted the same unchanged artifact, because the feed's revision moves at most once a day.

The Worker schedule is the publisher's own cadence: the revision is probed often, but the expensive evaluation only runs when there is something new to evaluate. In practice that is about one dispatch a day instead of up to twelve.

## Configuration

The trigger degrades safely — it logs and dispatches nothing rather than guessing a repository — so these must be set for scheduled runs to arrive at all. Work through them in order: step 1 blocks deployment, and steps 2–3 unblock the schedule.

### 1. KV namespace (blocks deployment)

`wrangler.jsonc` declares the `FEED_WATCH` binding with a placeholder id. Wrangler resolves every KV id at deploy time and **rejects an id that does not exist**, so until this is done `npx wrangler deploy` fails and Workers Builds cannot ship `main`. Local `wrangler dev` and `--dry-run` are unaffected.

```sh
npx wrangler login          # browser OAuth; needs access to the hketa account
npx wrangler kv namespace create FEED_WATCH --binding FEED_WATCH --update-config
```

`--update-config` writes the real id into `wrangler.jsonc` for you. Without it, create the namespace and copy the id from the printed output into the `id` field by hand. `npx wrangler kv namespace list` shows the namespaces if you need to find it later.

The namespace holds one key, `td-headway-revision`. Losing the namespace, or its contents, costs one extra evaluation — never a missed one, because a missing baseline triggers a dispatch.

### 2. A GitHub token for dispatch

The Worker needs its own credential; it cannot use the workflow's `GITHUB_TOKEN`. Create a **fine-grained personal access token** (Settings → Developer settings → Personal access tokens → Fine-grained tokens) with:

| Field | Value |
|---|---|
| Resource owner | `warmaster726` (must be the repository owner, not an organisation the repo merely sits under) |
| Repository access | Only select repositories → `HKETAv2` |
| Repository permissions → **Actions** | **Read and write** — this is what dispatches the workflow |
| Everything else | No access |

A classic token with the `workflow`/`repo` scope also works, but grants far more than needed. Fine-grained tokens expire; note the expiry date, because a lapsed token makes the trigger fail closed (it logs `401` and retries every cycle rather than corrupting the baseline).

### 3. Worker variables

Set these on the Worker itself, then redeploy if the Worker was already live:

```sh
# Secret: never goes into wrangler.jsonc, never appears in a log line.
npx wrangler secret put GITHUB_DISPATCH_TOKEN

# Plain variable: not sensitive, but keeps the repo name out of the committed config.
npx wrangler secret put GITHUB_REPOSITORY      # value: warmaster726/HKETAv2
```

Secrets are read back only by the Worker. Alternatively add the non-sensitive ones under a `"vars": {}` block in `wrangler.jsonc` — but do **not** put the token there; that file is committed.

| Variable | Value | Required | Notes |
|---|---|---|---|
| `GITHUB_DISPATCH_TOKEN` | the fine-grained token above | yes | use `wrangler secret put` |
| `GITHUB_REPOSITORY` | `warmaster726/HKETAv2` | yes | `owner/repo`; if missing the cycle logs and sends nothing |
| `GITHUB_WORKFLOW_FILE` | `ctb-pattern-monitor.yml` | no | this is the default |
| `GITHUB_WORKFLOW_REF` | `main` | no | this is the default — see the branch trap below |
| `TD_GTFS_BASE` | `https://static.data.gov.hk/td/pt-headway-en` | no | override only if TD moves the feed |

### 4. Deploy and confirm

```sh
npm run build
npx wrangler deploy
```

The deploy output should list both bindings:

```text
Your Worker has access to the following bindings:
env.FEED_WATCH (<namespace id>)    KV Namespace
env.ASSETS                          Assets
```

Then watch a cycle with `npx wrangler tail hketa --format pretty`. The next scheduled cycle is at
minute 17 of an even hour; to avoid waiting, force one. Simplest reliable methods, in order of
preference:

1. **Cloudflare dashboard** → Workers & Pages → `hketa` → Triggers → the cron entry → *Run now*. This is the fastest way to exercise the deployed code.
2. **Wait for the next even-hour :17.** No CLI needed, but up to two hours away.
3. **Local simulation**, which proves the logic without touching production:

   ```sh
   npx wrangler dev --test-scheduled --var GITHUB_REPOSITORY:warmaster726/HKETAv2 \
     --var TD_GTFS_BASE:https://static.data.gov.hk/td/pt-headway-en
   # then, in another terminal:
   curl "http://localhost:8787/__scheduled?cron=17+*/2+*+*+*"
   ```

   Add `GITHUB_DISPATCH_TOKEN` through a `.dev.vars` file (git-ignored) rather than a flag. Without it the cycle still probes and reports, and logs `GITHUB_DISPATCH_TOKEN is not configured.` — which is the failure message to expect, not a bug.

### 5. The branch trap (read before testing on a branch)

`GITHUB_WORKFLOW_REF` defaults to `main`, and **GitHub resolves `workflow_dispatch` inputs from the ref it dispatches**, not from the workflow file the Worker author had in mind. Two consequences:

- Until this change is merged to `main`, `main`'s workflow still declares the old input set. The Worker sends `trigger`, `revision` and `requested_at`, and an undeclared input is refused with **HTTP 422 `Unexpected inputs provided to workflow`**. The cycle logs the refusal and retries next time; nothing is corrupted, but no evaluation starts.
- To test before merging, set `GITHUB_WORKFLOW_REF` on the *deployed* Worker to this branch name. The canonical `wrangler.jsonc` should not carry a branch name in it.

After the merge, `main` declares the inputs and the default ref is correct again.

## Verifying it works

Each cycle writes exactly one log line. Read it with `npx wrangler tail hketa`:

```text
feed-watch cron="17 */2 * * *" at=… outcome=unchanged revision=2026-11-18 previous=2026-11-18 dispatch=false :: Revision 2026-11-18 is already the one last evaluated.
```

| `outcome` | Meaning | Expected `dispatch` |
|---|---|---|
| `first-observation` | no baseline stored; this run records one and evaluates once | `true` |
| `changed` | the revision moved forward | `true` |
| `unchanged` | same revision as last evaluated — the common case | `false` |
| `older-revision` | the mirror served an older date; baseline kept | `false` |
| `unreadable` | the marker was not a valid ISO date; treated as unknown | `false` |
| `unreachable` | the probe request failed | `false` |

When `dispatch=true`, a run appears within seconds in the repository's Actions tab, triggered by you (the token owner) rather than by a schedule. Check the run summary: it echoes `Triggered by: feed-revision` and the observed revision, and states that the gate re-reads the feed rather than trusting them.

To read the stored baseline directly:

```sh
npx wrangler kv key get td-headway-revision --binding FEED_WATCH --text --remote
```

A healthy value looks like:

```json
{"lastEvaluatedRevision":"2026-11-18","lastDispatchedAt":"2026-12-01T08:17:04.112Z","lastProbe":{"at":"2026-12-01T08:17:04.112Z","outcome":"first-observation","revision":"2026-11-18"}}
```

If `lastEvaluatedRevision` stays `null` across cycles while `dispatch` is `false`, read `reason`: it names the failing piece (missing variable, `401`, `403`, `422`) rather than failing silently.

## Gate checks

Each run installs the locked dependencies, rebuilds the Citybus crosswalk from the latest published TD English GTFS feed, then checks:

1. Catalogue pattern mapping coverage agrees with the schedule artifact and route index.
2. No catalogue-pattern crosswalk is left ambiguous after applying the approved unique, strict-dominant, and exact-equivalent rules.
3. Attached schedule profiles have the expected Citybus namespace, native ordered calls, a 25% journey-duration tolerance, and usable journey-duration evidence.
4. Focused crosswalk, core schedule/resolution, and web following tests pass.

Expected `no exact GTFS route` and `no ordered stop-sequence match` cases are summarized but are **not** gate failures. A many-to-one GTFS-record-to-catalogue-pattern mapping is allowed. This keeps the gate focused on catalogue-pattern ambiguity and broken evidence, rather than raw GTFS record counts.

## Scope and limitation

This monitor checks the latest published schedule feed and the repository's current Citybus catalogue. It does not poll every live Citybus ETA, and it cannot detect unreported browser-only runtime incidents. A separate privacy-safe telemetry path would be needed to open issues from actual rider sessions; no such event sink is currently part of this app.

Two limits follow from the trigger design and are not defects to work around:

- **Revision detection is day-granular.** `DATA_LAST_UPDATED_DATE.csv` carries a date, not a timestamp or hash. Two publishes on one day are indistinguishable by this probe; the next day's revision still triggers. A same-day republication is picked up by the pull-request and push checks, or by a manual dispatch.
- **The probe proves nothing about content.** A moved revision dispatches an evaluation; it is not evidence that a pattern changed, and an unchanged revision is not evidence that the previously evaluated artifact is still correct. The gate's own checks remain the only source of truth.
