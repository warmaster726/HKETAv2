# HKETA — Hong Kong bus arrivals near you

A browser-first, stop-focused arrivals board for **KMB/LWB, Citybus, New Lantao Bus (NLB), and green minibuses**, with MTR and Light Rail arrivals alongside. Find a nearby stop, search for a route, save a line, or follow a selected departure through its published stops. The interface supports English and Traditional Chinese, with system, light, and dark themes.

**Open the app:** [hketa.warmaster726.workers.dev](https://hketa.warmaster726.workers.dev/)

[![CI](https://github.com/warmaster726/HKETAv2/actions/workflows/ci.yml/badge.svg)](https://github.com/warmaster726/HKETAv2/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

> **Access:** The deployed app is restricted to requests Cloudflare identifies as coming from Hong Kong. This checks network location, not GPS location or citizenship; VPNs, roaming, and some work networks can affect the result. See the [access policy](docs/geo-restriction.md).
>
> **Unofficial project:** HKETA is not affiliated with or endorsed by any transport operator, the Transport Department, or DATA.GOV.HK. Data comes from public government and operator sources; verify important travel details against the operator's own information. See [NOTICE](NOTICE) and [attribution](docs/data-sources.md).

## Start here

### Run locally

Requires **Node.js 22.12 or newer** and npm. `.nvmrc` selects Node 22; Node 24 is supported but is not a required test target. Generated operator data is committed, so a normal local start does not crawl operator websites.

```bash
npm ci
npm run dev           # Vite development server
```

For a full review before publishing, run:

```bash
npm run review:app    # tests, typecheck, data checks, route audit, production build
```

The same-origin Citybus relay is available in Vite development. For the combined Cloudflare Worker environment, build first and run `npm run worker:dev`. Geolocation needs a secure browser context such as HTTPS or localhost.

### Find the right guide

- **Contribute:** [CONTRIBUTING.md](CONTRIBUTING.md), then [AGENTS.md](AGENTS.md)
- **Understand product behavior:** [Logic specification](docs/logic-spec.md)
- **Find all docs and their authority/freshness:** [Documentation index](docs/README.md)
- **Refresh or validate committed data:** [Data sources and maintenance](docs/data-sources.md)
- **Run or interpret checks:** [Automatic testing](docs/testing.md)
- **Review the security and reliability posture:** [Production hardening](docs/hardening.md)
- **Report a vulnerability:** [SECURITY.md](SECURITY.md)
- **Review language rules:** [English and Traditional Chinese](docs/i18n.md)

## What the app does

- Starts from the rider's location or a searched stop, then requests only the selected stop group. Operators and physical poles remain separate unless the published data supports combining them.
- Shows arrivals, scheduled times, no-signal states, saved lines, published boarding fares, route variants, and service descriptions without inventing a fare or a missing route.
- Resolves a pattern from operator-native evidence first. GTFS schedule ranges are a fallback only when native evidence leaves a same-line ambiguity; this can apply to one ETA row and is not gated on duplicate rows.
- Follows a selected departure **forward** with best-effort prediction matching over published stops. A prediction chain is not GPS tracking, uncertain calls remain unknown rather than being invented, and the view does not substitute a later departure for the one being followed.
- Includes an installable web-app manifest and icons. Offline service-worker support, background push, a floating picture-in-picture window, and native desktop widgets are not implemented.

Detailed behavior and limitations belong in the [logic specification](docs/logic-spec.md), not in this overview.

## Repository map

| Path               | Responsibility                                                                   |
| ------------------ | -------------------------------------------------------------------------------- |
| `apps/web/`        | React + Vite browser application and presentation/state                          |
| `packages/domain/` | Shared identity, fare, time, and line-building rules                             |
| `packages/core/`   | Feed adapters, catalogue matching, search, translations, and evidence evaluation |
| `workers/api/`     | Cloudflare Worker, access gate, and same-origin API relay                        |
| `scripts/`         | Data builders, audits, and regression checks                                     |
| `data/`            | Committed operator indexes, fares, schedules, and pattern metadata               |
| `docs/`            | Behavior references, maintenance guides, and clearly labeled snapshots/audits    |

See the [documentation index](docs/README.md) for a task-based map and for which pages are maintained references versus historical reports.

## Data and verification

The app ships generated data in the repository and requests short-lived predictions at runtime. A generated file's timestamp does **not** by itself prove that its upstream source was fetched recently. Before rebuilding data, read [data-sources.md](docs/data-sources.md): refreshes can make network requests, be rate-limited, and modify many files.

Useful commands:

| Task                               | Command                                                  |
| ---------------------------------- | -------------------------------------------------------- |
| Run all test suites                | `npm test`                                               |
| Typecheck all workspaces           | `npm run typecheck`                                      |
| Validate committed data            | `npm run data:check`                                     |
| Run the complete local review gate | `npm run review:app`                                     |
| Rebuild operator data              | `npm run data:refresh` — see refresh prerequisites first |

The review gate is defined in `package.json` and used by [GitHub Actions CI](.github/workflows/ci.yml). Passing repository checks does not prove that upstream feeds are currently available or that the deployed Worker has been independently tested from Hong Kong.

## Deployment and attribution

The Cloudflare Worker serves the web app and Citybus relay from one origin. Its configuration is in [`wrangler.jsonc`](wrangler.jsonc). GitHub Actions runs the review gates and defines a main-only deployment job that depends on a passing review. Cloudflare production Git-triggered deployments must be disabled to avoid bypassing that gate. See the [deployment gate guide](docs/deployment.md) before changing either side.

HKETA is an unofficial client. Data comes from DATA.GOV.HK, the Transport Department, and operator-published sources. Predictions, routes, and fares can change; verify important travel details against the operator's own service information. Each upstream source keeps its own terms of use; the repository's [GNU Affero General Public License v3.0](LICENSE) applies to the code only. See [NOTICE](NOTICE) for source attribution and trademark notes.

## License

The source code in this repository is licensed under the **GNU Affero General Public License
v3.0 only** ([`LICENSE`](LICENSE), SPDX: `AGPL-3.0-only`). If you modify the code and make it
available to users over a network (including deploying the web app or Worker), AGPL section 13
requires you to offer those users the corresponding source. The app footer links to this
repository for that purpose; keep an equivalent source link in any modified deployment.

Committed operator/government data and third-party marks are not relicensed by the AGPL; see
[NOTICE](NOTICE).

## Contributing and security

- Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) before opening a pull request.
- Use the issue templates for bugs, data corrections, and feature requests.
- Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md) — never in a public issue.
- Contributors must use non-bot author and committer identities (see [docs/testing.md](docs/testing.md#commit-identity-mandatory)).
