# HK Bus ETA — nearby arrivals widget

Real-time Hong Kong bus and minibus arrivals at the stops near you, for the routes
you actually care about. Browser-first, installable as a PWA, theme-aware, and
designed to become a floating desktop mini-widget.

**Status:** Step 1 complete — architecture chosen, monorepo scaffolded, all three
operator feeds parsed and tested, live KMB board running.

```
docs/
  00-stack-decision.md     ← why TypeScript / React / Vite, and what was rejected
  01-verified-api-notes.md ← live-probed API facts, traps and exact payload shapes
packages/core/             ← DOM-free model + adapters + geo (shared by every surface)
apps/web/                  ← React 19 + Vite + Tailwind v4 PWA
workers/api/               ← optional Cloudflare Worker relay (allowlisted, cached)
scripts/build-stop-index.mjs ← build-time stop directory generator
```

## Quick start

```bash
npm install
npm run index:stops     # build the stop directory (KMB + GMB; ~5 s)
npm run dev             # http://localhost:5173
npm test                # 19 adapter/geo tests against real captured payloads
npm run typecheck
```

`npm run index:stops -- --include-ctb` additionally enumerates the entire Citybus
network (~3,500 requests, several minutes, resumable via `.cache/`).

## What works today

- **Nearest stops from your GPS** (or a default location) using a locally cached
  stop index — 11,553 stops in 1.71 MB, served from IndexedDB after first load.
- **Live KMB/LWB arrivals** at each nearby stop, auto-refreshing every 30 s, with
  countdowns derived from absolute `+08:00` timestamps.
- **Honest states:** `live` / `scheduled` (timetable, not GPS) / `no-signal` /
  `suspended` are four distinct things and are never rendered as "0 min".
- **System / Light / Dark** theme via CSS tokens — follows the OS live, with a
  manual override that survives reloads and does not flash on first paint.
- **Adapter layer for all three operators** (KMB/LWB, Citybus, GMB) with Zod
  validation at every boundary.

## Design decisions worth knowing

| Decision | Why |
|---|---|
| No backend for the happy path | All feeds send `access-control-allow-origin: *`. The Worker exists only as a CORS/caching/batching layer, never a requirement. |
| Stop directory built at build time | There is no "nearby stops" API. TD's files are 20–78 MB and the BUS file's ids **don't match** the operator ETA ids, so a generated index is the only workable path. |
| Normalized `ServiceRef` discriminated union | "1A" is not one service — KMB/LWB/CTB/GMB all reuse route numbers, and KMB has `service_type`, GMB has `(routeId, routeSeq)`. The type system enforces this. |
| Theme = CSS variables only | Zero `dark:` variants in components; new components are theme-correct by default, and the same tokens can be handed to a native widget later. |
| `null` ETA ≠ 0 minutes | Modelled as `ArrivalState`, so "訊號未回傳" can't silently render as "arriving". |
| Saved pins are primary, GPS secondary | Geolocation gets denied, and a desktop widget can't rely on it at all. |

## Roadmap

1. ~~Stack + scaffold + adapters~~ ✅
2. CTB stop directory (route enumeration) + GMB route catalogue → nearby board for
   all three operators, fanned out through the Worker for Citybus.
3. Pin management (route × stop × direction), route search, zh-HK/en i18n.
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
