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
hours. No GitHub issue is opened and no issue-write credential is configured by this feature.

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
  "https://hketa.warmaster726.workers.dev/api/ambiguity-reports?limit=100"
```

The response gives total unique signatures, signature-hour buckets, counts by operator, and up to
100 most frequently observed signatures. Review that volume before proposing any GitHub issue
automation. The endpoint is also Hong Kong-gated, returns no data without the secret, and is not
available through Vite's standalone dev server; use the Worker environment to exercise it.

## Ownership and verification

- Browser trigger and privacy-minimal payload: `apps/web/src/data/ambiguityReports.ts` and
  `apps/web/src/views/StopDetailView.tsx`.
- Shared report schema: `packages/core/src/runtimeAmbiguity.ts`.
- Gate, intake and Durable Object: `workers/api/src/index.ts` and
  `workers/api/src/ambiguityReports.ts`.
- Binding and first Durable Object migration: `wrangler.jsonc`.
- Regression tests: `packages/core/test/runtimeAmbiguity.test.ts` and
  `scripts/test/runtime-ambiguity-report.test.mjs`.

Run `npm test`, `npm run typecheck`, and `npm run build` for local verification. A passing local
check does not prove that Cloudflare has applied the Durable Object migration or that a production
request has reached the Worker; verify the deployed binding before interpreting an empty summary.
