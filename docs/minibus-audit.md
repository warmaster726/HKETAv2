# Minibus catalogue audit — source-isolation findings and limits

> **Type: historical audit snapshot.** The counts and source discrepancies below belong to the
> named implementation/data baseline; updating this page did not re-crawl every ETA route or
> direction. The source-ownership safeguard remains relevant and is enforced by current builders
> and tests, but the inventory counts and older ETA-ID findings are not a fresh census. See
> [data-sources.md](data-sources.md) for current refresh procedures and
> [the documentation index](README.md) for authority/freshness rules.

Audit baseline: the commit “Remove Citybus routes misclassified as minibuses and isolate GMB catalogue sources”.

## Completed: remove wrongly classified franchised routes

The shipped minibus lists contained **1,571 entries**, but 410 were the Citybus base catalogue
copied into the minibus collection. They lacked minibus `routeId`, `routeSeq` and region.
The invalid block exactly matched all 410 entries in `ctbRoutes`, and all 410 route codes were
also present in the official Citybus route feed.

The full index build collected `sources.flatMap(source => source.routes)`. Both GMB and
Citybus builders returned a field named `routes`, so Citybus rows were then passed to
`gmbCatalogue` and labelled `GMB`. This was a source-ownership error, not 410 withdrawn or
unusual minibus services.

The fix:

- Removed exactly 410 invalid entries from `stops.index.json`'s `gmbRoutes` and 410 corresponding
  GMB-labelled rows from `routes.index.json`.
- Preserved all genuine Citybus data and all other stop, fare and operator records; only index
  build timestamps changed alongside the removals.
- Made the GMB builder expose explicit `gmbRoutes`; the combined build no longer collects other
  operators' generic `routes` fields as minibuses.
- Added shared validation in `scripts/lib/gmb-catalogue.mts`, including the catalogue-only path.
- Added seven regression tests in `scripts/test/gmb-catalogue.test.mts`, included by `npm test`.
  `data:check` also enforces native identities and exact directory/catalogue correspondence.

Examples of removed **false minibus** entries: 101 Kennedy Town → Kwun Tong (Yue Man Square),
103 Pokfield Road → Chuk Yuen, and 106 Siu Sai Wan (Island Resort) → Wong Tai Sin. Their
franchised-bus services were not removed. Genuine same-number minibuses, regional services,
return directions and specials are not blacklisted.

## Scope and evidence of the completed audit

Sources checked during the fix:

- TD's full GMB GeoJSON:
  `https://static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json`.
- The three ETA regional code lists:
  `https://data.etagmb.gov.hk/route/HKI`, `/route/KLN`, `/route/NT`.
- Citybus's official route list:
  `https://rt.data.gov.hk/v2/transport/citybus/route/CTB`.
- Both committed indexes and their original records before cleanup.

Every one of the **1,161 retained `(routeId, routeSeq)` keys** matched TD's published dataset;
the sets agreed exactly. That verifies the source identity of the retained inventory. It does
**not** prove every direction is currently operating, has a populated ETA, or is present under
the same ID in the separate ETA publisher's full catalogue.

| Committed inventory | Count |
|---|---:|
| Native minibus stop records | 4,760 |
| TD-backed native directions | 1,161 |
| Searchable minibus direction/variant rows | 1,161 |
| Hong Kong Island directions | 201 |
| Kowloon directions | 244 |
| New Territories directions | 716 |
| Remaining invalid/missing native identities in the shipped minibus lists | 0 |

These are native direction/variant records, not counts of distinct route numbers or buses.

## Source discrepancies are not automatic deletions

The regional ETA code-list check did not list **HKI 68** or **NT 301M**, while the full TD
GeoJSON still published their native journeys. They remain in the catalogue. Missing ETA data,
a refusal, a temporarily empty endpoint or unusual service hours do not establish withdrawal.

The older full ETA-ID audit, generated before this fix, reported:

- 12 ETA-published directions absent from the TD-derived directory;
- 9 TD-derived variant keys absent from that ETA catalogue, including three probable re-keys
  (78A in both directions and 76A);
- one sampled route with an empty stop list.

Those are **historical findings, not fresh full-catalogue measurements**. The source-isolation
fix did not resolve or re-measure all of them. In particular, an ETA arriving under a new native
ID can still require catalogue reconciliation; do not alias it to an unrelated service by
number alone. The old report's “withdrawn” wording was stronger than absence from one source
can prove, so it is not used as a deletion rule here.

`routeSeq` is part of native minibus identity, commonly distinguishing direction. The current
build already preserves return directions and uses the operator's per-direction names where
available. The former all-`O` direction handling and folding of equal-name directions are obsolete;
they are not the current implementation.

## Fare coverage — current snapshot (2026-11-29)

> **Superseded pipeline note — updated 2026-11-29.** The former page-scraped/name-aligned fare
> projection is no longer used by the routine build. Current GMB routes, ordered stops, and fares
> come from TD's structured XML; see `docs/data-sources.md` and `docs/logic-spec.md` §3.

The full matrix contains **98,146 OD fare cells across 1,164 native route-direction variants** and
is staged at `staging/gmb-od/current.json` in KV by the publisher workflow. Git tracks only the
compact `data/gmb-fares.json` compatibility projections; the full matrix is generated into the
ignored runner-local `data/gmb-fares-od.json` sidecar for validation and upload. The app's `byStop`
field remains each boardable stop's fare to that route sequence's final stop. TD's 16 zero-valued
records remain exact zeros in the staged matrix; no positive fare is inferred. The OD data remains
staging-only and is not consumed by the app.

The corresponding stop snapshot contains 4,773 unique GMB stop IDs. HK1980 coordinates are
converted to WGS84; the result was cross-checked against TD's GeoJSON for the same stop IDs, with
maximum offset below 0.08 m. The GeoJSON was used only for that validation, not for runtime route
or fare ingestion. The previous name-matching builder and its derived artifact have been removed from the repository.

## Reproduce the checks

- `npm run data:check`: validates native identity, duplicate keys, catalogue correspondence
  and fare coverage, as well as the other generated-data checks.
- `npm test`: includes mixed Citybus/GMB source isolation, malformed identities, duplicate keys,
  retained directions/regions/specials and shipped catalogue integrity.
- `npm run typecheck` and `npm run build`: standard compilation checks.
- For a **fresh full ETA-ID audit**, run
  `node_modules/.bin/tsx scripts/audit-minibus.mts --refresh`. The script crawls the regional
  route catalogue, samples arrivals and stop lists, and overwrites this report path. Review
  the resulting diff and record its actual coverage; cached runs are not fresh upstream audits.

The full audit can be rate-limited. Keep successfully fetched responses and report incomplete
coverage instead of deleting routes to make the warnings disappear. Use
[data-sources.md](data-sources.md) for refresh/cache details and
[logic-spec.md](logic-spec.md) §5.5 for the standing identity rule.
