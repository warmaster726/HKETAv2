# Contributor and coding-agent guide

This file is the short operating guide for people and AI agents working in this repository. It points to the deeper references; it does not replace them.

## Read in this order

1. [`README.md`](README.md) — product, setup, repository layout, and common commands.
2. [`docs/README.md`](docs/README.md) — documentation map, authority, and freshness rules.
3. The relevant behavior or maintenance guide linked from that index.
4. The owning implementation and tests before changing or describing behavior.

## Where rules live

| Concern | Primary owner | Test or reference |
|---|---|---|
| Shared identity, fares, row construction, and time rules | `packages/domain/src/` | `packages/domain/test/`, [`docs/logic-spec.md`](docs/logic-spec.md) |
| Operator adapters, native journey resolution, schedules, and search | `packages/core/src/` | `packages/core/test/`, [`docs/gtfs-pattern-evidence.md`](docs/gtfs-pattern-evidence.md) |
| Browser queries, saved lines, and presentation | `apps/web/src/` | `apps/web/test/` |
| Generated data and external-source ingestion | `scripts/`, `data/` | [`docs/data-sources.md`](docs/data-sources.md) |
| Worker, relay, and network-location policy | `workers/api/`, `wrangler.jsonc` | [`docs/geo-restriction.md`](docs/geo-restriction.md) |
| Commands and CI | `package.json`, `.github/workflows/` | [`docs/testing.md`](docs/testing.md) |

## Evidence and interpretation rules

- **Do not infer current behavior from an audit count.** Check its date/source revision and coverage; for current behavior inspect code/tests, and for current inventory inspect the committed data and its metadata.
- **Native pattern identity comes first.** If operator-native evidence uniquely identifies a matching pattern, use it. GTFS schedule evidence is a fallback for unresolved same-line ambiguity, including a single ETA row. It is not proof of a live vehicle's identity. The canonical rule set, decision ladder and forbidden inferences are in [`docs/gtfs-pattern-evidence.md` § Resolution rules](docs/gtfs-pattern-evidence.md#resolution-rules-normative); cite the `PR-n` IDs instead of restating a rule, and see those rules and the tests before changing this behavior.
- **Treat missing data as unknown, not as zero or proof of withdrawal.** A blocked, cached, partial, or empty upstream response must be reported with its actual scope.
- **Keep operator, line, pattern, stop, and call identities distinct.** A printed route number, timestamp, nearby pole, or similar destination is not by itself identity evidence.
- When documentation and implementation conflict, record the discrepancy and resolve it with the responsible rule owner and a regression test. Do not silently choose whichever statement is easier to apply.

## Development and validation

Use Node.js **24 or newer** (`package.json` is the version authority), then install dependencies with `npm ci`.

```bash
npm run dev
npm test
npm run typecheck
npm run review:app
```

`npm run review:app` is the full review gate and includes tests, typechecking, data validation, route audit, and production build. Data refreshes can access external services, take a long time, be rate-limited, and rewrite generated files; read [`docs/data-sources.md`](docs/data-sources.md) before running them. Review the generated diff and verify the source coverage; do not run a refresh merely to make an old audit look current.

## Commit identity — mandatory

Every new commit in this repository must use **`arena-agent` as both the author and committer name**, and `297053741+arena-agent@users.noreply.github.com` as both emails so GitHub attributes it to the `arena-agent` account. Do not use `hkbus-eta bot`, a personal name, `--author`, or `GIT_AUTHOR_*` / `GIT_COMMITTER_*` overrides.

For each fresh clone, enable the tracked guard hooks and set the local identity before committing:

```bash
git config --local user.name arena-agent
git config --local user.email '297053741+arena-agent@users.noreply.github.com'
git config --local core.hooksPath .githooks
```

The `commit-msg` hook checks both effective names and emails for every ordinary commit; the `pre-push` hook rejects outgoing post-policy commits with another author or committer identity. GitHub Actions independently checks the new commits in every pull request, merge group, and main-branch push. Legacy history before the identity-policy checkpoint is grandfathered; every later commit must match exactly. Validate a range with `npm run check:commit-identity -- <base-sha> <head-sha>`. Never bypass these checks. See [`docs/testing.md` § Commit identity](docs/testing.md#commit-identity-mandatory).

## Documentation changes

- Keep [`README.md`](README.md) concise and task-oriented; put detailed rules in the relevant guide.
- Use [`docs/README.md`](docs/README.md) to classify maintained references versus historical snapshots.
- Start a page with its purpose, audience, and authority/freshness. Put conclusions before implementation detail; define acronyms and link exact file paths, commands, or data keys.
- For snapshots, record the generator, source revision/date, scope, exclusions, cache use, and failed/refused coverage. Never label cached data a fresh upstream audit.
- Avoid duplicate rule definitions and volatile test/inventory counts in overview pages. When a behavioral rule changes, update its spec, owning code, and regression test together.
- Use repository-relative Markdown links where possible. Verify links and run `git diff --check` before finishing.
