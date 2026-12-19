# Production hardening

**Role:** maintained reference for the system's security, reliability, and supply-chain posture — what is enforced, where it lives, and which trade-offs are deliberate. Audience: operators, reviewers, and contributors changing the edge, the network layer, or dependencies. Authority: the linked code, configuration, and tests are the executable sources of truth; when this page and they disagree, treat it as a mismatch to resolve and update both together.

## Posture in one paragraph

HKETA is a read-only, account-free client for public transit data. Its hardening therefore concentrates on four things: an edge that cannot be turned into an open proxy or an amplifier, a browser app that degrades to honest error states instead of white screens or invented data, a cache chain that cannot pin stale or partial answers, and a dependency chain that is audited on a schedule. There is no authentication, no payment, and no server-side personal data to protect; the controls below are sized for that product, not for a generic SaaS.

## Edge protections (Cloudflare Worker)

Every response leaves `workers/api/src/index.ts` through one wrapper, so a new route cannot forget the headers. The rules shared with the Vite dev middleware live in `packages/core/src/relay.ts`; only the transport differs between dev and production.

| Control | Behavior | Owner | Tests |
|---|---|---|---|
| Region gate | HK network locations only; unknown fails closed; forged `cf-ipcountry` trusted only on loopback | `workers/api/src/index.ts`, `packages/core/src/region.ts` | `apps/web/test/region-gate.test.ts`, [access policy](geo-restriction.md) |
| Security headers | `nosniff`, `strict-origin-when-cross-origin`, `Permissions-Policy` (geolocation self, camera/microphone/payment/usb denied), HSTS on every answer including API errors | Worker header wrapper; mirrored in `apps/web/public/_headers` | `apps/web/test/edge-hardening.test.ts`, `apps/web/test/security-shell.test.ts` |
| Content Security Policy | HTML gets `script-src 'self'` (the theme bootstrap is an external file, not inline), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`; `connect-src` is generated from the same `UPSTREAM_HOSTS` allowlist the relay enforces | Worker header wrapper; `apps/web/index.html`, `apps/web/public/theme-init.js` | `edge-hardening.test.ts`, `security-shell.test.ts` |
| Method surface | GET/HEAD everywhere; OPTIONS only on the relay; anything else is a 405 with an `Allow` header | Worker entry point | `edge-hardening.test.ts` |
| Relay allowlist | https only, exact-host allowlist of the three feeds, URL length capped before parsing | `packages/core/src/relay.ts` | `packages/core/test/relay.test.ts` |
| Upstream payload caps | Declared and actual body size bounded (`RELAY_MAX_BODY_BYTES`); non-JSON content types refused, never cached | Worker relay + shared `isRelayableContentType` | `edge-hardening.test.ts`, `relay.test.ts` |
| Timeouts | Per-request upstream timeout plus one overall fan-out deadline (`CTB_BATCH_DEADLINE_MS`); routes left unstarted are reported as `skipped`, never dropped silently | Worker `/api/stop-eta`, dev middleware | `edge-hardening.test.ts` |
| Abuse backstop | Optional per-IP rate-limit binding on `/__relay`, legacy `/?url=`, and `/api/*` only (shared bucket, after the region and method gates); 429 with `Retry-After: 60` and `no-store`; **fails open** when missing or broken | `wrangler.jsonc` (`API_RATE_LIMITER`), Worker `rateLimited` | `edge-hardening.test.ts`, `scripts/test/wrangler-config.test.mts` |
| Error hygiene | JSON errors are `no-store`; an unexpected fault is a clean 500 JSON plus a structured log line, never a stack trace | Worker entry point | `edge-hardening.test.ts` |

### Failure semantics are part of the contract

A partial or failed upstream answer must say what it covers (the repository-wide rule in [`AGENTS.md`](../AGENTS.md)):

- One dead Citybus route does not blank a stop: the batch answers 200 with every failed or skipped route listed in `failures`, and that partial answer is **never cached**.
- Every route failing is a 502, not an empty 200 the UI would render as "no buses".
- The relay passes a real upstream status (e.g. 404) through but never caches it; a 200 HTML body (captive portal, error page) is refused as `upstream_not_json`.

### Cache integrity

- `/api/stop-eta` cache keys are canonical (`ctbStopEtaCacheUrl`): sorted, deduplicated routes, no foreign parameters — permutations cannot mint unlimited entries for one answer.
- The stop directory is served `immutable` under a content-hash URL (`?v=`), so a rebuild can never be shadowed by a stale copy; see the header notes in `apps/web/public/_headers`.
- The pre-handler Workers Cache stays off so a cache hit cannot skip the region gate (`wrangler.jsonc`, pinned by `scripts/test/wrangler-config.test.mts`).

## Browser resilience

| Control | Behavior | Owner | Tests |
|---|---|---|---|
| Request deadlines | Feed JSON: 12 s; static directories: 30 s covering headers **and** body; a deadline expiry is a retryable 408, a caller cancellation is not an error | `apps/web/src/api.ts` | `apps/web/test/api-resilience.test.ts` |
| Request coalescing | Identical concurrent feed URLs share one in-flight fetch; one caller aborting does not cancel another's answer | `apps/web/src/api.ts` | `api-resilience.test.ts` |
| Retry classification | Only timeouts, 429, 5xx and network faults retry (max 2, exponential backoff + jitter); 404/451/schema faults fail fast to their error cards | `apps/web/src/api.ts` (`isRetryableError`), `apps/web/src/main.tsx` | `api-resilience.test.ts` |
| First-paint splash | The shell paints the brand mark, wordmark and an indeterminate bar from inline critical CSS plus inline SVG, so the gap before the bundle runs is branded rather than a blank canvas; it follows the same three-state theme contract, stills itself under `prefers-reduced-motion`, is hidden under `noscript`, and is removed by the app's first committed render (or by the error boundary if that render throws) | `apps/web/index.html`, `apps/web/src/bootSplash.ts` | `apps/web/test/boot-splash.test.ts` |
| Render fault boundary | A thrown render error becomes a bilingual card with a reload action and collapsed technical detail — never a white screen | `apps/web/src/ErrorBoundary.tsx` | `apps/web/test/error-boundary.test.tsx` |
| Stale-chunk recovery | A failed lazy import (tab left open across a deploy) reloads onto the latest build exactly once per session; a session flag prevents loops and a healthy mount clears it | `ErrorBoundary.tsx`, `apps/web/src/version.ts` | `error-boundary.test.tsx` |
| No-JS fallback | `noscript` tells the reader what the app needs, in both languages | `apps/web/index.html` | `security-shell.test.ts` |
| Offline/stale data | Directories are stale-while-revalidate in IndexedDB; storage-blocked browsers fall back to plain fetch | `apps/web/src/api.ts` (`cachedJson`) | existing data-layer tests |

## Supply chain

- **Audit gate:** `.github/workflows/security-audit.yml` runs `npm audit --audit-level=high` on the production tree and the full tree, on every dependency-file change, and weekly when the Cloudflare Worker dispatches it. A scheduled or dispatch failure opens or updates a `security-audit` issue.
- **Why not Dependabot/Renovate:** their commits carry identities containing the token `bot`, which the mandatory [commit-identity policy](testing.md#commit-identity-mandatory) rejects on every pull request. The audit-plus-issue path keeps vulnerability management inside the same gated PR flow as all other changes; the fix lands with a compliant author identity.
- **Current pins of note:** `zod` v4 (memory-exhaustion advisory GHSA-mrhx-c7xc-m3w5 fixed; the schemas in `packages/core/src/schemas.ts` use only v4-stable APIs, with `.passthrough()` retained as a deprecated-but-supported alias), `vitest` v4 (tinypool/mocker advisories fixed), and a root `overrides` entry pinning `ws ≥ 8.23.0` because wrangler's miniflare still resolves the vulnerable range (GHSA-37g9-w4hg-h9qr). Remove the override once wrangler ships a patched miniflare and `npm audit` stays clean without it.
- **Lockfile discipline:** `package-lock.json` is committed; CI installs with `npm ci`. Regenerate it with a current npm when a major upgrade trips npm 10's peer-resolution bug, then verify `npm ci` still works with the CI Node line before merging.

## Observability and operations

- Workers observability is enabled (`wrangler.jsonc`). The Worker emits structured JSON log lines for relay upstream errors, partial/failed batches, rate-limit refusals, limiter faults, and unexpected 500s — queryable in the Cloudflare dashboard.
- Every standing cadence is owned by the grouped Cloudflare Worker crons (`wrangler.jsonc`) and routed by [`scheduledJobs.ts`](../workers/api/src/scheduledJobs.ts): KMB final-unresolved scan on even UTC hours, Citybus rotating runtime scan plus feed-revision probe on odd hours, Sunday reference-data publish, and Monday dependency audit. The KMB and Citybus workflows each roll their runs into a seven-day collective report artifact and run summary. Citybus runtime outcomes are independent of its GTFS revision gate, and neither operator's final unresolved outcomes are gated on GTFS overlap. No GitHub workflow declares a `schedule:` (see [KMB final unresolved-pattern monitor](kmb-gtfs-overlap-monitor.md) and [Citybus pattern monitor](ctb-pattern-monitor.md)).
- **Uptime probing:** the region gate applies to every path, so a probe from outside Hong Kong correctly receives 451. An external monitor should either probe from a HK network location expecting 200, or treat 451-with-the-block-page as "gateway alive" and run a separate HK-located check for app health. There is deliberately no gate-exempt health endpoint.
- **Rollback:** the CI-gated GitHub Actions deploy job owns production deployments from `main` (see [deployment.md](deployment.md)); a bad release is rolled back by redeploying a known-good commit through the same gated path, or via the dashboard's deployment history. Data refreshes are separate from deployment and must follow [data-sources.md](data-sources.md).

## Privacy posture

No accounts, no analytics, no remote telemetry, no server-side storage of visitors. The rate limiter keys on the connecting IP inside Cloudflare's own mechanism and the Worker's log lines deliberately omit it. Saved lines, theme, and language live in the browser (IndexedDB/localStorage). The blocked page states this in both languages. Any future feature that changes this (crash reporting, analytics, accounts) must update this page and the blocked page's claim together.

## Deliberate trade-offs and residual risks

These are decisions, not omissions; revisit them when the product changes:

1. **Framing is allowed.** No `frame-ancestors`/`X-Frame-Options`: the app is read-only public data with no authenticated actions, and the project supports sandboxed-frame embedding (opaque origins). If accounts or any state-changing action ever ship, add `frame-ancestors 'self'` in the Worker wrapper and `_headers`.
2. **`style-src 'unsafe-inline'`.** React's inline `style` attributes need it; without inline scripts the injection risk is low. Tightening to nonces/hashes is possible but costs a build-time CSP pipeline.
3. **The rate limit is a backstop, not a strict quota.** Hong Kong carriers NAT many subscribers behind one IP, so `API_RATE_LIMITER` is generous (`600` requests per `60 s` per `cf-connecting-ip`, per Cloudflare point of presence / colo, eventually consistent). It applies to `/__relay`, legacy `/?url=`, and `/api/*` in one shared bucket and leaves static assets (`/`, `/data/stops.index.json`) exempt. Because Cloudflare's Workers Rate Limiting binding checks a locally cached counter and synchronizes asynchronously in the background within a colo, it tracks the limit closely on a single persistent connection but **does not** strictly cap short parallel bursts or fresh TCP connections (`Connection: close`), which can spread across unsynced instances in the same colo and overshoot `600/60 s` before counts propagate. In addition, the check runs inside the Worker after the region and method gates (and `assets.run_worker_first` is `true`), so throttled `429`s, `405`s, and asset requests still count against the Workers request quota, and every allowed `/api/stop-eta` call counts as one unit regardless of route count (up to `CTB_MAX_ROUTES = 60` upstream Citybus fetches when uncached). Tune `limit` in [`wrangler.jsonc`](../wrangler.jsonc) with those constraints in mind; if a strict cap is ever needed, revisit with a SQLite-backed Durable Object limiter keyed by hashed IP (adding a `v3` migration while keeping `v1`/`v2` intact), weighted `limit({ key, delta })` accounting for `/api/stop-eta` fan-out, and a Cloudflare Web Application Firewall (WAF) rate-limiting rule on a custom domain (which is unavailable on `*.workers.dev` and blocks floods before Worker invocation).
4. **The limiter fails open.** Public arrival data must not go down because its abuse backstop did. Runtime errors from `limiter.limit()` are logged as `rate-limiter-failed`; a missing `API_RATE_LIMITER` binding is allowed silently without logging ([`workers/api/src/index.ts`](../workers/api/src/index.ts)), and `scripts/test/wrangler-config.test.mts` pins the binding in [`wrangler.jsonc`](../wrangler.jsonc).
5. **The geo gate is network-location, not person-location.** VPNs/roaming/proxies are a documented, accepted cost — see [geo-restriction.md](geo-restriction.md).
6. **`VITE_RELAY_URL` overrides.** Pointing the browser at a separately deployed relay origin also requires extending the CSP `connect-src`; the default same-origin deployment needs neither.
7. **Upstream truth.** The feeds are semi-trusted: schemas coerce defensively, sizes and types are bounded, and missing data stays unknown. A compromised upstream can still serve wrong-but-valid data; the monitors above are the detection layer, and operator publications remain the authority for travel decisions.

## Verifying the posture

```bash
npm test                 # includes edge-hardening, api-resilience, error-boundary, security-shell, relay contract
npm run typecheck
npm run review:app       # the full merge gate
npm audit --omit=dev --audit-level=high
npm audit --audit-level=high
npx wrangler deploy --dry-run --outdir /tmp/dry-run   # validates the binding and bundle without deploying
```

For a live check of the deployed edge, request `/` from a HK network (expect 200 with the CSP and security headers) and from elsewhere (expect the 451 page); `POST /` must answer 405 with `Allow: GET, HEAD`.

### Live rate-limit verification

Test rate limiting against `npm run worker:dev` locally (sending `cf-ipcountry: HK`; the Vite server in `npm run dev` has no limiter or region gate) or against your own deployed Worker from a Hong Kong network.

- **Use zero-upstream, zero-KV paths.** Because `rateLimited` runs before query validation, send the burst to validation-failing routes such as `GET /api/stop-eta` (`400`), `GET /__relay` (`400`), `GET /?url=https://x.test` (`403`), or `GET /api/reference/probe` (`404`) rather than flooding live upstream feeds.
- **Avoid collateral impact.** A live test temporarily blocks every user sharing the same public IP on `/api/*` and `/__relay` for up to `60 s` (static assets remain available). Wait ~`65 s` afterward to confirm recovery.
- **Match the connection shape to what you are testing.** Use a single persistent connection (HTTP keep-alive) to verify the `600/60 s` contract; also send fresh TCP connections (`Connection: close`) or parallel sockets if you want to check cross-instance propagation lag within a colo.

**Recorded live probe (2026-12-17 — dated snapshot, not proof of current deployed state):**

- **Target and client:** `https://hketa.warmaster726.workers.dev` from a single Hong Kong IP using Windows PowerShell `5.1` over HTTP/1.1; all observed `CF-Ray` responses resolved to `HKG`. `GET /version.json` reported `/assets/index-ZjccKD6r.js` (`builtAt` `2026-12-15T12:53:40.560Z`) and did not consume the API bucket.
- **Scope and exclusions:** Zero-upstream, zero-KV probes only (`/api/stop-eta` with no query string, `/__relay`, `/?url=https://x.test`, `/api/reference/probe`, `/`, `/data/stops.index.json`, `/version.json`). Did not test live upstream feed fan-out, custom-domain `caches.default` caching, local `wrangler dev`, multi-colo routing, or non-HK `451` refusals.
- **Observed results:**
  - *30 concurrent connections:* `950` `GET /api/stop-eta` requests finished in `2.43 s` (`390.4 req/s`) with `950 × 400` and `0 × 429`, showing overshoot across parallel connections before background sync.
  - *Single persistent connection (two runs):* Both runs tripped `429` after `601` allowed data-path requests (diagnostic run: `5` probe + `10` warmup + `586` stream, `616` requests in `18.35 s`; full run: `2` smoke + `10` warmup + `589` burst, first `429` at burst `#590`, burst finished after `20.88 s` with `40` `429`s), returning `Retry-After: 60`, `Cache-Control: no-store`, and `{"error":"rate_limited"}`.
  - *Shared bucket, exemptions, ordering, and spoofed headers (while throttled on the same connection):* `429` (`5/5` each) on `GET /__relay`, `GET /?url=https://x.test`, `GET /api/reference/probe`, `HEAD /__relay`, `OPTIONS /__relay`, and `GET /api/stop-eta` with a spoofed `X-Forwarded-For`; `200` on `GET /` (`4/4`) and `HEAD /data/stops.index.json` (`2/2`); `405` on `POST /api/stop-eta` (`4/4`); `403` (`5/5`, Cloudflare edge `error code: 1000`) on an inbound spoofed `CF-Connecting-IP` before reaching the Worker.
  - *Fresh TCP sockets (`Connection: close`):* `10` newly opened connections in `HKG` while throttled returned `7 × 400` and `3 × 429`, confirming delayed/partial visibility across fresh sockets in the same colo.
  - *Recovery:* `GET /api/stop-eta` returned `400` (`5/5`) after waiting `65 s`.
