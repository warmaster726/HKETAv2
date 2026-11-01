# Data source strategy — is there an integrated ETA feed?

**Question:** can we consume one aggregated source for ETA instead of writing per-operator
adapters and fighting CORS?

**Short answer: no — there is no integrated real-time feed for Hong Kong.** But there
*is* an excellent integrated **static** dataset, and adopting it would delete the most
fragile part of our pipeline. Everything below was probed live on 2026-11-01.

---

## 1. What we verified (and what does not exist)

| Candidate | Verdict | Evidence |
|---|---|---|
| **TD GTFS-Realtime** (trip updates / vehicle positions for HK buses) | ❌ **Does not exist** | No HK GTFS-RT endpoint found in any published feed listing. TD exports GTFS *static* only. |
| **TD GTFS static** (`static.data.gov.hk/td/pt-headway-en/gtfs.zip`) | ⚠️ Exists, heavy | 13.7 MB zip → **112 MB uncompressed** (`stop_times.txt` 50 MB, `fare_attributes.txt` 27 MB, `frequencies.txt` 3.1 MB). Build-time only. |
| **A unified ETA endpoint on data.gov.hk** | ❌ Does not exist | ETA remains per-operator: `data.etabus.gov.hk` (KMB/LWB), `rt.data.gov.hk/v2/transport/citybus` (CTB), `data.etagmb.gov.hk` (GMB), `rt.data.gov.hk/v2/transport/nlb` (NLB). |
| **hkbus.app — hosted ETA API** | ❌ Does not exist | `data.hkbus.app/eta`, `/eta.json`, `hkbus.app/api/eta` all **404**. They publish *static data* only; their app calls the official ETA APIs directly (a native app has no CORS problem). |
| **`hkbus/hk-bus-eta` npm library** | ⚠️ Works, but doesn't solve our problem | It normalises the same official APIs **client-side** — so Citybus would still be CORS-blocked in a browser. Also **GPL-3.0**, which would constrain any bundling of our Worker/app. |
| **MTR Next Train API** | ✅ Directly callable | `rt.data.gov.hk/v1/transport/mtr/getSchedule.php` returns `access-control-allow-origin: *` — unlike the v2 Citybus paths. Rail can be added **without** the relay. |
| **Commercial aggregators** (Citymapper, Moovit, Google, Apify) | ❌ Not suitable | Partner-only or paid, ToS-restricted, and add a vendor between you and free public data. |

**Conclusion:** the integration layer has to be ours. That is exactly what the
Cloudflare Worker is — one `/api/nearby` that fans out, normalises, and edge-caches.
There is no shortcut around building it; there is only a shortcut around *maintaining
the stop directory*.

---

## 2. The thing worth adopting: `data.hkbus.app/routeFareList.min.json`

The hkbus.app community project publishes a **daily-built merged database**. Measured:

| Property | Value |
|---|---|
| Size | 8.3 MB raw, **1.68 MB gzipped** (our current index: 0.65 MB gzipped) |
| CORS | `access-control-allow-origin: *` ✅ |
| Routes | 3,782 (with fares, operator lists, destinations) |
| Stops | 15,347 — **keyed by operator-native stop IDs** |
| Cross-operator stop groups | 11,954, of which **8,116 span more than one operator** |
| Extras | 51 HK public holidays, 511 service-day definitions, **per-route frequency tables** |

Stop-id compatibility — the decisive detail, because it means no translation layer:

| Operator | hkbus.app `stopList` | Our index | Compatible? |
|---|---|---|---|
| KMB/LWB (16-hex) | 6,774 | 6,774 | identical |
| Citybus (6-digit) | **2,611** | 2,148 | superset — **we are missing 463 stops** |
| GMB (8-digit) | 4,772 | 4,779 | equivalent |

And this, which we currently fake with a 30 m proximity heuristic:

```json
"stopMap": {
  "00040ED8B61CA94B": [["ctb","001566"], ["kmb","CBF110E4B3E23071"]]
}
```

That is the **exact** mapping of which CTB stop and which KMB stop are the same physical
kerb — 8,116 such groups. It is the data behind the bug class I flagged in Step 0 (two
sides of Castle Peak Road, same sign, different operator ids).

### What adoption would buy

1. **Delete the crawl.** No 410-route enumeration, no 2,594 `stop` requests, no
   CloudFront ban. `scripts/build-stop-index.mjs` becomes a *converter* of one file.
2. **+463 Citybus stops** we could not resolve (our 446 unresolvable ids).
3. **Exact kerb grouping** instead of a distance guess — better dedupe in the UI.
4. **Frequency tables + holidays**, which fixes an honesty gap: the ETA APIs publish no
   timetable, so we cannot currently distinguish "no more buses today" from
   "no signal". With `freq` we can say "last bus 00:40".

### What it costs

- **1.68 MB gzip vs 0.65 MB** — 1 MB more on first load (then IndexedDB-cached).
- **Third-party dependency.** It is a daily GitHub Actions build by volunteers; if it
  stops updating, the directory goes stale. Mitigation: keep our converter + a
  committed fallback snapshot, and treat their file as *input*, not as an API we depend
  on at runtime.
- **Licensing.** Their crawler is GPL-2.0 and the payload is derived from DATA.GOV.HK
  (whose terms permit derived works and commercial use, with attribution). Consuming
  the JSON artifact for a personal app is fine; if we ever redistribute the compiled
  DB inside a shipped app, attribute DATA.GOV.HK + hkbus.app and re-check the terms.

---

## 3. Recommendation

**Keep realtime ours; take the directory from the community build.**

```
                 build time (once a day, or on demand)
  data.hkbus.app/routeFareList.min.json ──▶ convert ──▶ data/stops.index.json (v3)
                                   (keep ours committed as offline fallback)

                 runtime
  browser / widget ──▶ Worker /api/nearby?lat&lng ──▶ fan-out to KMB + CTB + GMB (+MTR)
                        (edge cache ~20s, allowlist, one normalised response)
```

| Layer | Decision |
|---|---|
| Realtime ETA | **Official APIs, via our Worker.** No integrated feed exists. Keep our tested adapters; do **not** adopt the GPL-3.0 npm lib (and it wouldn't fix CORS). |
| Stop/route directory | **Adopt hkbus.app's merged DB** as build input; convert to our compact format; keep a committed snapshot so runtime never depends on them. |
| Cross-operator stops | Use their `stopMap` instead of 30 m proximity. |
| Timetable / last bus | Their `freq` + `holidays` — closes the "no signal vs no more buses" gap. |
| Rail (optional) | MTR Next Train is CORS-enabled: add it without the relay, and the board finally mixes bus + MTR. |
| TD GTFS | Keep as a fallback source for timetables; 112 MB makes it a poor default. |

**Net effect:** the fragile, block-prone crawl disappears (−3,400 requests, −1 IP ban),
Citybus coverage goes up, kerb grouping becomes exact, and the Worker remains the single
integration point — which it had to be anyway.

---

## 4. If you'd rather not depend on a volunteer build

Alternative that keeps everything first-party: keep our own enumeration but run it
**rarely** (monthly), paced at concurrency 3 with the disk cache, and accept the 446
missing Citybus stops. That is the current state — correct, just slower to refresh and
slightly less complete. Both are defensible; the community DB is simply better data for
the same job.
