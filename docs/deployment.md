# Production deployment gates

**Role:** maintained operating guide for the production release path. GitHub Actions validates and gates merges; Cloudflare Workers Builds builds and deploys the production Worker. The workflow files and Cloudflare project settings determine what actually runs.

## Release path

```text
Pull request to main
  → GitHub Actions: full review + Wrangler deployment dry run
  → GitHub branch rules require the passing CI check
  → merge to main
  → Cloudflare Workers Builds deploys production
```

The GitHub workflow does not deploy and needs no Cloudflare API token. Workers Builds does not wait for GitHub Actions by itself: the GitHub rule protecting `main` is what stops an unchecked commit from reaching the production branch. The CI run on a `main` push is post-merge visibility; it is not the pre-deployment gate.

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

Preview deployments from non-production branches are optional. If enabled, they are not covered by the production `main` ruleset and must be treated as untrusted preview builds; disable them if every Worker deployment must be preceded by a passing GitHub check.

The repository handoff recorded that the previous Worker was deleted and the Workers Builds Git connection disconnected. Reconnect/restore those Cloudflare settings before expecting a push to `main` to deploy. A successful GitHub check alone does not restore or prove the Cloudflare connection.

## Configuration is done in the dashboard, not the CLI

Nothing in this release path needs a local Wrangler login. `wrangler.jsonc` is committed and
Cloudflare Workers Builds owns deployment, so the only things an operator sets by hand are Worker
variables and secrets, in **Workers & Pages → `hketa` → Settings → Variables and Secrets**.

The deployed Worker carries one cron trigger, `17 */2 * * *`, declared under `triggers.crons` in
[`wrangler.jsonc`](../wrangler.jsonc). Its `scheduled` handler probes the TD feed's revision marker
and dispatches the Citybus pattern workflow; it serves no page and does not run the evaluation.

| Setting | Required? | Effect if missing |
|---|---|---|
| `GITHUB_DISPATCH_TOKEN` (secret) | **yes**, for the schedule | scheduled handler logs the missing variable and dispatches nothing |
| `GITHUB_REPOSITORY` (text) | **yes**, for the schedule | same |
| `FEED_WATCH` KV namespace | no | the Worker cannot suppress duplicate dispatches, so it dispatches nothing; the workflow's own revision gate still controls evaluation |
| `GITHUB_WORKFLOW_REF` | no (defaults to `main`) | — |

The KV namespace is deliberately optional and its binding is **commented out** in `wrangler.jsonc`.
An enabled binding with an unresolved id makes `wrangler deploy` fail, which would block Workers
Builds; the workflow's cache-backed revision gate makes it unnecessary. Rationale and the opt-in
steps are in [the monitor guide](ctb-pattern-monitor.md#do-you-need-kv). A Worker deployed without
the variables still serves the app normally — only the schedule is inert.

`wrangler deploy --dry-run` in CI proves the cron trigger and any enabled bindings parse. It does
not prove that the variables are set or that the token works; only a cron cycle's log line does.

## What the CI job validates

`.github/workflows/ci.yml` runs on pull requests to `main`, merge-queue candidates, and pushes to `main` using Node 22 from `.nvmrc`. It runs:

1. `npm ci`
2. `npm run review:app` — all tests, typechecks, committed-data checks, route audit, and web production build
3. `npx wrangler deploy --dry-run` — validates Worker bundling and deployment configuration without publishing

No secrets are passed to these jobs. CI does not prove Cloudflare account access, production Worker health, live feed availability, or the Hong Kong-only production response from outside Hong Kong.

## First release after restoring Workers Builds

1. Apply and verify the `main` branch protection rules above.
2. Reconnect the repository in Cloudflare Workers Builds and verify the production branch/build/deploy settings.
3. Open a PR; wait for **`CI / Full review (Node 22)`** to pass, then merge.
4. Confirm the Cloudflare Workers Builds deployment completed for that merge commit. Check the Worker from a Hong Kong network; a non-Hong-Kong probe is expected to be rejected by the application region gate.
