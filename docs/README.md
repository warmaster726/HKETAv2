# Documentation index

Use this page to find the right reference and to judge how current its claims are. It is an index, not a substitute for the source code, generated data, or upstream operator publications.

## Start by task

| If you need to… | Read first | Then verify against… |
|---|---|---|
| Understand what the app does | [Root README](../README.md) | The relevant app view and tests |
| Find the rule for a stop, route, fare, pattern, or departure | [Logic specification](logic-spec.md) | The owning `packages/` or `apps/` code and its tests |
| Change how a pattern is resolved | [GTFS pattern evidence § Resolution rules](gtfs-pattern-evidence.md#resolution-rules-normative) — the only place a resolution rule may be defined | `packages/core/src/departureResolution.ts`, `packages/core/src/gtfsSchedule.ts`, and their tests |
| Refresh or validate operator data | [Data sources and maintenance](data-sources.md) | `package.json`, the named builder, and the generated files in `data/` |
| Check which app data updates without a rebuild or push | [Runtime data updateability audit](runtime-data-updateability.md) | Browser loaders, Vite asset emission, Worker bindings/cache policy, and workflows define current behavior. |
| Understand tests or CI | [Automatic testing](testing.md) | `package.json` and `.github/workflows/` |
| Commit or push code | [Commit identity policy](testing.md#commit-identity-mandatory) | `.githooks/`, local Git config, and CI reject bot identities; Arena Agent Mode uses the documented lowercase `arena-agent` GitHub noreply identity. |
| Configure the production release gate | [Production deployment gates](deployment.md) | `.github/workflows/ci.yml`, GitHub branch protection and Actions secrets, Cloudflare deployment settings, and `wrangler.jsonc` |
| Change language or accessibility wording | [English and Traditional Chinese](i18n.md) | `packages/core/src/i18n.ts` and language tests |
| Check the deployed-country restriction | [Hong Kong access policy](geo-restriction.md) | `workers/api/`, `wrangler.jsonc`, and access tests |
| Review or change the security/reliability posture | [Production hardening](hardening.md) | `workers/api/src/index.ts`, `packages/core/src/relay.ts`, `apps/web/src/api.ts`, and the hardening tests |
| Manage dependency vulnerabilities | [Production hardening § Supply chain](hardening.md#supply-chain) | `.github/workflows/security-audit.yml`, `package-lock.json`, and the commit-identity policy |
| Investigate a historical audit result | The relevant audit below | The audit's source date, coverage, generator, and current data |
| Compare other transit apps | [Competitive analysis](competitive-analysis.md) | Its cited public sources, rechecked before reuse |

Coding agents and contributors should also read the repository-wide [AGENTS.md](../AGENTS.md).

## Maintained references

These pages explain current intended behavior or repeatable maintenance procedures. Their linked code, tests, configuration, and committed data are the executable sources of truth.

| Page | Use it for | Authority and freshness |
|---|---|---|
| [Logic specification](logic-spec.md) | Product rules and user-visible behavior: identity, fares, joint services, patterns, following, and stop boards | Behavior reference. When implementation and tests disagree with the text, treat it as a mismatch to resolve—not permission to guess—and update the relevant rule and test together. |
| [Data sources and maintenance](data-sources.md) | Generated files, source ownership, refresh commands, cache/network caveats | Commands are defined in `package.json`; builders and committed artifacts define actual data. A build timestamp is not proof of a new upstream download. |
| [Runtime data updateability audit](runtime-data-updateability.md) | Which sources are runtime feeds versus snapshots, the private Workers KV publisher/rollback path, weekly source refreshes, 28-day full stop census, and deployment prerequisites | Implementation reviewed 2026-12-04; production KV state verified read-only on 2026-12-10. The page distinguishes KV evidence from browser-level rollout checks and does not claim current upstream availability. |
| [Automatic testing](testing.md) | Local review gate, CI, test ownership, limitations | `package.json` and `.github/workflows/` define what actually runs. |
| [Hong Kong access policy](geo-restriction.md) | Worker country gate, trust boundary, local verification | Worker code, `wrangler.jsonc`, and tests define the deployed behavior. |
| [Production hardening](hardening.md) | Edge protections, browser resilience, supply-chain audit path, privacy posture, deliberate trade-offs | The linked code, configuration, and tests are authoritative; the trade-off list records decisions to revisit when the product changes. |
| [English and Traditional Chinese](i18n.md) | Translation ownership, published names, accessibility, language checks | Vocabulary and tests define the available strings and coverage; do not rely on stale key or route counts. |
| [GTFS as supporting pattern evidence](gtfs-pattern-evidence.md) | Native-first resolution, schedule evidence, worked examples, limits | Resolution code and schedule artifacts are authoritative; exact profile counts and feed dates in the page are snapshots. |
| [KMB final unresolved-pattern monitor](kmb-gtfs-overlap-monitor.md) | Worker-dispatched GitHub Actions scan every two hours on even UTC hours; aggregated summary and JSON artifact | Reports final `ambiguous`/`unknown` duplicate events after the production resolver; GTFS evidence is explanatory, not an inclusion filter. |
| [KMB runtime duplicate monitor implementation](kmb-runtime-duplicate-monitor.md) | Resolver-backed scan implementation used by the Actions workflow | Exact duplicate-event scope, final outcomes, and evidence limits are defined here and in the monitor guide. |
| [Citybus mobile API](citybus-mobile-api.md) | Current build-time role of the Citybus mobile census and retained discovery notes | The opening section and refresh commands describe the role; later crawl measurements and design proposals are explicitly historical. |
| [Citybus runtime and pattern-resolution monitor](ctb-pattern-monitor.md) | Routine rotating live-ETA duplicate scans plus the independent GTFS revision/crosswalk gate, Worker scheduling, artifacts, configuration, and alerts | `packages/core/src/ctbRuntimeDuplicates.ts`, `workers/api/src/ctbRuntimeMonitor.ts`, `workers/api/src/feedWatch.ts`, `wrangler.jsonc` and the workflow define current behavior; runtime findings and GTFS outcomes are reported separately. |

## Audits, snapshots, and analysis

These documents preserve evidence from a particular run or source revision. Their numbers are **not live inventory** and should not be quoted as current coverage without checking the snapshot scope or rerunning the named audit.

| Page | Type | How to use it |
|---|---|---|
| [GTFS schedule coverage](gtfs-schedule-coverage.md) | Feed-revision coverage report | Use its crosswalk methodology as context; check the committed schedule files and their revision metadata for today's artifact. |
| [KMB profileless-pattern resolution handoff](kmb-pattern-resolution-handoff.md) | Current implementation handoff | Branch-scoped notes and scan context; validate against the normative PR-14 rule, current source, and tests before reusing its snapshot counts. |
| [Citybus legacy pattern audit](citybus-patterns.md) | Historical desktop stop-table audit | Does not represent the current mobile-census input. Use `data-sources.md` for the active build path. |
| [KMB duplicate audit](kmb-duplicates.md) | Generated live-feed snapshot | Counts and examples describe its recorded run, not a guarantee about current feed behavior. |
| [Variant audit](variant-audit.md) | Generated catalogue snapshot | Re-run the documented audit for a new inventory; review its cache/network coverage. |
| [Minibus audit](minibus-audit.md) | Historical source-isolation/ETA findings plus a dated GMB fare-mapping snapshot | The source-ownership findings and current fare-mapping status are separate scopes; the old ETA-ID discrepancies remain historical until freshly audited. The sectional mapping is explicitly marked in progress. |
| [Competitive analysis](competitive-analysis.md) | Dated product/market analysis | Competitor features and recommendations can change; recheck cited official sources before making a current claim. |
| [Production scan report](../scan-report.md) | One-off browser/production scan | Historical observations only. It is not a current deployment check or a maintained behavior specification. |
| [Logo guide](../brand/logo.html) | Brand asset/presentation reference | Use for logo work; it does not define app behavior. |

## Which source wins?

1. **Commands and CI:** `package.json`, workflow files, and the referenced scripts.
2. **Runtime behavior:** current source code, its tests, and configuration. The logic spec records intended product rules; disagreements should be investigated and reconciled.
3. **Shipped data:** committed files under `data/` plus the builder and source metadata that produced them. A timestamp alone does not prove upstream freshness.
4. **External facts:** the linked operator or government source, checked for the relevant date and coverage.
5. **Audits and analysis:** evidence limited to the stated sample, source revision, or date. Do not generalize beyond that scope.

## Keeping documentation useful

- Put the answer or decision first; define domain terms before relying on abbreviations.
- Link to the owning code, tests, configuration, generator, and neighboring docs with repository-relative links.
- Label snapshots with their source revision/date, scope, exclusions, and whether the source was actually refreshed.
- Avoid hard-coded test counts and inventory counts in overview pages. When a count matters, name the artifact, query, or audit that produced it.
- When a behavioral rule changes, update the logic spec and its owning test in the same change. When a command or source changes, update the maintenance/testing guide and this index if navigation changes.
