# GTFS schedule coverage — audit snapshot

> **Type: source-revision coverage report.** All profile totals, raw-row counts, and operator
> feasibility statements below describe the cited feed and catalogue snapshots, not live service
> activity or automatically updated coverage. Check the committed artifacts under `data/` and
> their revision metadata for the current build. The methodology remains useful; re-run the named
> builders/audits before making a new coverage claim. See [data-sources.md](data-sources.md) and
> [gtfs-pattern-evidence.md](gtfs-pattern-evidence.md).

## Scope and crosswalk rule

The application stores KMB/LWB native catalogue entries under the KMB API identity (`KMB:{route}:{bound}:{service_type}`); rider-facing LWB ownership is derived separately. The TD English GTFS feed uses its own `route_id` and trip identifiers, so a route-name match is only a candidate search, never a crosswalk.

The KMB/LWB builder requires every KMB route-stop call to align in order within 220 m per call and 80 m mean distance. It may skip only a GTFS-only call explicitly marked `pickup_type=1`; it cannot skip a boarding call or a KMB call. A profile attaches for one unique alignment, or when one unambiguous GTFS candidate Pareto-dominates all alternatives on optional-call skips, stop-name matches, maximum distance, and mean distance. Ties, trade-offs, and multiple valid alignments remain unmapped. This conservatively resolves a few overlapping candidates without assuming a global one-to-one mapping: distinct KMB service types can legitimately share a GTFS route/direction. The profile records stop counts, resolution basis, skipped calls, name-match count, and mean/maximum distance as crosswalk evidence.

`trips.txt` in this feed has no `direction_id` column. The builder reads the route and service IDs from their official columns and uses the direction token in `trip_id` only after validating that the route/service tokens agree; the call-sequence crosswalk then validates that direction against the native KMB bound. Frequency-based trips remain headway windows. Trips without a `frequencies.txt` row retain their exact origin-departure and terminal-arrival times. For a reviewed intermediate call, the builder now uses nonblank `stop_times` only when `timepoint` is exact (`1` or the GTFS default) and **every selected trip in that service** has a usable time there. Frequency-template call windows are shifted by the exact call offset; fixed trips retain the call's arrival/departure range. Approximate `timepoint=0` values or incomplete service/call coverage keep the conservative whole-trip envelope instead.

## KMB/LWB result

At TD revision `2026-11-18`, the builder checked **1,604 KMB-family catalogue patterns across 797 route codes**:

| Outcome | Patterns | Notes |
|---|---:|---|
| Unique sequence crosswalk with usable schedule | **1,440** | Attached to the route catalogue |
| Contextually resolved by a dominant ordered-call match | **5** | Attached with `resolutionBasis: dominant-candidate`; see keys below |
| Ambiguous after conservative comparison | **0** | Ties and trade-offs remain unmapped |
| Exact route code, but no acceptable sequence match | 58 | No schedule profile attached |
| Exact route code, but no native route-stop list | 1 | `KMB:91R:O:1`; no schedule profile attached |
| No exact KMB-family GTFS route short name | 100 | No schedule profile attached |

That is **1,445/1,604 (90.1%)** of all catalogue patterns, or **96.1%** of the 1,504 patterns whose route short name appears in the KMB/LWB/shared KMB-family GTFS records. At least one profile is present for 707 of the 797 route codes.

LWB-owned route codes were checked using the project's published LWB ownership list: all **57/57 codes** have at least one mapped profile, covering **150/152 patterns**. The two unmapped variants are `KMB:A41:O:3` and `KMB:R8:O:3`; their codes exist in GTFS, but their specific route-stop sequences did not pass the sequence-match test. KMB patterns outside LWB ownership have **1,295/1,452** profiles mapped.

The five patterns newly resolved using multiple candidate alignments are:

- `KMB:5C:I:2`
- `KMB:11:I:2`
- `KMB:272A:O:1`
- `KMB:272A:O:4`
- `KMB:285A:I:2`

All five now have attached GTFS schedule profiles; `data/kmb-gtfs-schedules.json` records the selected route/direction and the competing candidates' stop-match metrics in `verifiedMappings`. The 58 sequence failures, one missing native route-stop list, and 100 absent route names remain without schedule evidence; examples are retained in `coverage.examples`. The generated file has 19,624 frequency windows and 1,811 fixed-time trip entries across 1,445 profiles. No KMB/LWB profile has a complete timed intermediate call in this feed snapshot.

### Pattern-level activity and residual ambiguity

For this disambiguation audit, I apply the rule that a KMB catalogue pattern with no exact GTFS stop-pattern match is **inactive**, even if another GTFS pattern has the same short route name or similar endpoints. A route-name or endpoint match alone is not an active-pattern crosswalk.

The full **1,604-pattern** catalogue now divides into:

| Status | Patterns | Interpretation |
|---|---:|---|
| Unique sequence crosswalk | **1,440** | Exact unique ordered-stop match |
| Contextually disambiguated crosswalk | **5** | One ordered-call candidate strictly dominates the alternatives on the recorded alignment evidence |
| No GTFS route, no native route-stop list, or no acceptable sequence match | **159** | 100 lack a KMB-family route name, 1 has no native stop list, and 58 have no acceptable full-sequence match |
| Unresolved GTFS ambiguity | **0** | No remaining candidate ties or trade-offs in this feed snapshot |

The 159 unmatched patterns remain in the KMB catalogue and raw coverage statistics; they have no verified schedule profile for this task. “Inactive” here means excluded from the active GTFS-backed pattern-disambiguation set under this exact-crosswalk rule, not a claim that the operator has suspended service.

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

The three mapped siblings anchor the `5C`, `11`, and `285A` choices; distinct O1/O4 calls distinguish the `272A` pair. All five now have attached schedule profiles with `resolutionBasis: dominant-candidate`, so GTFS evaluation can report fit evidence for copied predictions. For KMB, schedule-based selection is restricted to an exact same-event ETA copy across at least two distinct `service_type`s, and only a complete unique fit can select among candidates. A KMB ETA advertised under one `service_type` retains its native pattern. In all cases, this remains schedule evidence—not proof of which bus is actually operating.

The resolver deliberately does not assume a GTFS route/direction can be used by only one native `service_type`. The current catalogue already has `KMB:37:O:1` and `KMB:37:O:2` with identical 24-stop sequences both mapped to `1193/1`, and `KMB:B9:I:1` / `KMB:B9:I:2` both mapped to `1000341/2` (four versus three calls). Ties and trade-offs remain unresolved; only a uniquely dominant alignment receives a contextual profile.

GTFS time can distinguish candidates at the origin or terminal, and the evaluator can also use a complete per-stop window if raw `stop_times` supplies exact, crosswalked intermediate times for every trip in a service. In the `2026-11-18` feed snapshot, the KMB/LWB profiles have **zero** such intermediate windows, so their intermediate observations still use conservative whole-trip envelopes that can overlap. None of these schedule fits establishes a permanent mapping or proves live operation.

KMB ETA rows carry the native `service_type`, and KMB publishes a route-stop sequence for each type. A single, non-copied ETA with a valid type can be labelled natively. For copied ETAs, the native type plus a validated family-level GTFS crosswalk can improve schedule disambiguation, but neither a candidate fit nor GTFS schedule evidence proves a particular live vehicle or trip.

### A31 check

The generated catalogue now crosswalks both A31 outbound variants: `KMB:A31:O:1` to GTFS route `1473` (frequency-based) and `KMB:A31:O:3` to `1000088` (five fixed departures per service day). At a shared intermediate stop, both patterns fit the conservative whole-trip envelope at 06:50 on a weekday, so an exact copied ETA remains ambiguous there. The fixed-time trip is a unique schedule fit at the A31 origin; that fit can resolve an ETA only when it is the exact same event advertised under both KMB service types and all compared candidates are evaluable. A single-type A31 ETA remains native-first. The schedule evidence does not identify a live vehicle.

## Citybus result

The Citybus catalogue key is `CTB:{route}:{bound}:{variant}`; the ordinary pattern uses `variant 0`, and numbered variants retain their own ordered `stops` list. A matching `route_short_name` only starts candidate discovery. Each candidate must align the Citybus catalogue calls against ordered GTFS `stop_times` using CTB stop coordinates and names; a KMB-side mapping is never inherited just because the GTFS agency or route number is shared. Candidate route records may have agency `CTB`, `KMB+CTB`, or `LWB+CTB`, but every accepted profile passes the same Citybus-side sequence test.

Each native call must match in order within 220 m per call and 80 m mean. Only GTFS-only calls explicitly marked `pickup_type=1` may be skipped. A mapping is accepted for one unique alignment, or when one non-ambiguous candidate strictly Pareto-dominates all alternatives on skipped calls, name matches, maximum distance and mean distance. Ties, trade-offs and multiple valid alignments remain unmapped. The trip's `direction` token is read from `trip_id` only after its route and service tokens agree with the official columns.

At GTFS revision `2026-11-18`, the builder checked all **925 Citybus catalogue patterns across 401 route codes**. The 604 exact-short-name candidate route records comprise 475 `CTB`, 126 `KMB+CTB` and 3 `LWB+CTB` records; their selected table slice contained 11,360 trips and 294,291 `stop_times` rows.

| Outcome | Patterns | Notes |
|---|---:|---|
| Unique ordered-stop crosswalk with usable schedule | **720** | Attached to the exact Citybus code/direction/variant row |
| Strictly dominant ordered-stop candidate | **22** | Attached with all competing candidates' alignment metrics retained |
| Ambiguous after stop comparison | **1** | `CTB:11:O:1`; no schedule profile attached |
| Exact route code exists, but no acceptable full-sequence match | 136 | No schedule evidence attached; this does not establish that a Citybus service is inactive |
| No exact CTB/shared-CTB GTFS route short name | 46 | No schedule evidence attached; this does not establish inactivity |
| Matched calls but no usable GTFS schedule times | 0 | Every accepted sequence match yielded a schedule profile |

In total, **742/925 patterns (80.2%)** receive schedules; this is 84.4% of the 879 catalogue rows whose route code appears in the candidate GTFS records. Of the 742 profiles, 564 use CTB-agency records, 176 use `KMB+CTB`, and 2 use `LWB+CTB`. Joint-agency records are included only after matching the CTB row's own ordered stop list. `data/ctb-gtfs-schedules.json` retains 9,147 frequency windows and 1,189 deduplicated fixed-time entries, plus service calendars, date exceptions, direction IDs, call evidence and competitor evidence; the same verified profiles are attached to `data/routes.index.json`. No Citybus profile has a complete timed intermediate call in this feed snapshot.

The 22 dominant-candidate cases remain auditable in `verifiedMappings`. For example, `CTB:10:O:0` selects GTFS `1000296/2` over `1000295/1`: all 36 Citybus stops and names match, with 14.1 m mean / 53.0 m maximum distance; the competitor matches 34 names at 22.4 m mean / 183.8 m maximum. This is a stop-sequence decision, not a route-name-only or schedule-time-only selection.

`CTB:11:O:1` is intentionally not mapped. Two GTFS route records (`8445/1` and `8446/1`) have the same ordered 18-stop sequence for the same route number; one is labelled a school-days additional departure. The sequence cannot decide which schedule belongs to the catalogue pattern, so the tie stays unresolved rather than assigning one by route long name or time. The generated artifact records both candidate IDs, names and stop-match metrics under `coverage.examples.ambiguousEvidence`. The other unmatched Citybus catalogue rows likewise remain in the catalogue without a GTFS schedule; no inactive-service inference is made from schedule coverage alone.

The 32 route codes with no exact candidate route short name remain `101R`, `102R`, `104R`, `118R`, `20R`, `22R`, `347`, `388`, `389`, `38S`, `50R`, `61R`, `629M`, `73S`, `796R`, `88R`, `971R`, `A25S`, `B13S`, `H20`, `NB3`, `R11`, `R22`, `SP10`, `SP11`, `SP12`, `SP2`, `SP2A`, `SP5B`, `SP9`, `X1`, and `X797`.

## Raw intermediate-time audit

The current raw TD `stop_times.txt` was audited directly, rather than inferring coverage from the older derived profiles. `DATA_LAST_UPDATED_DATE.csv` reports revision **2026-11-18**; the downloaded `stop_times.txt` is 50,943,457 bytes and contains 1,379,794 data rows across 82,288 trips. Only **two trips** have nonblank times at any call strictly between the first and last stop: `5001-1-511-0730` and `5001-2-511-0730`, route `5001` (`CENTRAL (GARDEN ROAD) - THE PEAK`, agency `PTRAM`). Their eight intermediate rows are all `timepoint=0`, which GTFS marks approximate/interpolated; they are not KMB/LWB or Citybus trips and are not used as precise per-stop evidence.

The generated builders therefore report **0/1,445** KMB/LWB and **0/742** Citybus profiles with complete timed intermediate calls, and **0** service/call windows for either operator in this revision. The builders still scan each mapped raw trip at refresh: if a future feed supplies exact, complete intermediate `stop_times` for a verified crosswalk, it will emit per-stop windows automatically. A service/call with missing or approximate times remains on the whole-trip envelope. This coverage result does not imply any route is inactive.

## NLB and GMB feasibility

For NLB and GMB, route-name figures below remain candidate coverage only. Route direction, the operator's stop sequence, variants, service calendar, and schedule still require a validated crosswalk.

| Operator | Catalogue route codes | Matching GTFS route names | GTFS schedule shape | Main crosswalk constraint / feasibility |
|---|---:|---:|---|---|
| **NLB** | 39 | 36 (92.3%); `34S`, `7S`, `NB2` absent | 94 route-direction groups; 1,212 trips (154 frequency, 1,058 fixed). 25 groups have frequency trips and 69 have fixed trips; groups can overlap. | Feasible, but the schedule is predominantly fixed-time. The 66 catalogue `rid` values did not directly match GTFS `route_id`; crosswalk via NLB's journey/route ID, direction and ordered stop list. Fixed-time generation is required before NLB can consume the existing generic evaluator support. |
| **GMB** | 476 | 475 (99.8%); `301M` absent | 1,164 route-direction groups; 38,322 trips (38,191 frequency, 131 fixed). 1,122 groups have frequency trips and 58 have fixed trips; groups can overlap. | Very feasible by coverage and schedule format. The audit found direct route-ID matches for all 475 name-matched codes; still validate `routeSeq`/direction and the ordered GMB route-stop list, since a matching route code or numeric ID alone does not prove the specific journey. GMB has the largest trip volume, so process selected trip patterns rather than materializing the full stop-times table. |

### Remaining operator work

- **NLB:** add fixed-time profile generation, then crosswalk through NLB's journey/route IDs, direction and ordered stop lists rather than opaque GTFS IDs or route numbers.
- **GMB:** preserve `routeSeq`/direction and the ordered GMB route-stop list even though route-ID coverage is strong; process selected trip patterns rather than materializing the full stop-times table.

NLB and GMB have the required official GTFS tables, but their operator-specific crosswalks have not been built here. Citybus now has a separate verified schedule artefact; rows without a profile remain unresolved rather than being treated as inactive.

## Source-date caveat

Both generated schedule artifacts retain the raw feed revision `2026-11-18`. The KMB/LWB crosswalk was revalidated against current KMB route-stop responses; one valid empty response (`KMB:91R:O:1`) is recorded as having no native stop list and receives no schedule profile. A nonempty HTTP/API failure still aborts the KMB build rather than publishing a partial refresh. Coverage statements above describe this specific source revision; builders re-evaluate them on the next refresh.

Sources: TD English Headway GTFS (`routes.txt`, `trips.txt`, `frequencies.txt`, `calendar.txt`, `calendar_dates.txt`, `stop_times.txt`, `stops.txt`, and `DATA_LAST_UPDATED_DATE.csv`); KMB route-stop API; Citybus route and mobile variant data; the application route and stop catalogues.
