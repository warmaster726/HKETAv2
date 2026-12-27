# Production deployment gates

**Role:** operating guide for production releases and optional non-production previews. GitHub Actions runs the full review gate on pull requests, merge-queue candidates, and branch pushes. Production deploys are a separate GitHub Actions job that depends on the passing review job and runs only for pushes to `main`.

## Release path

```text
Pull request to main
  → GitHub Actions: full review + Wrangler deployment dry run
  → GitHub branch rules require the passing CI check
  → merge to main
  → GitHub Actions repeats full review on the main commit
  → only after that review succeeds: deploy the same commit to Cloudflare Workers
```

The production deployment is now sequenced by `needs: review` in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). Pull-request and merge-queue runs never deploy. A `main` push deploys only after the full review, formatting checks, build, and Wrangler dry run all succeed. The web assets produced by the successful review job are uploaded and passed to the deploy job, so it deploys the checked build rather than rebuilding the front end. GitHub Actions needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to authenticate the deployment.

Cloudflare Workers Builds' Git integration starts from repository pushes; it does not wait for GitHub Actions checks. Therefore, do not leave it configured to run `wrangler deploy` for production. Disable or disconnect its production Git deployment before relying on this gate. Otherwise, an independent Git-triggered deployment could publish the same commit before CI finishes, bypassing this workflow. Optional preview builds may remain enabled for non-production branches, but they are not gated by GitHub CI and must be treated as unreviewed previews.

## GitHub setup — required

In the repository's **Settings → Rules → Rulesets** (or branch protection settings), protect `main` with:

- Require changes to arrive through a pull request.
- Require the status check **`CICD / Full review (Node 22)`**.
- Require the branch to be up to date before merging.
- Block force pushes and deletion of `main`.
- Do not configure a bypass actor for routine pushes. If the repository uses a merge queue, keep the `merge_group` CI trigger enabled.

An approval-count requirement is a separate governance choice. It is not required for this automated gate, which permits a single-maintainer repository to merge its own passing PRs. If independent review is desired and available, require it separately.

The ready-to-apply repository ruleset is [`.github/main-branch-ruleset.json`](../.github/main-branch-ruleset.json). A repository administrator with ruleset-write access can create it using GitHub CLI from the repository root:

```sh
REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
gh api --method POST "/repos/${REPO}/rulesets" --input .github/main-branch-ruleset.json
```

If a matching ruleset already exists, update it rather than creating a duplicate. The same settings can be applied in the GitHub UI. Branch protection is still valuable even though the deploy job itself waits for CI: it keeps unreviewed code out of `main` and makes the PR check the normal release gate.

## GitHub Actions setup — production deployment

Add these repository Actions secrets under **Settings → Secrets and variables → Actions**:

| Secret                  | Value                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | Account API token with the minimum permissions needed to deploy/edit Workers, scoped to the intended Cloudflare account |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account ID that owns the `hketa` Worker                                                                  |

Do not commit either value or print them in logs. The deploy job uses Cloudflare's `wrangler-action` only after the review job succeeds. The deploy job is serialized with a non-cancelling production concurrency group, and its asset artifact is tied to the exact commit SHA.

In Cloudflare **Workers & Pages → `hketa` → Settings → Builds**, disable/disconnect the production Git-triggered deployment (or otherwise ensure the production deploy command cannot publish). Workers Builds has no built-in wait-for-GitHub-checks gate. If the Git integration is retained only for previews, verify that the `main` branch cannot deploy to the active production Worker. This dashboard action cannot be enforced by a repository commit.

## Using your own repository or fork

If you fork or clone HKETA to deploy your own copy, CI still runs the full review on your
repository, but the production deploy job is restricted to the upstream repository
(`warmaster726/HKETAv2`) so a fork without Cloudflare secrets does not fail on `main`.

To deploy your own Worker:

1. Create your own Cloudflare Worker, KV namespace, and API token, and update the
   account-specific values in [`wrangler.jsonc`](../wrangler.jsonc): the `REFERENCE_DATA` KV
   namespace id, the Worker `name` if you want a different hostname, and `GITHUB_REPOSITORY`
   in `vars` (set it to your own `OWNER/REPO`). Remove or adjust the pinned HKUST placement
   if it does not suit you.
2. Update the repository guard in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
   (`github.repository == 'warmaster726/HKETAv2'`) to your repository, or delete the deploy
   job if you deploy another way.
3. Add your own `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and Worker
   `GITHUB_DISPATCH_TOKEN` secrets as described above. The scheduled workflow dispatch only
   runs when `GITHUB_REPOSITORY` and `GITHUB_DISPATCH_TOKEN` point at your repository.
4. Keep the Hong Kong access policy in mind. It is a product decision, not a licensing
   requirement; see [geo-restriction.md](geo-restriction.md). If you serve a different
   region, update `packages/core/src/region.ts`, the Worker gate, tests, and docs together.
5. The upstream data sources, operator endpoints, and their terms of use still apply to your
   deployment. See [NOTICE](../NOTICE) and [data-sources.md](data-sources.md).
6. **AGPL-3.0 source offer (required for a network deployment).** The code is licensed under
   AGPL-3.0-only. Section 13 requires that users interacting with your modified copy over a
   network can reach its corresponding source. The app footer already links to the source at
   `__SOURCE_REPO_URL__`, compiled from `VITE_SOURCE_URL` (default
   `https://github.com/warmaster726/HKETAv2`). Set `VITE_SOURCE_URL` to your own repository
   when you deploy modified code, or replace the footer link with an equivalent source offer.
   Do not remove the offer from a public deployment.

## Optional non-production previews

Cloudflare may continue to build previews for non-production branches if useful. The repository's `wrangler.jsonc` defines preview placement/cache behavior but does not enable Git previews itself. Confirm the Cloudflare dashboard is configured so preview builds cannot promote to the production Worker. Previews run independently of GitHub Actions and may start before CI finishes; treat them as unreviewed and do not put production-only secrets or data in them.

## Configuration: secrets in the dashboard, everything else in the repository

The Worker still needs its own dispatch secret, separate from the Actions deployment credentials:

- **Committed in [`wrangler.jsonc`](../wrangler.jsonc):** cron triggers, the optional KV binding, the `API_RATE_LIMITER` binding (the relay abuse backstop — see [hardening.md](hardening.md)), and non-secret variables `GITHUB_REPOSITORY` and `GITHUB_WORKFLOW_REF` under `vars`.
- **Set in Cloudflare Workers → `hketa` → Settings → Variables and Secrets:** `GITHUB_DISPATCH_TOKEN`, and nothing else by default.
- **Set in GitHub Actions secrets:** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, used only by the main-only deploy job.

The deployed Worker carries two grouped cron triggers and is the repository's only clock — no workflow declares a `schedule:` of its own. The routing table is [`workers/api/src/scheduledJobs.ts`](../workers/api/src/scheduledJobs.ts):

| Cron                   | Routed job(s)                                                                                  | Where the work runs                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `0 * * * *`            | KMB runtime scan on even UTC hours; Citybus runtime shard + GTFS probe on odd UTC hours        | Worker dispatches both to GitHub; the Citybus workflow independently gates GTFS refresh |
| `5,45 1,2 * * SAT,MON` | Reference publisher Saturday 01:45; dependency audit Monday 02:05; other listed slots are no-ops | Worker routes by exact UTC weekday/hour/minute; GitHub runs both workflows              |

KMB and Citybus therefore both start at minute zero in alternate hours. Both runtime workflows upload JSON report artifacts for inspection; Citybus rotates six runtime shards and gates only its GTFS refresh by revision. The Worker owns _when_ and GitHub owns the runner. A cron slot without a matching job gate logs `scheduled-job-not-due`; an expression absent from the routing table logs `unknown-worker-schedule`. `scripts/test/scheduled-jobs.test.mts` checks the grouped cron list, time-slot gates, dispatch requests, and that workflows do not re-add a separate `schedule:`.

| Setting                   | Where                           | Required?                   | Effect if missing                                                                                                                |
| ------------------------- | ------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_DISPATCH_TOKEN`   | Cloudflare dashboard, secret    | **yes**, for every schedule | scheduled handler logs the missing variable and dispatches nothing — stopping KMB, Citybus, weekly publish, and dependency audit |
| `GITHUB_REPOSITORY`       | `wrangler.jsonc` `vars`         | yes                         | workflow dispatch cannot resolve its repository                                                                                  |
| `GITHUB_WORKFLOW_REF`     | `wrangler.jsonc` `vars`         | no                          | defaults to `main` in code                                                                                                       |
| `FEED_WATCH` KV namespace | `wrangler.jsonc`, commented out | no                          | Optional Worker-side probe history is unavailable; routine runtime dispatch and the Actions-cached GTFS gate are unaffected      |

### `keep_vars` — the deployment-drift guard

Wrangler treats the configuration file as the source of truth for plain environment variables and **deletes every var it does not find there on each deploy**. `"keep_vars": true` is set in [`wrangler.jsonc`](../wrangler.jsonc) so dashboard values are kept. The trade-off is that a var removed from the file is no longer removed from the Worker — delete it in the dashboard too. If the vars ever move wholly into the `vars` block, remove the flag first rather than leaving two sources of truth. `scripts/test/wrangler-config.test.mts` pins the flag, committed vars, cron string, and absence of a committed token.

### Bindings

The KV namespace is deliberately optional and its binding is **commented out**: an enabled binding with an unresolved id makes `wrangler deploy` fail. It retains optional Worker-side probe history only; it never suppresses routine Citybus runtime dispatches, and the workflow's cache-backed GTFS gate makes it unnecessary. See [the monitor guide](ctb-pattern-monitor.md#configuration-and-deployment). A Worker deployed without the dispatch token still serves the app normally — only scheduled workflow dispatch is inert.

The `API_RATE_LIMITER` binding (`ratelimits`) is committed and active. It is an abuse backstop for the relay and `/api` paths, deliberately generous for carrier NAT, and the Worker fails open if it is missing or errors. Its shape is pinned by `scripts/test/wrangler-config.test.mts`; tuning guidance is in [hardening.md](hardening.md).

`wrangler deploy --dry-run` in CI proves the Worker bundle, cron triggers, committed vars, and enabled bindings parse. It does not prove that the Actions secrets are set, the token works, or the live Worker is healthy. Those are verified by the deploy result and a post-deploy health check.

## What CI and deployment validate

`.github/workflows/ci.yml` runs on pull requests, merge-queue candidates, and pushes to every branch using Node 22 from `.nvmrc`. The `review` job runs:

1. `npm ci`
2. `npm run format:check`
3. `npm run review:app` — tests, typechecks, committed-data checks, route audit, and web production build
4. `npx wrangler deploy --dry-run` — validates Worker bundling/configuration without publishing

Only a successful `review` on a push to `main` unlocks the `deploy` job. That job checks out the same SHA, downloads the reviewed web assets, and publishes via Wrangler. PR and merge-queue events never deploy. CI cannot prove production Worker health, live feed availability, or the Hong Kong-only production response from outside Hong Kong.

## First release with the CI-gated deploy

1. Add the two GitHub Actions secrets above, using a narrowly scoped Cloudflare API token.
2. Disable/disconnect Cloudflare's production Git-triggered `wrangler deploy`; optionally retain isolated non-production previews.
3. Apply and verify `main` branch protection.
4. Open a PR and wait for **`CICD / Full review (Node 22)`** to pass. After merge, confirm the `Deploy production Worker` job starts only after the full review passes.
5. Confirm the Cloudflare deployment version corresponds to the merged commit and check the Worker from a Hong Kong network; a non-Hong-Kong probe is expected to be rejected by the application region gate.
