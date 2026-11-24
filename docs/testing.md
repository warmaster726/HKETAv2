# Automatic testing

**Role:** maintained guide to local validation, CI, and the limits of automated checks. The
actual command list is defined by `package.json` and `.github/workflows/`; update this page when
either changes. Use the [documentation index](README.md) to find adjacent behavior/data references.

Requires Node.js **24 or newer** (see `package.json` and `.nvmrc`).

## The two levels

| Level | Where | Trigger | What it runs |
|---|---|---|---|
| Local review gate | this checkout | `npm run review:app` | everything below, in this order |
| CI | GitHub Actions, `.github/workflows/ci.yml` | push to `main`, pull request | `npm ci`, then `npm run review:app` |

CI runs the same command as a person at the checkout. There is one definition of the gate, in
`package.json`; CI does not keep its own shorter list. The manual deploy workflow
(`.github/workflows/deploy.yml`) also builds, but only when a person triggers it. Cloudflare
Workers Builds remains the main deployment path. The scheduled GitHub issue workflows are
separate from CI: they run on GitHub-hosted runners and use a narrow Worker OIDC exception plus
the protected bearer secret. Their trust conditions, thresholds, data-source completeness rules,
and setup requirements are in [runtime-ambiguity-reports.md](runtime-ambiguity-reports.md) and
[geo-restriction.md](geo-restriction.md).

## `npm run review:app`

One command, in order, stopping at the first failure:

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
| Build scripts and Worker API | `node --import tsx --test scripts/test/*.test.mjs` | data builders, listing audits, boarding endpoints, gated runtime-report intake/aggregation, protected summary pagination, and daily audit streaks |
| `@hkbus/core` | `tsx --test test/*.test.ts` | adapters, matching, translations, and Hong Kong region decisions |
| `@hkbus/domain` | `tsx --test test/*.test.ts` | identity, fares, rows, joint pairs, saved-board rules |
| `@hkbus/web` | `vitest run` | React views, runtime-report payload privacy, Worker access gate, query behaviour, i18n coverage |

Every operator is covered by the same tests: KMB/LWB, Citybus, NLB and green minibuses. There
are no per-route test exceptions; the 84M, 969, 12A and 103 fixtures exist because they are
recurring ambiguity shapes, not because those routes are special-cased at runtime.

### 2. `npm run typecheck`

Runs `tsc --noEmit` in every workspace that declares a typecheck script, then checks the production
build, refresh, audit and library scripts with `tsc --noEmit -p scripts/tsconfig.json`. A type error
fails the gate even when the runtime tests pass. The six Node test files stay `.mjs`; `tsx` is
preloaded so they can import the TypeScript libraries through small `.mjs` compatibility entries.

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

## What the gate cannot prove

- **The deployed site.** CI and the local gate build and test the repository. They do not deploy,
  and a passing gate says nothing about the Cloudflare build that is currently live.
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
4. Run `npm run review:app` before committing. A change that only passes `npm test` is not
   verified.
