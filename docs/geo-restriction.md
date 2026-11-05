# Restricting the app to Hong Kong network locations — what is actually possible

> **Decision taken (2026-11-05): option A, hard.** Goal: cost. HK only. No neighbours. No
> bypass, and uncertainty (no country, `XX`, `T1`) is refused too. What shipped is described
> in §8; the rest of this document is the analysis that led there and is kept because it is
> still true.

Question asked: *can we restrict users whose network location is not in Hong Kong?*

Short answer: **yes, three mechanisms are available and two of them cost nothing to
try — but none of them is a security boundary, and the hard version has a real bill
in edge invocations and false positives.** What follows is what the platform can tell
us, the four candidate designs, the numbers behind each, and the one shape I would
actually ship.

---

## 1. What the edge already knows about a visitor

The app is served by a Cloudflare Worker (`workers/api/src/index.ts`) with static
assets, deployed at `hketa.warmaster726.workers.dev`. Every request that reaches the
Worker carries `request.cf`, populated by Cloudflare:

| Field | Example | Useful here? |
| --- | --- | --- |
| `country` | `"HK"` | **Yes** — same value as the `CF-IPCountry` header, not client-settable |
| `continent` | `"AS"` | Maybe; reportedly not populated on Free/Business-tier plans |
| `city`, `region`, `postalCode`, `latitude`, `longitude`, `timezone` | `"Hong Kong"`, `22.27`, `"Asia/Hong_Kong"` | **No** — see accuracy below, and these are the fields the Free plan omits |
| `asn`, `asOrganization` | `AS4760`, `"HKT Limited"` | Only for "is this a datacentre/VPN" heuristics |
| `colo` | `"HKG"` | No — that is the *edge* datacentre, not the visitor |
| `verifiedBotCategory`, `client.bot` | | Yes, if we want crawlers exempt |
| `country` | `"T1"` (Tor), `"XX"` (unknown) | Pseudo-codes that must be handled explicitly |

Two facts that decide the design:

* **Cloudflare's country data comes from IPinfo** — confirmed publicly by IPinfo staff
  in a Cloudflare thread about an HK block that leaked traffic. So "Cloudflare says
  HK" means "IPinfo says this IP is HK", nothing more.
* **Country is the only granularity worth using.** Same source, same thread, same
  research: city-level IP geolocation is *25% accurate for Hong Kong* (against 100% for
  Kuwait), while country-level sits around 92–99%. Any "must be within 30 km of
  Tsim Sha Tsui" rule would be wrong three times in four.

**Free-plan availability.** `country` and `asn`/`colo` are reported as present on the
Free plan; `city`, `region`, `timezone`, `latitude`, `longitude`, `postalCode` and
`continent` were historically Business-and-above only and the docs still do not say so.
This is the one assumption I could not prove from here (it needs a deploy), so the
first step of any implementation is a six-line probe — see §6.

---

## 2. The four candidate designs

### A. Hard gate in the Worker, on the document (`451 Unavailable For Legal Reasons`)

`wrangler.jsonc` currently sends only `/__relay`, `/api/*` and `/data/stops.index.json`
through the Worker first; everything else is served by the asset layer and the Worker
never runs. To gate the page, `/` and `/index.html` have to be added:

```jsonc
"run_worker_first": ["/", "/index.html", "/__relay", "/api/*", "/data/stops.index.json"]
```

```ts
// workers/api/src/index.ts, before any other branch
const country = request.cf?.country ?? "XX";
if (country !== "HK") return gatePage(country);   // 451 + a human sentence
```

The catch: **gating `/` alone does not gate the app.** The app has no URL routing
(`navigation.ts` only pushes history depth), but `not_found_handling` means any path
serves the shell — verified on the live deployment, `GET /foo` returns `200` and the
real `index.html` straight off the asset layer, without the Worker ever running. So a
hard gate has to catch every document, which in practice means
`"run_worker_first": true` and sending the assets through the Worker too.

* Cost: from a few invocations per page load to one per asset — 14 files in `dist`
  today, of which a page load pulls `index.html`, the 511 KB bundle, the 26 KB CSS,
  `stops.index.json`, two or three icons. On the Free plan's 100,000 requests/day that
  is roughly 8–12k page loads/day before the cap, and every one of them now costs CPU
  time in a Worker that did nothing before. Not fatal; not free either.
* Blast radius: total for anyone whose traffic exits outside HK — VPN users, roaming
  SIMs, corporate proxies, expats planning a trip, me verifying the deployment.
* Honesty: it stops the *page*, not the app. The bundle is public static JS and the
  upstream APIs (`data.etabus.gov.hk`, `rt.data.gov.hk`, the relay targets) are
  CORS-open to anyone; a blocked visitor can still call them, or clone the repo.

### B. Soft gate — tell the visitor, let them in anyway

Cheapest and, for this app, the only one I would defend. The SPA asks the edge who it
is talking to and renders a dismissible banner ("Hong Kong data — you appear to be
outside Hong Kong; times may be for a city you are not in"). Everything still works.

Where to ask, in order of cost:

1. **`/cdn-cgi/trace`** — a same-origin text endpoint served by Cloudflare itself,
   *not* by the Worker (verified on this deployment: `loc=US` for a US egress,
   `colo=SEA`, no Worker invocation, no cache entry). Zero config, zero deploy, and
   the `loc=` line is the same country value as `request.cf.country`.
2. **`/api/whereami`** — six lines in the existing Worker returning
   `{ country, asn }` from `request.cf`. Documented, stable, ~one request per visit
   (cache the answer in `sessionStorage`), and it proves Free-plan field availability
   while it is being written.
3. Pure client heuristics — `Intl.DateTimeFormat().resolvedOptions().timeZone`,
   `navigator.language` — as a *supplement* only. They describe the device's settings,
   not the network, and a UK expat keeps `Asia/Hong_Kong` configured for years.

### C. Gate only the expensive paths

Leave the page open everywhere; restrict `/__relay` and `/api/stop-eta` (the only
branches that fan out to upstream APIs) to HK. This is the version to consider **if the
motivation is cost or upstream load** rather than audience: it protects the billable
work, and a blocked visitor gets a working — if empty — page.

### D. Rejected: WAF custom rules and third-party geo APIs

* **WAF / "block country" in the dashboard does not exist for this deployment.**
  Cloudflare's geo rules are zone-level; `*.workers.dev` is not a zone, so there is
  nowhere to attach the rule (this is a FAQ on their community forum). Country blocking
  via IP Access rules is Enterprise-only anyway. The Worker *is* the WAF here.
* **Third-party IP geolocation** (ipinfo/ipapi/MaxMind) adds a dependency, a key, a
  rate limit and a privacy question, to answer a question Cloudflare already answers
  with the same underlying database.

---

## 3. False positives, in order of how many users they cost

| Case | What Cloudflare reports | Effect of a hard gate |
| --- | --- | --- |
| VPN exit abroad (≈1.75 bn people use VPNs globally) | The exit country | Blocked, and they cannot tell why |
| Roaming SIM / travel eSIM in HK | The home network's country | Blocked while physically in HK |
| HK users on corporate/DNS proxies | Proxy country | Blocked |
| HK mobile IPs occasionally mis-geolocated to `CN` | `CN` | Blocked — the decision must really be "is it HK", never "is it CN" |
| Tor | `T1` | Fail-open or block, but decide it explicitly |
| Unknown | `XX` | Fail-open (blocking `XX` blocks broken networks, not foreigners) |
| Datacentre / cloud egress | Whatever the provider registered | Indistinguishable from a real VPN without `asn` heuristics |

That last row is why "network location" cannot mean "where the person is". At best it
means "where their traffic entered the internet".

---

## 4. A second, quieter cost: losing the ability to verify deployments

Every live verification of this app so far has been done from a sandbox that exits in
the **United States** (`/cdn-cgi/trace` on the live deployment reports `loc=US`). A hard
HK-only gate turns the deployed site into something that cannot be checked from here at
all: no screenshots, no "did the fare render" test, no post-deploy proof.

Any hard option therefore needs a bypass that is cheap and not a hole:

* an `ALLOW_HK_OVERRIDE` secret compared against a request header, or
* a Cloudflare **verified-bot exemption** plus a per-session token, or
* allowlist a fixed egress IP.

Alternative: gate softly, and verification is unaffected because nothing is blocked.

---

## 5. Recommendation

1. **Measure first, for a week.** The Worker already has observability on. Log
   `request.cf.country` on `/` and on `/__relay`, then read Workers Logs. If 2% of
   traffic is outside HK, a hard gate is a rounding error in cost and a real loss in
   audience; if 60% is scrapers from three datacentres, the answer is a rate limit or
   an ASN rule, not a country rule — which the current design cannot tell apart anyway.
2. **Ship B (soft), not A (hard).** Banner, dismissible, remembers the choice, stays
   silent when the edge is unsure (`XX`, `T1`, or no answer at all — fail open). One
   `/cdn-cgi/trace` fetch is enough; no Worker change, no config change, no cost.
3. **If the motivation is cost, ship C on `/api/stop-eta`** (the fan-out endpoint),
   with an allowlist for the verifier, and leave the page alone.
4. **Never treat the client-side check as enforcement.** It is a courtesy, and the
   bundle is public.

If a hard gate is genuinely wanted later — e.g. because the app is funded for HK users
only — A is a ~40-line change plus a `451` page and an override secret, with
`run_worker_first: true`, and with the false-positive list in §3 accepted in writing.
The alternative to that config change is a custom domain plus a zone-level WAF custom
rule (`ip.geoip.country ne "HK"`), which is free but moves the deployment off
`*.workers.dev`.

---

## 6. Prerequisite probe (proves the Free-plan field, ~10 minutes)

Add to the Worker, deploy once, then curl from two networks:

```ts
if (url.pathname === "/api/whereami") {
  return json({ country: request.cf?.country ?? null,
                continent: request.cf?.continent ?? null,
                asn: request.cf?.asn ?? null,
                colo: request.cf?.colo ?? null }, 200);
}
```

* From a US egress: expect `country: "US"`. (This sandbox's `cdn-cgi/trace` already
  reports `loc=US`, so the US half is verifiable from here the moment it deploys.)
* From an HK network: expect `country: "HK"`. Not verifiable from this sandbox — it
  needs one request from Hong Kong, or a phone on a HK carrier.
* Also check `/cdn-cgi/trace` on the deployed origin: if Cloudflare stops serving it
  for `*.workers.dev`, option B's cheapest form disappears and it becomes the Worker
  endpoint instead (same result, one invocation per visit).

## 7. Local testing recipe

`request.cf` is not computed locally. In `wrangler dev`, the gate can only be exercised
by injecting the value, so the read has to be written to prefer the runtime value and
fall back to the header:

```ts
const country = request.cf?.country ?? request.headers.get("cf-ipcountry") ?? "XX";
```

`curl -H 'cf-ipcountry: US' http://127.0.0.1:8787/` then simulates a blocked visitor;
omitting the header simulates `XX` (fail-open). The header fallback must never be the
production authority — a client can send it, whereas `request.cf.country` it cannot.

---

## Open questions for you

1. What is the goal — cost/load, audience, or something else? (It changes nothing about
   mechanics and everything about which of A/B/C is right.)
2. Is a blocked visitor supposed to understand *why*, or should the block be silent?
3. Should a visitor physically in Hong Kong but on an overseas VPN be let in? (With B
   they are; with A they are not.)
4. Do you want the neighbours (Macau, mainland China, Taiwan) treated as "close enough"
   for the soft banner?

---

## 8. What shipped

* `packages/core/src/region.ts` — `regionDecision(country, allowlist = ["HK"])`, fail-closed
  and case-insensitive; `countryName()` for the refusal page; five tests (HK in, seven other
  countries out, `T1`/`XX`/empty/null as `unknown`, custom allowlist, no throw on odd codes).
* `workers/api/src/index.ts` — the gate is the first thing `fetch` does. JSON on
  `/__relay`, `/api/*`, `/data/*`; a self-contained HTML page (no scripts, both themes,
  `noindex`, CSP `default-src 'none'`) everywhere else. `451`, `no-store`,
  `vary: cf-ipcountry`, `x-region-decision`. The page names the country seen and the deployed
  build's file name — the only deploy marker visible from outside Hong Kong.
* `wrangler.jsonc` — `run_worker_first: true`, with the comment that this *is* the level
  switch.
* Verified with `wrangler dev` before deploying: HK → the app, the 3.1 MB stop index with its
  immutable cache header, and a live Citybus relay response; US → `451` on `/`, on a static
  asset, on the stop index and on the relay.
* Consequence accepted: **the deployed site can no longer be checked from outside Hong
  Kong.** Post-deploy verification now proves the refusal (which is what a foreign egress
  sees) and reads the build stamp off the refusal page; the *allowed* path is proven locally
  only, and a real proof needs one request from a Hong Kong connection.

### Cost note, since the goal was cost

`run_worker_first: true` means every request — the 511 KB bundle included — is a Worker
invocation, where assets used to be served free and unlimited. A page load goes from ~1
invocation to ~8. What blocking actually saves is the *upstream* work: no relayed Citybus
fan-out, no stop-index read, no edge cache fill for foreign traffic. If the Free plan's
100,000 requests/day ever gets tight, the lever is the `run_worker_first` list, not the gate.

### Live verification (deployed `2b5ac89`, from a US egress)

| Request | Result |
| --- | --- |
| `/`, `/foo`, `/index.html` | `451`, refusal page naming "United States" |
| `/assets/index-*.js`, `/manifest.webmanifest`, `/robots.txt` | `451` — assets are inside the gate too |
| `/version.json` | `451` (the build stamp on the refusal page replaces it as the deploy marker) |
| `/data/stops.index.json`, `/api/stop-eta`, `/__relay` | `451` `{"error":"region_not_allowed","reason":"outside","country":"US"}` |
| `cf-ipcountry: HK` header, `CF-IPCountry: HK`, `X-Forwarded-For: 1.64.0.1` | still `451` — nothing a client sends changes the answer |
| Response headers | `cache-control: no-store`, `vary: cf-ipcountry`, `x-region-decision: outside` |

The allowed path was proven locally against the same build through the real Worker —
`cf-ipcountry: HK` returned the app, its `permissions-policy: geolocation=(self)` header
(so GPS still works), the 3.1 MB stop index with its immutable cache header, a live Citybus
relay response, and a browser rendering the full board. **A request from an actual Hong Kong
connection is still the one proof that only the operator can supply.**
