# Verified API notes — probed live, 2026-11-01

Everything here was **measured against the live endpoints from this machine**, not
copied from blog posts. Sample payloads live in `packages/core/fixtures/` and are
asserted by `npm test`.

## CORS — verified in a real browser, and a correction

This is the single most important finding in the project, and it took a real
browser to see it.

| Endpoint family | `access-control-allow-origin` on **success (200)** |
|---|---|
| `data.etabus.gov.hk/v1/transport/kmb/*` (KMB/LWB) | `*` ✅ callable from the browser |
| `data.etagmb.gov.hk/*` (GMB) | `*` ✅ callable from the browser |
| `rt.data.gov.hk/v2/transport/nlb/*` (NLB) | `*` ✅ callable from the browser |
| `static.data.gov.hk/td/routes-fares-geojson/*` | `*` ✅ (but 20–78 MB — build time only) |
| **`rt.data.gov.hk/v2/transport/citybus/*`** | **absent ❌** — browser cannot read any response |

> ### ⚠️ Correction (was wrong in the Step 0 doc)
> I originally recorded Citybus as CORS-enabled, based on `curl` probes. That was
> wrong, and the reason is instructive: **Citybus sends `access-control-allow-origin: *`
> on its *error* responses (403/404/422) but NOT on successful 200s.** `curl` does not
> enforce CORS, so probing headers with curl on a deliberately-invalid request returns
> `*` and looks like success. Only a browser caught it:
>
> ```
> Access to fetch at 'https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/001145/11'
> from origin 'http://localhost:5173' has been blocked by CORS policy:
> No 'Access-Control-Allow-Origin' header is present on the requested resource.
> ```
>
> **Consequence: the Cloudflare Worker relay is REQUIRED for Citybus.** It is no longer
> optional resilience — it is the only way the browser can read Citybus data. KMB, GMB
> and NLB still work directly, so the relay is only in the path for Citybus requests
> (and locally the Vite dev server provides an identical allowlisted relay).

## Rate limiting — verified the hard way

Sweeping ~3,400 Citybus requests at concurrency 8 was enough to get this sandbox's IP
**blocked by CloudFront with HTTP 403 on every subsequent request** (any user-agent,
any endpoint — KMB unaffected). The block outlasted the session.

Hard-won rules, now enforced in `scripts/build-stop-index.mjs`:

- Default concurrency **3**, with 120–240 ms randomised pacing per Citybus request.
- Every response is cached on disk (`.cache/ctb-http/`), so an interrupted or
  blocked sweep resumes instead of re-hammering the API.
- **HTTP 403 is a hard error, never "no such stop".** Treating it as "missing" would
  silently produce an incomplete directory that looks perfectly healthy.
- Run `--include-ctb` rarely; the generated index is committed so CI never sweeps.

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

Measured directory build: **410 route codes → 820 route×direction calls → 2,594 unique
stop ids → 2,148 stops with usable details.** The other 446 ids are referenced by
`route-stop` but return `"data": {}` from `/stop/{id}` (retired or internal-only stops),
so they cannot be indexed — they have no name and no coordinates.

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

## Product rule: real-time predictions only

The app shows **operator-published predicted arrival times**, not schedules. The feeds
mix the two, so each operator has a marker that must be honoured:

| Operator | Timetable-derived marker | Meaning |
|---|---|---|
| KMB/LWB | `rmk_en: "Scheduled Bus"` / `rmk_tc: "原定班次"` | Bus has not reported by GPS yet; time comes from the timetable |
| GMB | `remarks_en: "Scheduled"` / `remarks_tc: "未開出"` | Minibus has not departed the terminus |
| Citybus | `rmk_*` containing "scheduled" | Same |

Implementation: such rows carry `ArrivalState = "scheduled"` and are **hidden by
default** (opt-in via the filter bar). When shown they are labelled `原定` and are
**never** given a live countdown — a timetable time must not look like a prediction.

Status-only rows (`no-signal`, `suspended`) are *not* filtered: they carry no time at
all, so hiding them would just lose the "no data" information.

## General rules confirmed on every feed

- All timestamps are ISO-8601 with **`+08:00`**; there is no UTC anywhere. Compute countdowns locally from the absolute time.
- Every payload carries `generated_timestamp` — use it for "data is X min old" banners.
- **No feed provides vehicle GPS positions.** Any map with moving buses is either a different dataset or invented.
- Data refreshes roughly **once per minute**. Polling faster than ~30 s is waste (and impolite to a free public API).
- Keyless: no API keys, no auth, no rate-limit headers observed. Still throttle and cache.
