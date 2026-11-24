# Runtime ambiguity reports

**Role:** maintained operational guide for the live app's minimal pattern-ambiguity telemetry. The
resolver, browser trigger, Worker and Durable Object are authoritative; this is separate from the
build-time GTFS crosswalk audit. See [GTFS pattern evidence](gtfs-pattern-evidence.md),
[Hong Kong access policy](geo-restriction.md), and the [documentation index](README.md).

## What is reported

When an opened stop board has a **real upcoming live or scheduled arrival** whose runtime
`resolveDeparture()` result remains `ambiguous`, the web app sends one best-effort same-origin
report. No report is made for an unknown result, an empty/no-signal row, or a resolved pattern.
Repeated polling is suppressed in the page, then deduplicated again in Cloudflare.

The accepted payload has only these fields:

- operator;
- printed route and direction;
- candidate pattern keys;
- resolution evidence: native multi-pattern fit, or the TD GTFS evidence basis/status and the
  candidate keys inside/outside the applicable schedule window;
- app bundle hash and route-catalogue content hash.

The browser does not send a stop ID, ETA or other timestamp, coordinates, user/device ID, cookie,
or referrer. The Worker uses an exact field allowlist and rejects extra properties. The request IP
is visible to Cloudflare at ingress, but this code neither reads nor stores it; no IP-derived key is
used for deduplication. `credentials: omit` and `referrerPolicy: no-referrer` are set on the client.

## Cloudflare aggregation and review

`POST /api/ambiguity-report` is handled only after the existing Hong Kong network gate. The
pre-handler Worker Cache remains disabled and static assets remain `run_worker_first`, so cached
reports or assets cannot bypass that gate. A single SQLite-backed Durable Object (declared with
`new_sqlite_classes` for Cloudflare Free-plan compatibility) stores one canonical record per exact
signature, including app/feed version. Repeated reports for that signature count at most once per
UTC hour. `activeHourBuckets` therefore measures **distinct signature-hour buckets**, not
requests, devices or riders; a few people polling for a long time can still contribute multiple
hours.

The hourly GitHub issue workflow qualifies a runtime signature at the existing threshold of **one
distinct UTC signature-hour bucket**. It hashes the complete canonical signature (including app
and feed version) into a hidden issue marker, searches open and closed issues, and creates no
second issue for that signature. It does not automatically close or reopen issues. The workflow is
in `.github/workflows/pattern-runtime-issues.yml`; it is deliberately limited to GitHub issues—no
email or webhook delivery is configured.

The store keeps first/last seen UTC **days** and the hourly deduplication cursor. An alarm removes
signatures not seen in the last 90 days. Intake is bounded at 10,000 unique signatures; if the cap
is reached, new signatures receive a service-unavailable response until expired rows are pruned.
The client treats reporting as nonessential and does not affect the arrivals screen.

To review a summary, generate a strong token of at least 32 characters, copy it into the
Cloudflare secret prompt, and keep the same value in your authorized shell environment (not in
source control):

```bash
export AMBIGUITY_REPORT_ADMIN_TOKEN="$(openssl rand -hex 32)"
npx wrangler secret put AMBIGUITY_REPORT_ADMIN_TOKEN
# Paste the exported value at Wrangler's prompt.
```

Then call the secret-protected endpoint from that authorized environment:

```bash
curl -sS \
  -H "Authorization: Bearer $AMBIGUITY_REPORT_ADMIN_TOKEN" \
  "https://hketa.warmaster726.workers.dev/api/ambiguity-reports?limit=100&offset=0"
```

The response gives total unique signatures, signature-hour buckets, counts by operator, and a
page of up to 100 signatures. The secret-protected endpoint accepts `limit` and `offset`; the
scheduled GitHub workflow follows these pages when reviewing all aggregates. Ordinary callers still
need to be on a Hong Kong network, and all callers still need the bearer secret. The one foreign
exception is the exact runtime issue workflow, authenticated with a short-lived GitHub Actions OIDC
token scoped to this repository, workflow file, `main` ref, and `github-hosted` runner type. No
other path or workflow receives the exception. The endpoint is not available through Vite's
standalone dev server; use the Worker environment to exercise it.

## GitHub issue automation

Two scheduled workflows create deduplicated GitHub issues; neither sends email or webhooks:

- `.github/workflows/pattern-runtime-issues.yml` checks the protected aggregate hourly at minute 15 UTC. The alert threshold remains one distinct signature-hour bucket.
- `.github/workflows/pattern-audit-issues.yml` runs the source audits daily at 02:35 UTC. A finding becomes eligible only after **two consecutive complete UTC calendar days**. A same-day retry never advances the streak; an incomplete source or a missing successful day cannot satisfy the consecutive-day condition.

The audit workflow intentionally uses these conservative, source-specific conditions:

- **KMB variants:** a live published service type is missing from the shipped catalogue, or the app cannot build the corresponding variant choices. Unexpected catalogue extras are informational, not issues.
- **Citybus patterns:** a stop-table pattern is missing from the shipped catalogue and has at least 50% overlap with one direction. Patterns below that overlap are treated as blocked/uncertain and are not alerted. Every advertised route page and both stop-feed directions for every audited multi-page route must be read; any feed failure, throttling, or incomplete page makes that day's source snapshot incomplete.
- **Joint ledger:** one or more ledger invariants fail, and the audit must have measured every configured joint route.

An incomplete source never advances or clears its finding state. A complete source snapshot that no longer contains a finding breaks that finding's streak. Data-source findings use stable fingerprints, and both workflows search all issue states before creating an issue, so closing an issue does not cause automation to recreate it. Each run is capped at 10 new issues; remaining candidates are considered on a later run.

### Required GitHub/Cloudflare setup

1. Ensure `AMBIGUITY_REPORT_ADMIN_TOKEN` is set as a Cloudflare Worker secret. Before enabling the workflows, create a GitHub Actions environment named `pattern-alerts`, restrict its deployment branches/tags to `main`, and set the **same** value as an environment secret named `AMBIGUITY_REPORT_ADMIN_TOKEN` (not a repository-level secret). Use a random value of at least 32 characters; never commit it. Both admin endpoints continue to require this bearer secret, including when OIDC is accepted. The environment branch restriction keeps the bearer secret unavailable to manual runs from other branches.
2. `wrangler.jsonc` sets the non-secret OIDC audience (`hketa-pattern-alerts`) and exact allowed repository (`warmaster726/HKETA`). Deploy the Worker after changing this policy. The Worker verifies GitHub's token signature and expiry against its published JWKS, then requires the expected audience, repository, workflow file, `main` branch, `schedule`/`workflow_dispatch` event, and `github-hosted` runner claim. The two workflows request tokens only for that audience. GitHub runner IPs are not allowlisted.
3. Both secret-bearing issue jobs explicitly run only for `refs/heads/main` and use the protected `pattern-alerts` environment. The audit workflow separates collection from submission: the `npm ci`/audit job has no OIDC permission or secrets; only the second, issue-submission job receives `id-token: write` and `issues: write`. No self-hosted Hong Kong runner is required. There is no general non-HK admin exception: only `GET /api/ambiguity-reports` and `POST /api/pattern-audit-runs`, with their matching workflow identities and bearer secret, can use it.
4. GitHub's built-in workflow token is granted `issues: write`; no separate GitHub PAT is required. Optionally set the repository variable `PATTERN_ALERT_ASSIGNEE` to a maintainer's GitHub login if new issues should be assigned (with a mention fallback if assignment is unavailable).
5. Manual `workflow_dispatch` runs default to dry-run. For the audit workflow, a dry run shows raw complete-source finding counts but does not submit snapshots, inspect existing issue markers, or evaluate the two-day eligibility streak. For the runtime workflow, it reads the protected aggregate and previews candidate issues without creating them.

The daily collector is `scripts/collect-pattern-audit.mjs`; the authenticated Worker intake is `POST /api/pattern-audit-runs`. That route uses the same Durable Object and the same workflow-scoped region exception as the report summary. The public intake and every other route remain HK-gated.

## Ownership and verification

- Browser trigger and privacy-minimal payload: `apps/web/src/data/ambiguityReports.ts` and
  `apps/web/src/views/StopDetailView.tsx`.
- Shared report schema: `packages/core/src/runtimeAmbiguity.ts`.
- Gate, intake and Durable Object: `workers/api/src/index.ts` and
  `workers/api/src/ambiguityReports.ts`.
- Audit collectors/normalizers: `scripts/collect-pattern-audit.mjs`,
  `scripts/submit-pattern-audit.mjs`, and the three audit scripts listed above.
- Scheduled GitHub issue creation: `.github/workflows/pattern-runtime-issues.yml` and
  `.github/workflows/pattern-audit-issues.yml`.
- Binding and first Durable Object migration: `wrangler.jsonc`.
- Regression tests: `packages/core/test/runtimeAmbiguity.test.ts` and
  `scripts/test/runtime-ambiguity-report.test.mjs` (including pagination, audit streaks,
  authentication, and region gating).

Run `npm test`, `npm run typecheck`, and `npm run build` for local verification. A passing local
check does not prove that Cloudflare has applied the Durable Object migration or that a production
request has reached the Worker; verify the deployed binding before interpreting an empty summary.
