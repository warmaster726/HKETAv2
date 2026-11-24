# Hong Kong network access policy

**Role:** maintained operational guide for the deployed Worker access rule and local verification.
The Worker, `wrangler.jsonc`, and tests define actual behavior; this page explains the trust
boundary and expected responses. It is not proof of the currently deployed configuration. See the
[documentation index](README.md) for related references.

## Rule and scope

Public app and API requests are available only to requests that Cloudflare identifies as coming
from a Hong Kong network. Requests identified elsewhere, with no country, or with an unknown code
fail closed. There is one narrow machine-to-machine exception: `GET /api/ambiguity-reports` and
`POST /api/pattern-audit-runs` may be called from a foreign network by the repository's exact
scheduled/manual GitHub Actions workflows, after GitHub OIDC verification and the existing admin
bearer-token check. No page, asset, public intake, or other API receives this exception.

The visitor rule is a network-location check, not GPS, identity, citizenship, or proof of where a
person is standing. VPNs, roaming SIMs, private relays and work or school networks can cause a
visitor in Hong Kong to appear elsewhere.

The restriction covers the app page, static assets, generated data, and gateway/API paths except
for that endpoint-scoped machine identity. `wrangler.jsonc` sets `assets.run_worker_first` to
`true`, and the Worker checks the region/OIDC policy before serving an asset or handling a data
request.

## Trust boundary

- `packages/core/src/region.ts` allows only the `HK` country code. Missing country, `XX` and `T1`
  are treated as unknown and denied.
- In production, the Worker trusts Cloudflare's IP-derived `request.cf.country`. A visitor-supplied
  `cf-ipcountry` header cannot change the decision.
- On loopback and `.local` hostnames only, the Worker accepts `cf-ipcountry` as a testing override.
  This makes local tests possible without creating a production header bypass.
- The foreign exception accepts only a signed GitHub OIDC token for audience `hketa-pattern-alerts`,
  repository `warmaster726/HKETA`, one of the two named workflow files on `main`, the `schedule` or
  `workflow_dispatch` event, and `runner_environment: github-hosted`. The endpoint handler still
  requires `AMBIGUITY_REPORT_ADMIN_TOKEN`. Worker verification fails closed if GitHub's JWKS cannot
  be fetched or the signature/claims are invalid. This is workflow identity, not an IP allowlist;
  see GitHub's [OIDC reference](https://docs.github.com/en/actions/reference/security/oidc).
- Vite's `npm run dev` server does not apply this edge restriction. The access check runs in the
  Cloudflare Worker, including under `npm run worker:dev`.

## Refusal responses

- App pages and assets return a self-contained bilingual HTML page with HTTP 451.
- `/__relay`, `/data/*`, the public ambiguity intake, and all other `/api/*` requests return JSON
  with HTTP 451 when the region check fails.
- For non-Hong-Kong requests, the two approved alert endpoints continue into their
  bearer-protected handlers only after the exact GitHub OIDC claims pass. An ordinary Hong Kong
  request needs no OIDC token; a valid foreign OIDC token without the admin bearer secret still
  cannot read or submit report data.
- Refusals use `cache-control: no-store` and vary by `cf-ipcountry`, so a refusal is not cached
  for a visitor in another country.

The page explains that the app is limited to Hong Kong networks and suggests common causes when a
visitor is in Hong Kong but their connection is identified elsewhere. It uses no external fonts,
images or scripts.

## Local verification

Build the app first, then start the combined Worker with `npm run worker:dev`. Using the actual
port printed by Wrangler, test the local override:

```bash
curl -i -H 'cf-ipcountry: HK' http://localhost:8787/
curl -i -H 'cf-ipcountry: US' http://localhost:8787/
curl -i -H 'cf-ipcountry: XX' http://localhost:8787/data/stops.index.json
```

Expected: `HK` proceeds, `US` receives an HTML 451, and `XX` receives a JSON 451. An ordinary
non-HK request to either alert endpoint also receives 451 unless the exact OIDC identity and bearer
secret are supplied. The source tests verify the OIDC allowlist, endpoint binding, bearer-token
requirement, rejection of self-hosted/wrong-workflow claims, that a forged header on a public
hostname cannot bypass Cloudflare's country result, and that every asset is routed through the
Worker.

## Operational limits

`run_worker_first: true` sends static-asset requests through the Worker as well as gateway requests;
that additional Worker routing is intentional so the app itself cannot bypass the restriction.
Repository tests do not prove the currently deployed policy. A production check should verify an
allowed Hong Kong connection, a refused ordinary non-Hong-Kong connection, and successful/failed
OIDC access from the two approved workflows. No country check is exact: a visitor physically in
Hong Kong can be blocked if their internet traffic exits elsewhere.
