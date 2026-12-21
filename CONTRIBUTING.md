# Contributing to HKETA

Thanks for helping improve HKETA, an unofficial Hong Kong public transport
arrivals board. Bug reports, data-quality notes, documentation fixes, and
focused pull requests are all welcome.

By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Contributions are accepted under the [GNU Affero General Public License v3.0](LICENSE)
(AGPL-3.0-only). By opening a pull request you agree that your contribution is licensed
under those terms.

## Before you start

- **Read the project map:** [`README.md`](README.md), then
  [`AGENTS.md`](AGENTS.md) and [`docs/README.md`](docs/README.md). Those pages
  point to the maintained behavior, data, and testing references.
- **Check existing issues and pull requests** before opening a new one. For a
  larger change, open an issue first so the approach can be agreed before you
  invest time.
- **Security issues do not go in public issues.** Follow
  [`SECURITY.md`](SECURITY.md) instead.
- **Data problems:** if a route, stop, fare, or arrival result looks wrong,
  say which operator, route, stop, and approximate time you saw, and whether
  you checked the operator's own published information. Remember that missing
  or stale upstream data is reported as unknown, not invented.

## Local setup

Requires **Node.js 22.12 or newer** (see `.nvmrc` and `package.json`) and npm.
Generated operator data is committed, so a normal local start does not crawl
operator websites.

```bash
npm ci
npm run dev          # Vite development server
```

For a full local review before opening a pull request:

```bash
npm run review:app   # tests, typecheck, data checks, route audit, build
npm run format:check
```

CI runs the authoritative full gate (Node 22, Prettier check, `review:app`,
and a Wrangler deploy dry run) on every pull request. Focused local checks
are usually enough while iterating; see [`docs/testing.md`](docs/testing.md).

Do **not** run data refresh commands (`npm run data:refresh`,
`npm run source:build`, …) unless your change actually needs fresh upstream
data. They make network requests, can be rate-limited, and rewrite large
committed files. Read [`docs/data-sources.md`](docs/data-sources.md) first.

## Commit identity and hooks

Every post-policy commit must have a non-bot author **and** committer
identity. The only rejected identity is one containing the standalone token
`bot` (case-insensitive) in its name or email, so automated bot accounts such
as Dependabot or Renovate are not used in this repository. Configure Git with
your own identity — preferably a GitHub noreply address — and enable the
tracked hooks once:

```bash
git config --local user.name "Your Name"
git config --local user.email "you@users.noreply.github.com"
git config --local core.hooksPath .githooks
```

CI re-checks the commit range as a second gate. Do not use `--no-verify` or
disable the hooks to bypass the policy. Details:
[`docs/testing.md` § Commit identity](docs/testing.md#commit-identity-mandatory).

## Pull requests

- Keep each pull request focused, and describe **what changed and why**.
- Update the owning behavior spec, documentation, and tests together. See
  [`AGENTS.md`](AGENTS.md) for where each rule lives.
- Do not include generated data changes unless the builder and source
  metadata explain them; a timestamp alone is not proof of a fresh fetch.
- Do not commit secrets, `.env` files, `.dev.vars`, deploy keys, or personal
  credentials. Cloudflare and GitHub credentials belong in repository or
  Worker secrets, never in Git.
- Make sure the full review gate passes before merging. Maintainers may
  squash or rebase your branch when merging.
- **Deploying your own copy:** AGPL-3.0 section 13 requires a modified network service to
  offer its users the corresponding source. This repository's app footer links to the
  upstream source as an example; keep an equivalent, accurate source link in any
  deployment. See [NOTICE](NOTICE) for data/trademark attribution.

## Reporting vulnerabilities

See [`SECURITY.md`](SECURITY.md).
