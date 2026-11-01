# Verified API notes — probed live, 2026-11-01

Everything here was **measured against the live endpoints from this machine**, not
copied from blog posts. Sample payloads live in `packages/core/fixtures/` and are
asserted by `npm test`.

## CORS — verified

| Endpoint | `access-control-allow-origin` |
|---|---|
| `data.etabus.gov.hk/v1/transport/kmb/*` (KMB/LWB) | `*` ✅ |
| `rt.data.gov.hk/v2/transport/citybus/*` (Citybus) | `*` ✅ |
| `data.etagmb.gov.hk/*` (GMB) | `*` ✅ |
| `static.data.gov.hk/td/routes-fares-geojson/*.json` | `*` ✅ |
| `rt.data.gov.hk/v2/transport/nlb/*` (NLB, not yet wired) | — not probed |

> **Correction to the Step 0 doc:** the widely repeated claim that the Transport
> Department GeoJSON has *no* CORS headers is **false** — it sends `*`. It is still
> unusable at runtime, but for a better reason: **20.6 MB (GMB) / 78.5 MB (BUS)**.
> Pre-processing at build time is right; the rationale was wrong.

## Response shapes and traps

### KMB / LWB — `data.etabus.gov.hk/v1/transport/kmb`

| Call | Notes |
|---|---|
| `GET /stop` | 6,774 stops, **1.19 MB**. The only bulk directory available. |
| `GET /stop-eta/{stopId}` | **Best endpoint in the project** — every route at that stop in one call, so a "nearby" board needs no route picker. |
| `GET /route-stop/{route}/{bound}/{service_type}` | `seq` and `service_type` come back as **strings** here. |
| `GET /eta/{stop}/{route}/{service_type}` | `service_type` is a **number** here. Same field, two types. |

- `co` is `"KMB"` **or `"LWB"`** — never assume KMB.
- `eta: null` is common (no prediction). Not zero minutes. `rmk_en: "Scheduled Bus"` / `rmk_tc: "原定班次"` means timetable-derived, not GPS.
- `lat`/`long` are **strings**, and the field is `long`, not `lng`.
- Stop ids are 16-char hex (`A3ADFCDF8487ADB9`).

### Citybus — `rt.data.gov.hk/v2/transport/citybus`

- **There is no bulk stop endpoint.** `GET /stop` returns **HTTP 422**. The directory must be built by enumerating routes → `route-stop` → unique stop ids → `GET /stop/{id}` each (~1,048 route×direction combos, then ~2–3k stops).
- **Unknown stop ids return HTTP 200 with `"data": {}`** — a silent empty object, not a 404. Always check `data.stop` exists. (Verified: `/stop/000360` → `{}`.)
- Direction is spelled `inbound`/`outbound` in the **URL** but returns as `"I"`/`"O"` in the **payload**.
- `GET /eta/CTB/{stop}/{route}` only ever returns one route — a nearby board must fan out, or batch through the Worker.
- Stop ids are 6-digit zero-padded (`001145`).

### Green minibus — `data.etagmb.gov.hk`

- `GET /eta/stop/{stopId}` — one call, **all routes at that stop**. Same convenience as KMB's `stop-eta`.
- Rows identify the service **only** by numeric `(route_id, route_seq)`; the printed route code and destination are **not** in the ETA feed. They come from the catalogue (below) — this is what `parseGmbStopEta`'s resolver parameter is for.
- `enabled: false` = service withdrawn → render "suspended". `eta: []` with `enabled: true` = simply outside service hours → "no signal". **These are different states.**
- Remark `"Scheduled"` / `"未開出"` = bus hasn't departed yet, so the timestamp is timetable-derived.
- `GET /stop/{id}` gives coordinates under `coordinates.wgs84.{latitude,longitude}` **and** a `hk80` grid pair. `hk80` is a projected coordinate system — using it as lat/lng puts every pin in the sea.
- `GET /route/{region}/{code}` returns a **list** of service variants, each with a nested `directions[]` array containing `route_seq`. There is no top-level `route_seq`.

### TD routes-fares GeoJSON — the build-time goldmine

`static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json` — 20.6 MB, **UTF-8 BOM**.

- 13,165 features, **one Point feature per route-stop**, not route LineStrings.
- Properties include `routeId`, `routeSeq`, `stopSeq`, `stopId`, `stopNameC/E`, `district`, `routeNameE`, `locEndNameE`, `fullFare`.
- GMB `stopId` **matches the GMB ETA API exactly** → one download yields the whole GMB stop directory *and* the `(routeId, routeSeq)` → route-code/destination catalogue, with zero N+1 requests.
- Dedupes to **4,779 unique stops** and **1,167 route variants**.

`JSON_BUS.json` — 78.5 MB, same schema, `companyCode` counts:

```
KMB 26,338 · CTB 17,359 · KMB+CTB 4,973 · LWB 3,540 · NLB 2,634 · LRTFeeder 790 · DB 249 · XB 107 · PI 91 · LWB+CTB 22
```

> ⚠️ **But its `stopId` is a different id space from the operators' ETA APIs.** KMB rows carry `stopId: 4001` while the KMB API uses `18492910339410B1`; CTB rows carry `stopId: 360` and querying `rt.data.gov.hk/.../stop/000360` returns `"data": {}`. So this file **cannot** be joined to the ETA feeds for buses — it is useful only for fares and route geometry. GMB is the exception where the ids line up.

## General rules confirmed on every feed

- All timestamps are ISO-8601 with **`+08:00`**; there is no UTC anywhere. Compute countdowns locally from the absolute time.
- Every payload carries `generated_timestamp` — use it for "data is X min old" banners.
- **No feed provides vehicle GPS positions.** Any map with moving buses is either a different dataset or invented.
- Data refreshes roughly **once per minute**. Polling faster than ~30 s is waste (and impolite to a free public API).
- Keyless: no API keys, no auth, no rate-limit headers observed. Still throttle and cache.
