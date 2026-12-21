# Security policy

HKETA is a read-only, account-free web client and a small Cloudflare Worker
that serves the app and an allowlisted same-origin relay. It has no user
accounts, payments, or server-side personal data. The security posture and
deliberately accepted trade-offs are documented in
[`docs/hardening.md`](docs/hardening.md).

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Report it privately through GitHub Security Advisories:

1. Go to the repository's **Security → Advisories → Report a vulnerability**
   (or open
   `https://github.com/warmaster726/HKETAv2/security/advisories/new`).
2. Describe the impact, the affected path/component, and the smallest
   reproduction you can share.

If private reporting is unavailable, contact the maintainer
(`@warmaster726`) through GitHub without posting exploit details publicly.

Please include:

- what an attacker can do, and what is affected (Worker relay, region gate,
  headers/CSP, rate limiter, data pipeline, dependency chain, browser storage);
- exact URL, request, or file path, and steps to reproduce;
- whether the issue affects the deployed Worker, a fork, or only local
  development;
- any suggested fix, if you have one.

Do not test against the production deployment in a way that disrupts other
riders: no high-volume floods, no attempts to exhaust Cloudflare quotas, and
no probing of upstream operator/government services. Local `npm run dev` or
`npm run worker:dev` is the right place to verify.

## Scope

In scope:

- the Cloudflare Worker and relay (`workers/api/`), including the Hong Kong
  network-location gate, allowlist, header/CSP wrapper, and rate limiter;
- the browser app (`apps/web/`, `packages/`) — XSS, unsafe data handling,
  reference-snapshot verification, or cache-poisoning paths;
- build, refresh, and publishing scripts (`scripts/`) — credential leakage,
  unsafe TLS verification, or supply-chain risks;
- committed configuration and workflow files (`.github/workflows/`,
  `wrangler.jsonc`).

Out of scope:

- **Data accuracy or availability:** wrong or missing ETAs, fares, routes, or
  upstream outages are product/data issues, not vulnerabilities. Open a
  normal issue using the bug template.
- **Documented trade-offs:** for example, the rate limiter being an
  eventually-consistent backstop that can overshoot on parallel connections,
  and the region gate being network-location rather than person-location (see
  [`docs/hardening.md`](docs/hardening.md)).
- **Third-party sites:** report issues in operator or government services to
  the operator or publisher.
- **Social engineering, physical access, or denial of service against
  upstream feeds** through excessive probing.

## Supported versions

The project is developed and deployed from `main`; security fixes land there
and are released through the normal CI-gated deploy. There are no maintained
backport branches.

## Response

Reports are acknowledged on a best-effort basis. If the issue is confirmed,
a fix goes through a normal pull request with a compliant commit identity and
is described in the advisory once a fix is published. Please allow a
reasonable window to fix the issue before disclosing it publicly.
