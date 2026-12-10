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

Use Node.js **24 or newer** (`package.json` is the version authority), then install dependencies with `npm ci` when dependencies are not already available. `npm run dev` starts the app locally.

**Fast local development rule:** GitHub Actions CI is the authoritative full review gate. To avoid duplicating CI work, do not run `npm test`, `npm run typecheck`, `npm run review:app`, `npm run data:check`, `npm run audit:routes`, `npm run build`, or Wrangler's deploy dry-run automatically during ordinary local iterations. Prefer focused code review and let CI run the full gate. Run a narrow local check only when it materially reduces risk or CI is unavailable/failing; run the full local gate only when the user explicitly asks. Never report skipped checks as passed, and say clearly when CI has not confirmed them. This rule does not bypass commit-identity hooks or required CI before integration.

`npm run review:app` remains the full review command for explicit local review: tests, typechecking, data validation, route audit, and production build. Data refreshes can access external services, take a long time, be rate-limited, and rewrite generated files; read [`docs/data-sources.md`](docs/data-sources.md) before running them. Review the generated diff and verify source coverage; do not run a refresh merely to make an old audit look current.

## Commit identity — mandatory

Commit authors and committers may be real-world contributors or `arena-agent`; the only disallowed identity is one containing the standalone token **`bot`** (case-insensitive) in its name or email. Configure Git with the identity you want attributed to your work; do not use a bot identity. Arena Agent Mode uses the exact lowercase **`arena-agent <297053741+arena-agent@users.noreply.github.com>`** identity, not a capitalized display name or an unlinked Arena email address.

For each fresh clone, enable the tracked guard hooks before committing:

```bash
git config --local core.hooksPath .githooks
```

The `commit-msg` hook rejects bot author or committer identities for ordinary commits; the `pre-push` hook checks outgoing post-policy commits, including commits made with hooks bypassed. GitHub Actions independently checks new commits in every pull request, merge group, and main-branch push. Legacy history before the identity-policy checkpoint is grandfathered; every later commit must have non-bot author and committer identities. Validate a range with `npm run check:commit-identity -- <base-sha> <head-sha>`. Never bypass these checks. See [`docs/testing.md` § Commit identity](docs/testing.md#commit-identity-mandatory).

## Documentation changes

- Keep [`README.md`](README.md) concise and task-oriented; put detailed rules in the relevant guide.
- Use [`docs/README.md`](docs/README.md) to classify maintained references versus historical snapshots.
- Start a page with its purpose, audience, and authority/freshness. Put conclusions before implementation detail; define acronyms and link exact file paths, commands, or data keys.
- For snapshots, record the generator, source revision/date, scope, exclusions, cache use, and failed/refused coverage. Never label cached data a fresh upstream audit.
- Avoid duplicate rule definitions and volatile test/inventory counts in overview pages. When a behavioral rule changes, update its spec, owning code, and regression test together.
- Use repository-relative Markdown links where possible. Verify links and run `git diff --check` before finishing.
