# HKETA — Hong Kong arrivals near you

A browser-first arrivals board for **KMB/LWB, Citybus, New Lantao Bus (NLB) and green
minibuses**. Open a nearby stop, search for a route, save a line, or follow a selected
departure through its published stops. The interface supports English and Traditional Chinese,
with system, light and dark themes.

**Current status:** the stop-first web app, all four operator families, route/variant search,
saved lines, published fares and best-effort departure following are implemented. A web-app
manifest and installation icons are included. An offline service worker, floating
Picture-in-Picture window and native desktop widgets are **not implemented**.

[Application](https://hketa.warmaster726.workers.dev/) ·
[Logic specification](docs/logic-spec.md) · [Data maintenance](docs/data-sources.md) ·
[Minibus audit](docs/minibus-audit.md)

> The deployed app is available only from **Hong Kong network locations**. Connections identified
> outside Hong Kong, or with an unknown location, are blocked. VPNs, roaming and work networks can
> affect this check; see [the access policy](docs/geo-restriction.md).

## Quick start

Use **Node.js 20.19 or newer** and npm. The generated data is committed; no operator crawl is
needed to start the app.

```bash
npm ci
npm run dev             # Vite, normally http://localhost:5173
npm test
npm run typecheck
npm run data:check
npm run build
```

Vite provides the Citybus relay during development. Production uses one Cloudflare Worker
for both the SPA and the relay, so no separate relay URL is required for the standard setup.
Geolocation requires a secure context, such as HTTPS or localhost.

## What the app does

### Nearby stops and scoped boards

- Watches device location and re-centres as the rider moves. A recent cached fix covers the
  initial wait; the fallback is Central Ferry Piers, clearly identified as a default location.
- Uses one canonical stop grouping for nearby results, search and opened stop boards.
  Operators remain separate unless a source confirms a shared physical pole.
- Groups compatible poles by their **full named location**, not by a shared road prefix.
  Distance and compass heading are not group-membership requirements. Published conflicting
  shared-route directions can veto a group; confirmed same-operator terminals have a specific
  exception. Groups contain at most 12 poles and use the largest-valid-clusters-first policy.
- Opens only the selected canonical group, not every nearby operator's routes. Its board is
  one flat list sorted by the next unexpired bus, with no separate NLB or minibus section.
- Keeps published boarding lines visible when no ETA is available. A missing price or silent
  feed is not evidence that a route does not exist.

### Joint KMB/LWB–Citybus services

- Combines corresponding joint services using the generated route/journey ledger rather
  than assuming that the companies' direction letters agree.
- Imports a partner feed only for a verified corresponding boarding call and service/bound.
  This is a separate local matching rule: it retains its 40 m and direction safeguards even
  though canonical stop grouping has no distance/heading requirement.
- Keeps valid partner arrivals when the selected operator's own feed is empty, pending or
  failed. It does not widen the query scope or borrow an opposite-bound or consecutive stop.
- Shows one combined collapsed summary. Separate company arrival/fare summaries appear only
  when expanded; operator badges remain on expanded departures.
- Colours the main plate for the next unexpired bus. With no upcoming timed prediction, it
  uses the opened stop's operator colour and omits the meaningless collapsed next-operator badge.

### Routes, variants and departure following

- Searches route numbers and stop names without requiring the rider to be nearby. Exact
  numbers share result slots across operators before additional variants consume the budget.
- Retains ordinary, alternate and special journeys, with the operators' published descriptions
  and destinations. Circular routes and repeated calls are represented explicitly.
- Opens the tapped native journey: NLB keeps its `routeId`; green minibuses keep both
  `routeId` and `routeSeq`. Cache keys also distinguish these journeys and their call lists.
- Follows a selected departure with **best-effort prediction matching** before and after the
  tapped stop. The selected ETA may update; uncertain calls remain gaps without blanking
  independently supported later calls.
- Retains previously observed past values as **earlier predictions**, not actual arrival
  records. It cannot recover vanished upstream predictions that were never observed.
- Displays times without approximation symbols or a best-effort explanation paragraph.
  Per-time tooltips and accessible prediction statuses remain. The heading keeps the original
  selection; neither it nor the matched chain is GPS vehicle tracking.
- Keeps repeated stop visits separate and rejects stale/failed snapshots as current ETAs.
  The line view has variant controls, but no “Running now” sentence or query for that sentence.

### Fares, saved lines and presentation

- Shows published boarding fares where the source supports a per-stop price; never guesses
  prices from distance, speed or a similarly named fare section.
- Keeps NLB prices per native journey and selects one weekday/holiday fare using the Hong Kong
  date. Sunday and official general holidays use the holiday table; an ordinary Saturday does not.
- Distinguishes live predictions, scheduled times and no-prediction states. Scheduled times
  remain identifiable rather than becoming live countdowns.
- Saves route × stop × direction selections, with expandable departures and reordering.
- Preserves navigation history, search text and scroll positions; supports browser back and
  an edge-swipe back gesture.
- Uses operator-published English/Chinese names and descriptions. Full named locations remain
  in the data; headings omit pole codes/generated native-ID suffixes and hide the long
  merged-pole description.

## Committed data and verification

The following is the repository snapshot after the source-isolation fix in **`2105c28`**,
not a claim that every published journey is currently running or has live ETA coverage.

| Operator family | Native stop records | Searchable route/journey rows |
|---|---:|---:|
| KMB/LWB | 6,773 | 1,605 |
| Citybus | 2,594 | 925 |
| Green minibus | 4,760 | 1,161 |
| NLB | 332 | 66 |
| **Total** | **14,459** | **3,757** |

Route rows include directions and variants; they are **not counts of distinct route numbers**.
Native stop records are counted before canonical grouping. LWB uses the KMB data namespace.

The minibus audit found **410 Citybus records wrongly copied into the minibus catalogue**.
They have been removed from both indexes, while their Citybus data was preserved. All
1,161 retained native minibus direction keys match TD's published GeoJSON. The builder now
collects only explicitly GMB-owned variants and rejects malformed/duplicate native identities.
Absence from the ETA catalogue alone does not justify deleting a TD-published journey.

The minibus fare file contains **455 flat-table variants**, **693 sectional variants**, and
**13 without a usable fare table**. A sectional route does not acquire an invented per-stop
price. Where two published fare sources disagree, the existing policy uses the higher figure
and records the discrepancy; missing tables and missing route-wide prices are different things.

The implementation baseline passes **638 tests**: 11 script tests, 455 core tests, 31 domain
tests and 141 web tests. Type checking, the production build and data checks also pass.
These are repository checks, not a guarantee that every upstream endpoint is available or that
the latest Cloudflare deployment has been independently verified from a Hong Kong connection.

## Repository layout

```text
apps/web/                   React 19 + Vite + Tailwind v4 browser app
packages/domain/            Pure identity, fare, time, circular and row-building rules
packages/core/              Feed adapters, matching, search, translations and generated evidence
workers/api/                Cloudflare Worker: Hong Kong access gate, Citybus relay and data
scripts/                    Data builders, audits and regression checks
scripts/lib/                Shared build-time source/identity and journey-label helpers
data/                       Committed operator directories, catalogues, fares and patterns
docs/                       Current rules, maintenance guides and labelled historical audits
brand/                      Logo source and presentation rules
```

## Maintaining operator data

Read [docs/data-sources.md](docs/data-sources.md) before rebuilding. Refreshes access external
services and can be slow or rate-limited; do not interpret a blocked request as a withdrawn route.

| Task | Command |
|---|---|
| Check provenance, identities and fare coverage | `npm run data:check` |
| Rebuild route catalogue from the existing directory | `npm run data:routes` |
| Refresh NLB journeys, dated fares and stops | `npm run data:nlb` |
| Refresh NLB service notes/footnotes | `npm run patterns:nlb`, then `npm run data:nlb` |
| Refresh green minibus directory only | `npm run index:stops -- --gmb-only` |
| Refresh the complete directory, including Citybus | `npm run refresh:data` |
| Rebuild fares, catalogue, NLB notes/calendar and run checks | `npm run data:refresh` |

`data:refresh` is **not** a fresh full-directory census. It starts with `variants:build`, which
requires the Citybus mobile census cache. Populate/update that cache with
`npm run variants:ctb -- --all` and, for English names, `npm run variants:names -- --all` first.
A bare `index:stops` excludes Citybus; use the full or targeted commands above deliberately.

The two shipped indexes have separate content hashes/cache tags. Data changes require a new
build/deployment; editing a source JSON file is not a production refresh on its own.

## Deployment and access policy

One Worker serves both `apps/web/dist` and the Citybus API relay. Configuration lives in
[`wrangler.jsonc`](wrangler.jsonc).

| Setting | Value |
|---|---|
| Worker name | `hketa` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Assets | `apps/web/dist`, SPA fallback |
| Region gate | `run_worker_first: true`; Hong Kong only, fail-closed |

GitHub [CI](.github/workflows/ci.yml) runs `npm run review:app` on main pushes and pull requests —
the same command a person runs before committing, defined once in `package.json`:
`npm test`, `npm run typecheck`, `data:check`, `audit:routes` and the production build. Cloudflare Workers Builds is the main deployment path. The GitHub
[manual deploy workflow](.github/workflows/deploy.yml) is an alternative: it tests, type-checks,
builds and deploys using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets.
Do not enable a second automatic deployment path that races the Cloudflare build.

The Worker checks the network location before serving the page, static assets, data or relay.
Only connections identified as Hong Kong proceed; unknown locations fail closed. Vite's local
development server does not apply this edge restriction. See the
[Hong Kong access policy](docs/geo-restriction.md) and [automatic testing guide](docs/testing.md).

## Known limits and unfinished work

- ETA feeds are short prediction windows, not stable vehicle identities or arrival histories.
  Best-effort matches can be wrong; missing and ambiguous data remain visible as gaps.
- TD's minibus directory and the ETA catalogue can disagree about IDs or route coverage.
  The retained TD inventory is not a blanket assertion of live ETA support.
- Unpublished fares stay unknown; a route without an ETA or fare is not automatically invalid.
- NLB shared-stop predictions cannot always identify a same-destination special journey.
- Citybus network crawls can be rate-limited; successful cached results do not prove freshness.
- The production bundle still emits Vite's existing >500 kB chunk warning.
- The web-app manifest is present, but offline-shell/service-worker support, a floating window,
  background push and native widget shells remain future work, not shipped features.

## Documentation map

- [Logic specification](docs/logic-spec.md): current grouping, joint-feed, fare and following rules.
- [Data sources](docs/data-sources.md): every generated file, its source and refresh path.
- [Minibus audit](docs/minibus-audit.md): the source-isolation fix and remaining source discrepancies.
- [Languages](docs/i18n.md): translation ownership, coverage and tests.
- [Automatic testing](docs/testing.md): every local and CI gate, and what it cannot prove.
- [Hong Kong access policy](docs/geo-restriction.md): network-country restriction and local verification.
- [Citybus mobile API](docs/citybus-mobile-api.md): operator journey census and build inputs.
- [Citybus legacy pattern audit](docs/citybus-patterns.md), [variant audit](docs/variant-audit.md)
  and [KMB duplicate audit](docs/kmb-duplicates.md): historical measurements, not current inventories.

Logo rules and source examples are in [brand/logo.html](brand/logo.html).

## Data attribution

Data comes from [DATA.GOV.HK](https://data.gov.hk/), the Transport Department and the operators'
published sources. HKETA is an **unofficial client**. Predictions and fare information can change;
always check the operator's own display and published fare rules.
