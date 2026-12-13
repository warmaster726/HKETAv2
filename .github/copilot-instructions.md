# Copilot instructions

Follow the repository-wide contributor guidance in [`AGENTS.md`](../AGENTS.md). Before changing behavior, read the relevant maintained reference from [`docs/README.md`](../docs/README.md), then verify the owning implementation and tests. `package.json`, workflow files, source, tests, and committed data are authoritative; audit reports are date- and scope-bound snapshots.

## Build, test, and format

Use the Node version selected by `.nvmrc` (Node 22; `package.json` requires 22.12+) and npm workspaces.

```sh
npm ci
npm run dev                 # Vite web app
npm run worker:dev          # Combined Cloudflare Worker environment (build first)
npm run build               # Production web build
npm run format:check        # Prettier check
npm run typecheck
npm test                    # All scripts, core, domain, and web tests
npm run review:app          # Tests, typecheck, data checks, route audit, and web build
```

Run one test file with the runner that owns it:

```sh
npm run test -w @hkbus/web -- test/route-view.test.ts
npx tsx --test packages/core/test/departureResolution.test.ts
npx tsx --test packages/domain/test/rules.test.ts
node --import tsx --test scripts/test/scheduled-jobs.test.mts
```

Web tests use Vitest. Core, domain, and script tests use Node's test runner through `tsx`. CI runs `npm run format:check`, `npm run review:app`, and a Wrangler deploy dry-run on Node 22. Prefer the narrow relevant check locally; follow [`docs/testing.md`](../docs/testing.md) for when to run the full gate. Do not report skipped checks as passed.

Data builders can make network requests and rewrite committed generated files. Before running `npm run data:refresh` or another refresh command, read [`docs/data-sources.md`](../docs/data-sources.md); do not refresh data merely to make an old audit current.

## Architecture

- `packages/domain` owns shared, data-independent rules: identities, fares, joint services, special departures, and building display rows. The app should use these rules rather than re-derive them in UI components.
- `packages/core` builds on the domain package. It owns operator/feed adapters, schemas and normalized types, route catalogues, search, shared network/region policy, and departure/pattern evidence resolution.
- `apps/web` is the React/Vite browser client. It combines committed generated catalogues and reference data with runtime arrival feeds, using the core/domain packages for decisions and presentation for the UI. Its query and language providers are set up in `src/main.tsx`.
- `scripts` ingest and validate external operator/government sources and generate committed artifacts under `data/` and package data directories. A generated timestamp does not prove a fresh upstream fetch.
- `workers/api` is the Cloudflare edge layer: it serves the built SPA, enforces the network-location policy, and provides the same-origin allowlisted relay needed by some feeds. Relay policy is shared with the development path through `packages/core`; keep its allowlist and security behavior consistent.

## Repository-specific rules

- Keep operator, line, pattern, stop, and call identities distinct. A route label, timestamp, nearby stop, or similar destination alone does not establish identity.
- Pattern resolution is native-evidence-first. For changes to schedule-backed resolution, treat [`docs/gtfs-pattern-evidence.md` § Resolution rules](../docs/gtfs-pattern-evidence.md#resolution-rules-normative) as canonical: cite its `PR-n` identifiers rather than duplicating the rules, and update the owning tests with any rule change. Schedule evidence is not proof of a physical vehicle.
- Missing, blocked, cached, partial, or empty upstream data means unknown at its actual scope—not zero or proof that service was withdrawn. Preserve that distinction in code, tests, and reports.
- Keep behavioral rules, owning code, and regression tests aligned; update [`docs/logic-spec.md`](../docs/logic-spec.md) when user-visible behavior changes. Put data-source or validation-procedure changes in the relevant maintained guide.
- Keep English and Traditional Chinese vocabulary consistent across `packages/core/src/i18n.ts` and `apps/web/src/i18n.tsx`; use the language and coverage tests when changing strings.
- Put tests beside their owning layer: builders in `scripts/test`, feed/matching rules in `packages/core/test`, shared domain rules in `packages/domain/test`, and UI/Worker behavior in `apps/web/test`.
- Before committing, follow the commit-identity policy and tracked hooks in [`AGENTS.md`](../AGENTS.md) and [`docs/testing.md`](../docs/testing.md); do not bypass them.
