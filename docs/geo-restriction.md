# Hong Kong network-location access policy

## Current decision

The deployed application uses a **hard, fail-closed Hong Kong-only gate**. It is implemented,
not a proposed soft banner. The policy applies to the document, static assets, generated data
and relay/API requests because `wrangler.jsonc` sets `assets.run_worker_first: true`.

Implementation baseline: `2105c28`. The documentation update does not add a bypass, change
allowed countries or constitute a new deployment verification.

| Input | Decision |
|---|---|
| Cloudflare country `HK` | Allow |
| A different known country | Refuse |
| Missing country, unknown `XX`, Tor `T1` | Refuse |
| GPS says the device is in Hong Kong, network exits elsewhere | Refuse: GPS is not the gate's authority |

The restriction concerns **network location**, not citizenship or reliable physical location.
A VPN exit, roaming SIM, corporate proxy or incorrect IP-country classification can block a
person standing in Hong Kong. Macau and mainland China are not included in the allowlist.

## Ownership and trust boundary

- `packages/core/src/region.ts` owns `regionDecision` and country-name formatting.
- `workers/api/src/index.ts` obtains the country and applies the gate **before** relay or asset
  handling. In production, it trusts Cloudflare's `request.cf.country`, not a client header.
- `wrangler.jsonc` controls whether every path reaches the Worker first. It is the current
  all-path enforcement configuration, not merely an optimization setting.

A caller cannot gain production access by sending `cf-ipcountry: HK` or a forged
`X-Forwarded-For`. There is no production override secret, verified-bot exception or additional
country allowlist configured by this project. A network-country gate is also not user
authentication or a way to keep the public source code confidential.

## Refusal responses

| Request path | Response |
|---|---|
| `/__relay`, `/api/*`, `/data/*` | HTTP 451 with a JSON error including decision reason and country |
| Pages and other assets | HTTP 451 with a self-contained bilingual HTML refusal page |

Refusals use `cache-control: no-store`, `vary: cf-ipcountry` and `x-region-decision`.
The HTML response requires no external scripts, fonts or styles and uses a restrictive CSP.
It explains the network-country limitation and common VPN/roaming causes. When available, a
build stamp is read internally from `/version.json` through the assets binding and shown on
the refusal page; it identifies a build, not a successful rendering of the permitted app.

## Local development and testing

There are two different local paths:

1. **Vite (`npm run dev`)** serves the application and the development Citybus relay. It does
   not run the deployed Worker's region gate. A working Vite page therefore does not prove
   that the deployed access policy allows the same network.
2. **Wrangler (`npm run worker:dev`)** runs the combined Worker. Build the assets first with
   `npm run build`.

The Worker's `visitorCountry` function permits a `cf-ipcountry` test-header override **only**
when the URL hostname is loopback (`localhost`, `127.0.0.1`, IPv6 loopback) or ends in `.local`.
For those local hosts it checks the header before the runtime country. On production and other
hostnames it ignores the client header and uses `request.cf.country` alone.

For example, against a loopback Wrangler server (use its actual listening port):

```bash
curl -i -H 'cf-ipcountry: HK' http://localhost:8787/
curl -i -H 'cf-ipcountry: US' http://localhost:8787/
curl -i -H 'cf-ipcountry: XX' http://localhost:8787/data/stops.index.json
```

Expected: HK reaches normal handling; US receives an HTML 451; XX receives a JSON 451 on the
data path. Missing-header behaviour depends on whether the local runtime supplied a country;
if both sources are absent, the result is refused, **not fail-open**. The local header facility
must not be copied into a general production header fallback.

## Verification scope

A complete verification should distinguish these checks:

- Pure decision tests for allowed, outside and unknown inputs.
- Local Worker checks for allowed/refused page, asset and data/API paths.
- A production request from a non-Hong Kong network proving the refusal, including attempted
  spoofed country headers.
- A production request from an actual Hong Kong network proving page load, asset/data access,
  geolocation permissions policy and relay behaviour.

Historical project verification established the local allowed path and production refusal from
an overseas egress. That does **not** verify today's deployed build or the production allowed
path from Hong Kong. Neither repository tests nor a refusal-page build stamp can replace that
last check. No new production-region probe was performed for this documentation update.

## Operational trade-offs

`run_worker_first: true` sends static-asset requests through the Worker as well as API calls.
It can therefore increase Worker invocations compared with serving static assets directly.
Blocking foreign traffic avoids downstream relay/fan-out work, but is not a claim that all
costs disappear or that a specific current usage/quota has been measured.

A data-path-only gate or a soft warning would be a different policy. They are **not enabled**.
Changing the scope requires an explicit product decision, a configuration/rule update and
checks for both permitted and refused paths. Do not silently relax the gate to make an
overseas verification succeed.
