# Automatic testing

**Role:** maintained guide to local validation, CI, and the limits of automated checks. The
actual command list is defined by `package.json` and `.github/workflows/`; update this page when
either changes. Use the [documentation index](README.md) to find adjacent behavior/data references.

Requires Node.js **22.12 or newer** (see `package.json` and `.nvmrc`). CI uses the Node 22 line; Node 24 is supported but is not a required test target.

## Validation levels

| Level | Where | Trigger | What it runs |
|---|---|---|---|
| Layer-focused checks | this checkout | Each feature layer | Only tests and audits that cover the changed behavior; use the relevant workspace typecheck/build when its contract changes |
| CI smoke | GitHub Actions, `.github/workflows/ci.yml` | Push to `main`, pull request | `npm ci`, then `npm run review:smoke` on Node 22 |
| Full regression review | this checkout | Integration or final publication checkpoint | `npm run review:app` — all suites, data checks, route audit and build |

Layer work does **not** require the full test suite on every change. A defect isolated to an
untouched feature may be accepted temporarily; record it as unverified/deferred rather than
claiming that feature is correct. Run `npm run data:check` and `npm run audit:routes` when the
layer changes generated data or route-catalogue behavior. The full review remains available for
integration and publication checkpoints, not as a per-layer gate.

The CI smoke command checks workspace types and builds the web app; it is not a regression suite
and does not prove untouched features work. The manual deploy workflow
(`.github/workflows/deploy.yml`) builds only when triggered. Cloudflare Workers Builds remains
the main deployment path.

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
| Build scripts | `node --import tsx --test scripts/test/*.test.mjs` | data builders, listing audits, boarding endpoints |
| `@hkbus/core` | `tsx --test test/*.test.ts` | adapters, matching, translations, and Hong Kong region decisions |
| `@hkbus/domain` | `tsx --test test/*.test.ts` | identity, fares, rows, joint pairs, saved-board rules |
| `@hkbus/web` | `vitest run` | React views, Worker access gate, query behaviour, i18n coverage |

Every operator is covered by the same tests: KMB/LWB, Citybus, NLB and green minibuses. There
are no per-route test exceptions; the 84M, 969, 12A and 103 fixtures exist because they are
recurring ambiguity shapes, not because those routes are special-cased at runtime.

### 2. `npm run typecheck`

Runs `tsc --noEmit` in every workspace that declares a typecheck script, then checks the production
build, refresh, audit and library scripts with `tsc --noEmit -p scripts/tsconfig.json`. A type error
fails the gate even when the runtime tests pass. The five Node test files stay `.mjs`; `tsx` is
preloaded so they can continue importing the migrated TypeScript libraries through small `.mjs`
compatibility entries.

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
