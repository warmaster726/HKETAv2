# Automatic testing

**Role:** maintained guide to local validation, CI, and the limits of automated checks. The
actual command list is defined by `package.json` and `.github/workflows/`; update this page when
either changes. Use the [documentation index](README.md) to find adjacent behavior/data references.

Requires Node.js **22.12 or newer** (see `package.json` and `.nvmrc`). CI uses the Node 22 line.

## Commit identity — mandatory

Real-world contributors and `arena-agent` are both valid author and committer identities. The
only rejected identity is one containing the standalone token **`bot`** (case-insensitive) in its
name or email. Configure Git with the identity you want attributed to your work; bot identities
are not permitted.

Arena Agent Mode work uses the exact, lowercase GitHub-linked identity
**`arena-agent <297053741+arena-agent@users.noreply.github.com>`**. Public Arena-generated commits
from December 2026 use this name and noreply address, including
[AgriRent `9707fa0`](https://github.com/aniketjumde/AgriRent/commit/9707fa0) and
[Platforme_intelg_d-apprendre `57b103e`](https://github.com/SAMOU2/Platforme_intelg_d-apprendre/commit/57b103e).
Configure this checkout for Agent Mode work with:

```bash
git config --local user.name "arena-agent"
git config --local user.email "297053741+arena-agent@users.noreply.github.com"
```

After cloning, enable the tracked enforcement hooks once:

```bash
git config --local core.hooksPath .githooks
```

The `.githooks/commit-msg` hook rejects bot identities for the effective author or committer.
The `.githooks/pre-push` hook checks outgoing post-policy commits, including commits made with
hooks bypassed. CI runs `scripts/check-commit-identity.mts` over the pull-request, merge-group, or
push range as a second gate. History before the identity-policy checkpoint is grandfathered; every
commit after it must have non-bot author and committer identities. Do not use `--no-verify` or
disable the hooks to bypass the policy. The short operating rule is also in the repo
[`AGENTS.md`](../AGENTS.md) and workspace `/home/user/AGENTS.md`.

To check a range locally:

```bash
npm run check:commit-identity -- <base-sha> <head-sha>
```

## Validation levels

| Level | Where | Trigger | What it runs |
|---|---|---|---|
| Focused local check | this checkout | Only when it materially reduces risk or CI is unavailable/failing | Select the smallest check for the changed behavior; avoid rerunning the full CI suite during ordinary iterations |
| Worker schedule tests | this checkout, `scripts/test/scheduled-jobs.test.mts` | Included in `npm test` and run locally only when needed | Pins the `wrangler.jsonc` cron list to the routing table and checks time-slot gates and workflow dispatches |
| Full CI gate | GitHub Actions, `.github/workflows/ci.yml` | All pull requests, merge queue, pushes to every branch | `npm ci`, `npm run format:check`, `npm run review:app`, and `wrangler deploy --dry-run` on Node 22 |
| Dependency audit | GitHub Actions, `.github/workflows/security-audit.yml` | Manual dispatch and PRs touching dependency files; the weekly run is dispatched Monday 02:05 UTC by the grouped Cloudflare Worker cron `5,45 1,2 * * SUN,MON` | `npm audit --audit-level=high` on the production tree and the full tree; a scheduled failure opens a `security-audit` issue (see [hardening.md](hardening.md#supply-chain)) |
| Optional local full review | this checkout | Explicit user request, or CI unavailable/failing | `npm run review:app` — the same tests, typechecking, data checks, route audit and build that CI runs |

**Default local policy:** do not automatically run `npm test`, `npm run typecheck`, `npm run review:app`,
`npm run data:check`, `npm run audit:routes`, `npm run build`, or Wrangler's deploy dry-run during
ordinary development; CI will repeat those checks. Use focused local inspection or a narrow check
only when it materially reduces risk, and rely on the full CI result before integration. Do not
claim skipped checks passed. If CI is unavailable or reports a failure, investigate locally with
the smallest relevant command; run the full gate only when the user asks or the issue requires it.
Data/catalogue changes may warrant focused data validation, but do not run a broad refresh just to
obtain a test result.

GitHub Actions deploys production only in the main-only job that depends on the successful full
review. The web assets come from that same review run; Wrangler's dry run validates the Worker
bundle before deployment. The required Cloudflare credentials and dashboard switch-off steps are
in the [deployment gate guide](deployment.md).

## Formatting convention

The shared Prettier configuration and `.editorconfig` define source formatting across TypeScript,
JavaScript, CSS, HTML, JSON/JSONC configuration, and GitHub workflow YAML. Generated data, lockfiles,
build output, and historical audit captures are excluded. `npm run format` applies the convention;
`npm run format:check` is enforced in CI before the behavioral review gate. Formatting is mechanical:
it must not be used to conceal behavioral changes in a cleanup commit.

## `npm run review:smoke`

A minimal compile/build check, stopping at the first failure:

```text
npm run typecheck
npm run build
```

## `npm run review:app`

The optional full regression review runs these steps in order, stopping at the first failure:

```text
npm test
npm run typecheck
npm run data:check
npm run audit:routes
npm run build
```

### 1. `npm test`

Four suites, run in this order:

| Suite | Command | Covers |
|---|---|---|
| Build scripts | `node --import tsx --test scripts/test/*.test.mts` | data builders, listing audits, boarding endpoints |
| `@hkbus/core` | `tsx --test test/*.test.ts` | adapters, matching, translations, and Hong Kong region decisions |
| `@hkbus/domain` | `tsx --test test/*.test.ts` | identity, fares, rows, joint pairs, saved-board rules |
| `@hkbus/web` | `vitest run` | React views, Worker access gate, edge hardening, network resilience, error boundary, i18n coverage |

Every operator is covered by the same tests: KMB/LWB, Citybus, NLB and green minibuses. There
are no per-route test exceptions; the 84M, 969, 12A and 103 fixtures exist because they are
recurring ambiguity shapes, not because those routes are special-cased at runtime.

### 2. `npm run typecheck`

Runs `tsc --noEmit` in every workspace that declares a typecheck script, then checks the production
build, refresh, audit, library and script-test files with `tsc --noEmit -p scripts/tsconfig.json`.
A type error fails the gate even when the runtime tests pass.

### 3. `npm run data:check`

Validates the committed generated data (`data/*.json`) against its own invariants and against the
checked-in source conventions: no dangling stop or route references, fare tables, holiday lists and
variant catalogues internally consistent. It is the gate that catches a half-finished
`data:refresh`, not a live difference from the operators' servers.

### 4. `npm run audit:routes`

Checks route-catalogue listing behaviour and duplicate detection: the KMB/LWB duplicate-path
signature includes the native service type; the Citybus duplicate-path audit keeps its own
signature. A run prints the counts it examined, so a silently empty audit is visible.

### 5. `npm run build`

A production Vite build of the web app. It proves the bundle compiles; the Vite chunk-size warning
is expected and is not a failure.

The reference-data publisher deliberately does **not** repeat `review:app`. It runs from the same
reviewed `main` commit, so repeating tests, typechecks, data checks, route audits or the web build
would only duplicate this gate. Publication keeps its own non-overlapping safeguards: complete
source-snapshot validation, staged release validation, exact candidate byte/hash/schema checks,
KV read-back before the active pointer moves, and the independent release guard.

## The Citybus pattern monitor is separate from the review gate

The `Citybus pattern monitor` workflow is not part of `npm run review:app` and is not triggered by
a GitHub schedule. The Cloudflare Worker feed watch (`workers/api/src/feedWatch.ts`) dispatches on
odd UTC hours. Every dispatch runs a rotating live-ETA runtime shard; six shards cover the target
set over twelve hours. The workflow's independent cached revision gate skips only the expensive
GTFS refresh and focused tests when the feed is unchanged. Optional `FEED_WATCH` KV retains probe
history and never suppresses the routine runtime dispatch. See [the monitor guide](ctb-pattern-monitor.md).

The GTFS decision rules live in `packages/core/src/feedRevision.ts` and are pinned by
`packages/core/test/feedRevision.test.ts`. The durable side — reading the cached baseline,
probing, and recording only after a clean GTFS evaluation — is `scripts/lib/feed-revision.mts`,
pinned by `scripts/test/feed-revision.test.mts`. The Worker handler is pinned by
`apps/web/test/feed-watch.test.ts`, which stubs the clock, KV and GitHub API and checks that
runtime-only dispatches do not advance the GTFS baseline. Runtime grouping/collection is pinned by
`packages/core/test/ctbRuntimeDuplicates.test.ts` and `scripts/test/ctb-runtime-monitor.test.mts`;
weekly aggregation and workflow routing have their own focused tests. These tests use synthetic or
mocked responses; none reaches the live Citybus feed. The GTFS evaluation baseline is an
Actions-cached file.

`scripts/test/wrangler-config.test.mts` pins the deployment configuration itself: `keep_vars` (a
deploy deletes dashboard vars without it), the committed `vars`, the cron string, and the absence
of any committed token. A revert of those settings fails `npm test` rather than the schedule.

## What the gate cannot prove

- **The deployed site.** The local gate and CI review job build and test the repository; a separate
  main-only CI job deploys after review. A passing review alone does not prove that deployment
  succeeded or that the live Worker is healthy.
- **Live operator behaviour.** Every feed test uses captured or synthetic responses. Fares,
  patterns and duplicated advertisements change without notice; the committed fixtures are
  evidence about the past.
- **Rendering.** Web tests render static markup from React. They do not open a browser, so they
  cannot catch layout, focus, scroll or real-network timing problems.
- **Data freshness.** `data:check` validates what is committed. Only `npm run data:refresh`
  re-fetches operator data, and it is run deliberately, not by the gate.

## Data refresh is separate

`npm run data:refresh` regenerates catalogues, fares, patterns, holidays, then runs `data:check`,
`audit:routes` and the full test suite. It is a maintenance action, not a test: it changes
committed files, needs network access and can take minutes. Do not run it inside the review gate.

## Adding or changing a check

1. Put the assertion in the suite that owns the rule — `scripts/test` for builders, `packages/core`
   for feed and matching rules, `packages/domain` for row and fare rules, `apps/web` for views.
2. Prefer a general rule over a route-specific example. If a real route is used as a fixture, say
   in the test why that shape is being pinned.
3. If the change alters a documented rule, update `docs/logic-spec.md` in the same commit.
4. Avoid rerunning the full CI gate locally by default; rely on CI for the complete check. Run the
   narrowest relevant local check only when it materially reduces risk or CI is unavailable/failing.
   Do not describe checks skipped locally as passed; the full CI result remains required before
   integration.
