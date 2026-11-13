# GTFS schedule coverage and operator feasibility

## Scope and crosswalk rule

The application stores KMB/LWB native catalogue entries under the KMB API identity (`KMB:{route}:{bound}:{service_type}`); rider-facing LWB ownership is derived separately. The TD English GTFS feed uses its own `route_id` and trip identifiers, so a route-name match is only a candidate search, never a crosswalk.

The KMB/LWB builder requires every KMB route-stop call to align in order within 220 m per call and 80 m mean distance. It may skip only a GTFS-only call explicitly marked `pickup_type=1`; it cannot skip a boarding call or a KMB call. A profile attaches for one unique alignment, or when one unambiguous GTFS candidate Pareto-dominates all alternatives on optional-call skips, stop-name matches, maximum distance, and mean distance. Ties, trade-offs, and multiple valid alignments remain unmapped. This conservatively resolves a few overlapping candidates without assuming a global one-to-one mapping: distinct KMB service types can legitimately share a GTFS route/direction. The profile records stop counts, resolution basis, skipped calls, name-match count, and mean/maximum distance as crosswalk evidence.

`trips.txt` in this feed has no `direction_id` column. The builder reads the route and service IDs from their official columns and uses the direction token in `trip_id` only after validating that the route/service tokens agree; the call-sequence crosswalk then validates that direction against the native KMB bound. Frequency-based trips remain headway windows. Trips without a `frequencies.txt` row retain their exact origin-departure and terminal-arrival times. Where intermediate `stop_times` are untimed, the evaluator uses a conservative whole-trip envelope, not invented per-stop times.

## KMB/LWB result

The build covers **1,604 KMB-family catalogue patterns across 797 route codes**:

| Outcome | Patterns | Notes |
|---|---:|---|
| Unique sequence crosswalk with usable schedule | **1,458** | Attached to the route catalogue |
| Contextually resolved by a dominant ordered-call match | **5** | Attached with `resolutionBasis: dominant-candidate`; see keys below |
| Ambiguous after conservative comparison | **0** | Ties and trade-offs remain unmapped |
| GTFS route code exists, but no acceptable full sequence match | 41 | No schedule evidence attached; inactive under this audit rule |
| No exact KMB-family GTFS route short name | 100 | No schedule evidence attached; inactive under this audit rule |

That is 91.2% of all catalogue patterns, or 97.3% of the 1,504 patterns whose route short name appears in the KMB/LWB/shared KMB-family GTFS records. At least one schedule profile is present for 716 of the 797 KMB-family route codes.

LWB-owned route codes were checked using the project's published LWB ownership list: all **57/57 codes** have at least one mapped profile, covering **150/152 patterns**. The two unmapped variants are `KMB:A41:O:3` and `KMB:R8:O:3`; their codes exist in GTFS, but their specific route-stop sequences did not pass the sequence-match test. KMB patterns outside LWB ownership have 1,313/1,452 profiles mapped.

The five patterns newly resolved using multiple candidate alignments are:

- `KMB:5C:I:2`
- `KMB:11:I:2`
- `KMB:272A:O:1`
- `KMB:272A:O:4`
- `KMB:285A:I:2`

All five now have attached GTFS schedule profiles; `data/kmb-gtfs-schedules.json` records the selected route/direction and the competing candidates' stop-match metrics in `verifiedMappings`. The 41 sequence failures and 100 absent route names remain without schedule evidence and are inactive under the user's exact-match rule; examples are retained in `coverage.examples`. The generated file has 19,826 frequency windows and 1,876 fixed-time trip entries across 1,463 profiles.

### Pattern-level activity and residual ambiguity

For this disambiguation audit, I apply the rule that a KMB catalogue pattern with no exact GTFS stop-pattern match is **inactive**, even if another GTFS pattern has the same short route name or similar endpoints. A route-name or endpoint match alone is not an active-pattern crosswalk.

The full **1,604-pattern** catalogue now divides into:

| Status | Patterns | Interpretation |
|---|---:|---|
| Unique sequence crosswalk | **1,458** | Exact unique ordered-stop match |
| Contextually disambiguated crosswalk | **5** | One ordered-call candidate strictly dominates the alternatives on the recorded alignment evidence |
| No GTFS route or no acceptable sequence match | **141** | Inactive for this task: 100 lack a KMB-family route name and 41 have no acceptable full-sequence match |
| Unresolved GTFS ambiguity | **0** | No remaining candidate ties or trade-offs in this feed snapshot |

This accounts for the previously filtered cases too: the 122 single-pattern-per-bound entries, both `73S` entries, the six endpoint-mismatch cases, and the other sequence-mismatch cases are all included in the **141 inactive** count. They remain in the KMB catalogue and raw coverage statistics; “inactive” here means excluded from the active GTFS-backed pattern-disambiguation set under this rule.

The **five locally ambiguous patterns** and their contextually selected GTFS route/directions are:

- `KMB:5C:I:2` — candidates `1251/2` and `8551/1`; selected `8551/1`.
- `KMB:11:I:2` — candidates `1000706/2` and `1000707/1`; selected `1000707/1`.
- `KMB:272A:O:1` — candidates `8134/1` and `1000575/1`; selected `8134/1`.
- `KMB:272A:O:4` — candidates `8134/1` and `1000575/1`; selected `1000575/1`.
- `KMB:285A:I:2` — candidates `1000420/1` and `1000421/1`; selected `1000421/1`.

The native KMB stop lists provide additional evidence, but only at some calls: `5C:I:2` has 28 calls, all in `5C:I:1` in order (type 1 has one extra call); `11:I:2` has 27 calls, all in `11:I:1` in order (type 1 has one extra); `285A:I:2` has 4 calls, all in `285A:I:1` in order (type 1 has one extra). Thus the shorter variant in each pair has no stop unique to itself, although encountering the extra type-1 stop identifies type 1. `272A:O:1` and `O:4` each have 18 calls, share 16, and each has two calls unique to it; their call order also differs.

#### Family-level evidence for the five candidates

The prior per-pattern rule left these keys ambiguous whenever multiple candidates passed the distance threshold. The updated builder accepts a contextual selection only when one non-ambiguous alignment strictly dominates all alternatives on call skips, stop-name matches, maximum distance, and mean distance. The sibling mappings, endpoint names, and schedules corroborate the selections:

| KMB pattern | Sibling / route-stop evidence | Favoured GTFS pattern | Schedule corroboration |
|---|---|---|---|
| `5C:I:2` | `5C:I:1` already maps exactly to `1251/2` (29/29 calls). Type 2 omits Ching Fai House. `8551/1` matches all 28 type-2 calls, all names, with 18.1 m mean / 54.0 m max distance; its route name explicitly says “omit Ching Fai House.” Reusing `1251/2` needs a weak alignment (one optional-call skip, 215.9 m max), which shifts the terminal toward Ching Fai House. | `8551/1` | Weekday 06:20–09:00, versus `1251/2` from 09:15 on weekdays and the weekend service. |
| `11:I:2` | `11:I:1` already maps exactly to `1000706/2` (28/28). Type 2 also omits Ching Fai House. `1000707/1` matches all 27 calls, with 24.0 m mean / 56.9 m max; its route name says “special departure.” The competing `1000706/2` alignment has one optional-call skip and a 187.9 m maximum. | `1000707/1` | Weekday 06:10–08:55, versus `1000706/2` from 09:15 on weekdays and the weekend service. |
| `272A:O:1` | In the O1/O4 sibling pair, O1’s distinguishing calls are Science Park (Phase 1) and Fo Yin Road. It matches `8134/1` with all 18 names (16.6 m mean / 54.5 m max); the cross-match to `1000575/1` is weaker (28.4 m mean / 142.7 m max, 16/18 names). | `8134/1` | Morning and early-evening service. |
| `272A:O:4` | O4’s distinguishing calls are Hong Kong Science Park and Science Park Phase 3. It matches `1000575/1` with all 18 names (19.2 m mean / 54.5 m max); the cross-match to `8134/1` is weaker (29.0 m mean / 128.3 m max, 17/18 names). The O1/O4 pair therefore has a clear joint assignment, even though each pattern alone has two candidates. | `1000575/1` | Daytime and night service; it is also the Sunday candidate. |
| `285A:I:2` | `285A:I:1` maps exactly to the five-call circular `1000420/1`. Type 2 ends at Chun Yeung Estate after four calls and matches `1000421/1` exactly (8.3 m mean / 24.8 m max); that GTFS route name says it terminates there. `1000420/1` shares the first four calls but adds a fifth, drop-off-only return to Fo Tan Station, which is absent from KMB type 2. | `1000421/1` | Fixed departures at 15:25 and 19:45, versus `1000420/1`’s weekday 17:45–19:25 frequency window. |

The three mapped siblings anchor the `5C`, `11`, and `285A` choices; distinct O1/O4 calls distinguish the `272A` pair. All five now have attached schedule profiles with `resolutionBasis: dominant-candidate`, so GTFS evaluation can resolve a copied prediction when the applicable schedule evidence supports exactly one pattern. This remains a **scheduled crosswalk**, not proof of which bus is actually operating.

The resolver deliberately does not assume a GTFS route/direction can be used by only one native `service_type`. The current catalogue already has `KMB:37:O:1` and `KMB:37:O:2` with identical 24-stop sequences both mapped to `1193/1`, and `KMB:B9:I:1` / `KMB:B9:I:2` both mapped to `1000341/2` (four versus three calls). Ties and trade-offs remain unresolved; only a uniquely dominant alignment receives a contextual profile.

GTFS time can distinguish a candidate working for an observation **at the route origin** when it falls in an active slot. Those non-overlapping origin periods corroborate the family-level assignments above; they do not, by themselves, establish a permanent mapping or prove live operation. At intermediate calls, the evaluator uses conservative whole-trip envelopes that can overlap.

KMB ETA rows carry the native `service_type`, and KMB publishes a route-stop sequence for each type. A single, non-copied ETA with a valid type can be labelled natively. For copied ETAs, the native type plus a validated family-level GTFS crosswalk can improve schedule disambiguation, but neither a candidate fit nor GTFS schedule evidence proves a particular live vehicle or trip.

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

The downloaded TD `DATA_LAST_UPDATED_DATE.csv` reported **2026-11-10**, and the latest generated schedule build is stamped **2026-11-13T05:17:48Z**. Both are later than Arena's local date for this work, **2026-11-01**. The generated profiles retain the feed's revision value; verify the source snapshot and build timestamps before treating this as a valid current release. The coverage counts describe the files returned by the source and do not assert that a future-dated revision is already in effect.

Sources: TD English Headway GTFS (`routes.txt`, `trips.txt`, `frequencies.txt`, `calendar.txt`, `calendar_dates.txt`, `stop_times.txt`, `stops.txt`, and `DATA_LAST_UPDATED_DATE.csv`); KMB route-stop API; the application route and stop catalogues.
