# Production deployment gates

**Role:** maintained operating guide for production releases and non-production branch feedback. GitHub Actions runs the full review gate on all branch pushes and pull requests; Cloudflare Workers Builds deploys production from `main` and can publish non-production previews when enabled in the Cloudflare project settings. The workflow files and Cloudflare settings together determine what actually runs.

## Release path

```text
Pull request to main
  → GitHub Actions: full review + Wrangler deployment dry run
  → GitHub branch rules require the passing CI check
  → merge to main
  → Cloudflare Workers Builds deploys production
```

The GitHub workflow does not deploy and needs no Cloudflare API token. Workers Builds does not wait for GitHub Actions by itself: the GitHub rule protecting `main` is what stops an unchecked commit from reaching the production branch. The CI run on a `main` push is post-merge visibility; it is not the pre-deployment gate. Non-production branch previews, if enabled, are also independent of this GitHub check and must be treated as unreviewed builds.

## GitHub setup — required

In the repository's **Settings → Rules → Rulesets** (or branch protection settings), protect `main` with:

- Require changes to arrive through a pull request.
- Require the status check **`CI / Full review (Node 22)`**.
- Require the branch to be up to date before merging.
- Block force pushes and deletion of `main`.
- Do not configure a bypass actor for routine pushes. If the repository uses a merge queue, keep the `merge_group` CI trigger enabled.

An approval-count requirement is a separate governance choice. It is not required for this automated gate, which permits a single-maintainer repository to merge its own passing PRs. If independent review is desired and available, require it separately.

The ready-to-apply repository ruleset is [`.github/main-branch-ruleset.json`](../.github/main-branch-ruleset.json). A repository administrator with ruleset-write access can create it using GitHub CLI from the repository root:

```sh
gh api --method POST /repos/warmaster726/HKETAv2/rulesets \
  --input .github/main-branch-ruleset.json
```

The ruleset pins the required status to GitHub Actions' integration and has no bypass actors. If a matching ruleset already exists, update that ruleset rather than creating a duplicate. The same settings can be applied in the GitHub UI.

Do not push release commits directly to `main`: direct pushes bypass the PR check and could start a Workers Build without the GitHub gate. Branch protection must be active before treating this path as protected.

## Cloudflare setup — production runner

Workers Builds must be connected to the repository in Cloudflare. Configure:

- **Production branch:** `main`
- **Root directory:** `/`
- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy`

The build command generates `apps/web/dist`, which is the static asset directory in [`wrangler.jsonc`](../wrangler.jsonc). Wrangler deploys that asset bundle and the Worker together. Keep the GitHub workflow as the quality gate; do not add a second GitHub Actions deployment workflow or Cloudflare credentials to GitHub Actions.

### Re-enable non-production preview deployments

The repository's GitHub CI is configured to run the full review on every branch push and pull request. To restore preview **deployments**, also enable them in the Cloudflare dashboard; this cannot be switched on by a repository commit:

1. Open the `hketa` Workers Builds project and its **Builds & deployments** settings.
2. Keep **Production branch** set to `main`.
3. Enable preview builds/deployments for **all non-production branches** (or the equivalent “all branches except production” option).
4. Keep the root build command `npm run build` and deploy command `npx wrangler deploy` for previews as well.
5. Push a test commit to a non-production branch and confirm both GitHub's `CI / Full review (Node 22)` and the corresponding Cloudflare preview build complete. Confirm the preview URL serves the app and uses the preview host rather than the production hostname.

`wrangler.jsonc` already defines the preview placement/cache behavior, but that block does **not** enable Workers Builds branch previews. The preview build is not gated on the GitHub Actions result, so treat every branch preview as untrusted and do not put secrets or production-only data in it. If Cloudflare's build integration is disconnected, reconnect it before expecting any branch to deploy. A successful GitHub check alone does not prove the Cloudflare connection or preview deployment.

## Configuration: secrets in the dashboard, everything else in the repository

No step in this release path needs a local Wrangler login. `wrangler.jsonc` is committed and
Cloudflare Workers Builds owns deployment, so the split is:

- **Committed in [`wrangler.jsonc`](../wrangler.jsonc):** the cron triggers, the optional KV binding,
  the `API_RATE_LIMITER` rate-limit binding (the relay abuse backstop — see
  [hardening.md](hardening.md)), and the non-secret variables `GITHUB_REPOSITORY`,
  `GITHUB_WORKFLOW_FILE` and `GITHUB_WORKFLOW_REF` under `vars`. Reviewed like code, and the same in
  every deploy.
- **Set in Workers & Pages → `hketa` → Settings → Variables and Secrets:** the
  `GITHUB_DISPATCH_TOKEN` secret, and nothing else by default.

The deployed Worker carries four cron triggers and is the repository's only clock — no workflow
declares a `schedule:` of its own. The routing table is
[`workers/api/src/scheduledJobs.ts`](../workers/api/src/scheduledJobs.ts):

| Cron | What the Worker does | Where the work runs |
|---|---|---|
| `0 */2 * * *` | KMB duplicate-pattern scan | in the Worker |
| `17 */2 * * *` | probes the TD feed revision and dispatches the Citybus pattern monitor when it moved | Worker decides, GitHub evaluates |
| `45 1 * * *` | daily check; dispatches the reference-data publisher on Sundays, with the full stop census every 28 days | Worker decides, GitHub publishes |
| `5 2 * * 1` | weekly dependency audit | Worker decides, GitHub audits |

The two dispatched jobs need a runner — a 180-minute credentialed data refresh, and `npm audit`
over a full checkout — so the Worker owns *when* and GitHub only owns *where*. A cron deployed
without a matching table entry logs `unknown-worker-schedule` and does nothing; a job whose day
gate says "not due" logs `scheduled-job-not-due`. `scripts/test/scheduled-jobs.test.mjs` walks the
cron list, the day gates and the dispatch request, and fails if a workflow re-adds a `schedule:`.

| Setting | Where | Required? | Effect if missing |
|---|---|---|---|
| `GITHUB_DISPATCH_TOKEN` | dashboard, secret | **yes**, for every schedule | scheduled handler logs the missing variable and dispatches nothing — which silently stops the Citybus monitor, the weekly publish and the weekly dependency audit |
| `GITHUB_REPOSITORY` | `wrangler.jsonc` `vars` | yes | same |
| `GITHUB_WORKFLOW_FILE` | `wrangler.jsonc` `vars` | no | defaults to the monitor workflow in code |
| `GITHUB_WORKFLOW_REF` | `wrangler.jsonc` `vars` | no | defaults to `main` in code |
| `FEED_WATCH` KV namespace | `wrangler.jsonc`, commented out | no | the Worker cannot suppress duplicate dispatches, so it dispatches nothing; the workflow's revision gate still controls evaluation |

### `keep_vars` — the deployment-drift guard

Wrangler treats the configuration file as the source of truth for plain environment variables and
**deletes every var it does not find there on each deploy**. Because deployments run from Workers
Builds on every merge to `main`, a variable added only in the dashboard survives until the next merge
and then disappears.

`"keep_vars": true` is set in [`wrangler.jsonc`](../wrangler.jsonc) so dashboard values are kept.
The trade-off is that a var removed from the file is no longer removed from the Worker — delete it in
the dashboard too. If the vars ever move wholly into the `vars` block, remove the flag first rather
than leaving two sources of truth. `scripts/test/wrangler-config.test.mjs` pins the flag, the
committed vars, the cron string, and the absence of any committed token, so a revert fails `npm test`
instead of the schedule.

### Bindings

The KV namespace is deliberately optional and its binding is **commented out**: an enabled binding
with an unresolved id makes `wrangler deploy` fail, which would block Workers Builds. The workflow's
cache-backed revision gate makes KV unnecessary; rationale and the opt-in steps are in
[the monitor guide](ctb-pattern-monitor.md#do-you-need-kv). A Worker deployed without the token still
serves the app normally — only the schedule is inert.

The `API_RATE_LIMITER` binding (`unsafe.bindings`, type `ratelimit`) is committed and active. It is
an abuse backstop for the relay and `/api` paths, deliberately generous for carrier NAT, and the
Worker fails open if it is missing or errors — a deployment without it still serves the app. Its
shape is pinned by `scripts/test/wrangler-config.test.mjs`; tuning guidance is in
[hardening.md](hardening.md).

`wrangler deploy --dry-run` in CI proves the cron triggers, the committed vars and any enabled
bindings parse. It does not prove the secret is set or that the token works; only a cron cycle's log
line does.

## What the CI job validates

`.github/workflows/ci.yml` runs on every pull request, merge-queue candidates, and pushes to every branch using Node 22 from `.nvmrc`. It runs:

1. `npm ci`
2. `npm run review:app` — all tests, typechecks, committed-data checks, route audit, and web production build
3. `npx wrangler deploy --dry-run` — validates Worker bundling and deployment configuration without publishing

No secrets are passed to these jobs. CI does not prove Cloudflare account access, production Worker health, live feed availability, or the Hong Kong-only production response from outside Hong Kong.

## First release after restoring Workers Builds

1. Apply and verify the `main` branch protection rules above.
2. Reconnect the repository in Cloudflare Workers Builds and verify the production branch/build/deploy settings.
3. Open a PR; wait for **`CI / Full review (Node 22)`** to pass, then merge.
4. Confirm the Cloudflare Workers Builds deployment completed for that merge commit. Check the Worker from a Hong Kong network; a non-Hong-Kong probe is expected to be rejected by the application region gate.
