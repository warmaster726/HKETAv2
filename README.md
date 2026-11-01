# HK Bus ETA — nearby arrivals widget

Real-time Hong Kong bus and minibus arrivals at the stops near you, for the routes
you actually care about. Browser-first, installable as a PWA, theme-aware, and
designed to become a floating desktop mini-widget.

**Status:** Step 2 complete — nearby board across **all three operators** (KMB/LWB,
Citybus, green minibus), saved route pins, operator filter, live-tested adapters.

```
docs/
  00-stack-decision.md         ← why TypeScript / React / Vite, and what was rejected
  01-verified-api-notes.md     ← live-probed API facts, traps and exact payload shapes
  02-git-and-deploy.md         ← GitHub deploy key + Cloudflare Pages/Worker setup
  03-data-source-strategy.md   ← is there an integrated ETA feed? (no — but there is a
                                 better directory source)
packages/core/             ← DOM-free model + adapters + geo (shared by every surface)
apps/web/                  ← React 19 + Vite + Tailwind v4 PWA
workers/api/               ← optional Cloudflare Worker relay (allowlisted, cached)
scripts/build-stop-index.mjs ← build-time stop directory generator
```

## Quick start

```bash
npm install
npm run dev             # http://localhost:5173 — the committed index is ready to use
npm test                # 21 adapter/geo tests against real captured payloads
npm run typecheck
```

Only needed after a data refresh (see below):

```bash
npm run index:stops     # KMB + GMB, ~5 s
npm run refresh:data    # + Citybus enumeration (~3,500 requests, ~30 min)
```

## What works today

- **Nearest stops from your GPS** (or a default location) out of a locally cached
  directory of **~14k stops**, served from IndexedDB after first load.
- **One merged departure board** across KMB/LWB, Citybus and green minibus,
  sorted by actual arrival time, refreshed every 30 s on visible tabs only.
- **Saved pins — (route × stop × direction)** — the unit that actually matters:
  the two sides of Castle Peak Road are different stops with different ETAs.
  Pinned routes are queried exactly, are never capped, and work with GPS denied.
- **Operator filter** (all / 九巴·龍運 / 城巴 / 小巴).
- **Real-time only:** operator predictions by default; timetable-derived rows
  (原定班次 / 未開出) are hidden behind an explicit toggle and never shown as a
  countdown.
- **Honest states:** `live` / `scheduled` / `no-signal` / `suspended` are four
  distinct things and are never rendered as "0 min".
- **System / Light / Dark** theme via CSS tokens — follows the OS live, with a
  manual override that survives reloads and does not flash on first paint.

## Design decisions worth knowing

| Decision | Why |
|---|---|
| The Worker is required — for Citybus | KMB/GMB/NLB send `access-control-allow-origin: *` and are called directly. **Citybus sends no CORS header on success**, so the browser cannot read it without a relay. A Vite middleware provides the same relay in dev. |
| Stop directory built at build time | There is no "nearby stops" API. TD's files are 20–78 MB and the BUS file's ids **don't match** the operator ETA ids, so a generated index is the only workable path. |
| Normalized `ServiceRef` discriminated union | "1A" is not one service — KMB/LWB/CTB/GMB all reuse route numbers, and KMB has `service_type`, GMB has `(routeId, routeSeq)`. The type system enforces this. |
| Theme = CSS variables only | Zero `dark:` variants in components; new components are theme-correct by default, and the same tokens can be handed to a native widget later. |
| Real-time predictions only | The feeds mix GPS-derived predictions with timetable-derived times (KMB 原定班次, GMB 未開出). Timetable rows are `state: "scheduled"`, hidden by default, and never rendered as a countdown — otherwise the board would be indistinguishable from a map app's schedule. |
| `null` ETA ≠ 0 minutes | Modelled as `ArrivalState`, so "訊號未回傳" can't silently render as "arriving". |
| Saved pins are primary, GPS secondary | Geolocation gets denied, and a desktop widget can't rely on it at all. |
| Citybus sweeping gets you blocked | ~3,400 requests at concurrency 8 earned this sandbox a CloudFront 403. The builder now paces requests, caches every response on disk, and treats 403 as fatal rather than "stop not found". |
| Citybus nearby is capped at 8 routes/stop | Its ETA API is per (stop, route) — there is no bulk call. Pins are never capped, so your own lines are always exact; the Worker exists to batch this properly. |
| The stop index is committed to git | It is a 2 MB monthly artifact; committing it means CI builds in seconds instead of hammering 3,500 government endpoints per deploy. |

## Deployment

One Worker serves **both** the SPA and the Citybus relay, on the same origin — so
there is no cross-origin request and no relay URL to configure. Details:
**[docs/04-deploy-private-repo.md](docs/04-deploy-private-repo.md)**.

| Cloudflare setting | Value |
|---|---|
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` (empty) |
| Config | `wrangler.jsonc` (name `hketa`, assets from `apps/web/dist`, relay first on `/__relay`) |

| Route | Serves |
|---|---|
| `/__relay?url=…` | allowlisted, edge-cached proxy (Citybus needs it — see `docs/01`) |
| everything else | static assets with SPA fallback |

CI runs tests/typecheck on every push; `.github/workflows/deploy.yml` is a manual
alternative for deploying from GitHub Actions instead.

## Roadmap

1. ~~Stack + scaffold + adapters~~ ✅
2. ~~Citybus directory + GMB catalogue + multi-operator nearby board + pins~~ ✅
3. Route search (find a line without being near it), zh-HK/en i18n, reorder pins.
4. PWA (manifest + service worker, offline shell) + **Document Picture-in-Picture**
   floating mini window.
5. Deploy to Cloudflare Pages + Worker; optional background push.
6. *(Optional)* Tauri shell for a true always-on-top window, then native
   WidgetKit / WinAppSDK providers reading a JSON snapshot.

## Data attribution

Real-time data from [DATA.GOV.HK](https://data.gov.hk) (KMB/LWB, Citybus, GMB
operators via the Transport Department). Unofficial client — arrivals are
indicative; always check the operator's own display.

## Screenshots

`shot-light.png` and `shot-dark.png` at the repo root, captured from the running
dev server.
