# GTFS schedule coverage and operator feasibility

## Scope and crosswalk rule

The application stores KMB/LWB native catalogue entries under the KMB API identity (`KMB:{route}:{bound}:{service_type}`); rider-facing LWB ownership is derived separately. The TD English GTFS feed uses its own `route_id` and trip identifiers, so a route-name match is only a candidate search, never a crosswalk.

The generated KMB/LWB profiles attach only when the complete KMB route-stop call sequence has one unique ordered match to a GTFS trip pattern. The current builder requires each matched stop to be within 220 m and the mean matched-stop distance to be at most 80 m. It may skip only a GTFS-only call explicitly marked `pickup_type=1`; it cannot skip a boarding call or a KMB call. Multiple valid alignments, multiple GTFS patterns, or no match remain unmapped. The profile records stop counts, skipped calls, name-match count, and mean/maximum distance as crosswalk evidence.

`trips.txt` in this feed has no `direction_id` column. The builder reads the route and service IDs from their official columns and uses the direction token in `trip_id` only after validating that the route/service tokens agree; the call-sequence crosswalk then validates that direction against the native KMB bound. Frequency-based trips remain headway windows. Trips without a `frequencies.txt` row retain their exact origin-departure and terminal-arrival times. Where intermediate `stop_times` are untimed, the evaluator uses a conservative whole-trip envelope, not invented per-stop times.

## KMB/LWB result

The build covers **1,604 KMB-family catalogue patterns across 797 route codes**:

| Outcome | Patterns | Notes |
|---|---:|---|
| Unique sequence crosswalk with usable schedule | **1,458** | Attached to the route catalogue |
| Ambiguous | 5 | Left unmapped; see keys below |
| GTFS route code exists, but no acceptable full sequence match | 41 | No schedule evidence attached |
| No exact KMB-family GTFS route short name | 100 | No schedule evidence attached |

That is 90.9% of all catalogue patterns, or 96.9% of the 1,504 patterns whose route short name appears in the KMB/LWB/shared KMB-family GTFS records. At least one schedule profile is present for 716 of the 797 KMB-family route codes.

LWB-owned route codes were checked using the project's published LWB ownership list: all **57/57 codes** have at least one mapped profile, covering **150/152 patterns**. The two unmapped variants are `KMB:A41:O:3` and `KMB:R8:O:3`; their codes exist in GTFS, but their specific route-stop sequences did not pass the unique-match test. KMB patterns outside LWB ownership have 1,308/1,452 profiles mapped.

The five ambiguous native keys are:

- `KMB:5C:I:2`
- `KMB:11:I:2`
- `KMB:272A:O:1`
- `KMB:272A:O:4`
- `KMB:285A:I:2`

They deliberately remain without GTFS schedule evidence. The 41 sequence failures and 100 absent route names are counted in `data/kmb-gtfs-schedules.json`; example keys are retained in its `coverage.examples` object. The generated file currently has 19,803 frequency windows and fixed-time entries across 358 profiles (1,874 distinct origin/terminal trip pairs after deduplication).

### A31 check

The generated catalogue now crosswalks both A31 outbound variants: `KMB:A31:O:1` to GTFS route `1473` (frequency-based) and `KMB:A31:O:3` to `1000088` (five fixed departures per service day). The shared-stop intermediate-time test shows why schedule evidence must not always decide: at 06:50 on a weekday both patterns fit the conservative whole-trip envelope, so `resolveDeparture` remains **ambiguous**. At the A31 origin at that time, the fixed-time trip is a unique fit and may distinguish the variant. The schedule evidence does not identify a live vehicle.

## CTB, NLB, and GMB feasibility

Route-name figures below are candidate coverage only. Route direction, the operator's stop sequence, variants, service calendar, and schedule still require a validated crosswalk.

| Operator | Catalogue route codes | Matching GTFS route names | GTFS schedule shape | Main crosswalk constraint / feasibility |
|---|---:|---:|---|---|
| **CTB** | 401 | 369 (92.0%); 32 catalogue codes absent | 666 route-direction groups; 7,374 trips (6,414 frequency, 960 fixed). 415 groups have frequency trips and 288 have fixed trips; groups can overlap. | Feasible, but the 608 GTFS route records include `KMB+CTB` and `LWB+CTB` shared-agency records. Match Citybus route-stop calls and bound to the right GTFS pattern; do not reuse the KMB-side pattern just because a joint route number matches. The missing CTB-only code list is in the prior audit notes; route-name presence alone is not evidence. |
| **NLB** | 39 | 36 (92.3%); `34S`, `7S`, `NB2` absent | 94 route-direction groups; 1,212 trips (154 frequency, 1,058 fixed). 25 groups have frequency trips and 69 have fixed trips; groups can overlap. | Feasible, but the schedule is predominantly fixed-time. The 66 catalogue `rid` values did not directly match GTFS `route_id`; crosswalk via NLB's journey/route ID, direction and ordered stop list. Fixed-time generation is required before NLB can consume the existing generic evaluator support. |
| **GMB** | 476 | 475 (99.8%); `301M` absent | 1,164 route-direction groups; 38,322 trips (38,191 frequency, 131 fixed). 1,122 groups have frequency trips and 58 have fixed trips; groups can overlap. | Very feasible by coverage and schedule format. The audit found direct route-ID matches for all 475 name-matched codes; still validate `routeSeq`/direction and the ordered GMB route-stop list, since a matching route code or numeric ID alone does not prove the specific journey. GMB has the largest trip volume, so process selected trip patterns rather than materializing the full stop-times table. |

### Recommendation

- **CTB:** proceed with a separate crosswalk builder using CTB route-stop lists and GTFS stop coordinates/names, including explicit handling of shared KMB/CTB agency records.
- **NLB:** proceed after fixed-time profile generation is added; use NLB journey IDs and stop sequences rather than opaque GTFS IDs or route numbers.
- **GMB:** proceed first or in parallel with CTB. Its route-name/ID coverage is strongest and its schedules are mostly frequency-based, but preserve route sequence distinctions and scale the stop-times extraction.

CTB's 32 route codes absent from the CTB/shared-CTB GTFS short-name set are `101R`, `102R`, `104R`, `118R`, `20R`, `22R`, `347`, `388`, `389`, `38S`, `50R`, `61R`, `629M`, `73S`, `796R`, `88R`, `971R`, `A25S`, `B13S`, `H20`, `NB3`, `R11`, `R22`, `SP10`, `SP11`, `SP12`, `SP2`, `SP2A`, `SP5B`, `SP9`, `X1`, and `X797`.

All three have the required official GTFS tables. The main remaining work is operator-specific crosswalk validation, not feed availability. None of these feasibility figures means a mapping has already been validated or attached for CTB, NLB, or GMB.

## Source-date caveat

The downloaded TD `DATA_LAST_UPDATED_DATE.csv` reported **2026-11-10**, and the sandbox clock stamped the build **2026-11-12**. Both are later than Arena's local date for this work, **2026-11-01**. The generated profiles retain the feed's revision value; verify the source snapshot and build timestamps before treating this as a valid current release. The coverage counts describe the files returned by the source and do not assert that a future-dated revision is already in effect.

Sources: TD English Headway GTFS (`routes.txt`, `trips.txt`, `frequencies.txt`, `calendar.txt`, `calendar_dates.txt`, `stop_times.txt`, `stops.txt`, and `DATA_LAST_UPDATED_DATE.csv`); KMB route-stop API; the application route and stop catalogues.
