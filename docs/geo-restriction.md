# Hong Kong network access policy

**Role:** maintained operational guide for the deployed Worker access rule and local verification.
The Worker, `wrangler.jsonc`, and tests define actual behavior; this page explains the trust
boundary and expected responses. It is not proof of the currently deployed configuration. See the
[documentation index](README.md) for related references.

## Rule and scope

The deployed app is available only to requests that Cloudflare identifies as coming from a Hong
Kong network. Requests identified elsewhere, with no country, or with an unknown code fail closed.
This is a network-location check, not GPS, identity, citizenship, or proof of where a person is
standing. VPNs, roaming SIMs, private relays and work or school networks can cause a visitor in
Hong Kong to appear elsewhere.

The restriction covers the app page, static assets, generated data, and gateway/API paths.
`wrangler.jsonc` sets `assets.run_worker_first` to `true`, and the Worker checks the request before
serving an asset or handling a data request.

## Trust boundary

- `packages/core/src/region.ts` allows only the `HK` country code. Missing country, `XX` and `T1`
  are treated as unknown and denied.
- In production, the Worker trusts Cloudflare's IP-derived `request.cf.country`. A visitor-supplied
  `cf-ipcountry` header cannot change the decision.
- On loopback and `.local` hostnames only, the Worker accepts `cf-ipcountry` as a testing override.
  This makes local tests possible without creating a production header bypass.
- Vite's `npm run dev` server does not apply this edge restriction. The access check runs in the
  Cloudflare Worker, including under `npm run worker:dev`.

## Refusal responses

- App pages and assets return a self-contained bilingual HTML page with HTTP 451.
- `/__relay`, `/api/*` and `/data/*` requests return JSON with HTTP 451.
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

Expected: `HK` proceeds, `US` receives an HTML 451, and `XX` receives a JSON 451. The source tests
also verify that a forged header on a public hostname cannot bypass Cloudflare's country result,
and that every asset is routed through the Worker.

## Operational limits

`run_worker_first: true` sends static-asset requests through the Worker as well as gateway requests;
that additional Worker routing is intentional so the app itself cannot bypass the restriction.
Repository tests do not prove the currently deployed policy. A production check should verify both
an allowed Hong Kong connection and a refused non-Hong-Kong connection. No country check is exact:
a visitor physically in Hong Kong can be blocked if their internet traffic exits elsewhere.
