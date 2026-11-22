# GTFS as supporting pattern evidence

**Role:** maintained explanation of pattern-resolution behavior and schedule evidence. The
resolver implementation and tests are authoritative; numeric profile counts, exact feed dates,
and worked coverage totals below are source-revision snapshots. See the
[documentation index](README.md), [logic specification](logic-spec.md), and
[data-sources guide](data-sources.md).

## Resolution order

The operator's own evidence is evaluated first. If route, direction, native pattern ID, stop,
sequence, and published destination data uniquely identify a matching pattern, use that result;
GTFS is not evaluated to veto or replace it. If native evidence leaves multiple candidates on the
same canonical line, GTFS schedule evidence may be used as fallback. This applies to a single ETA
observation too; duplicated ETA rows are not required. Known jointly operated bounds may share a
canonical line key, while unrelated lines must not be compared as pattern alternatives.

A precise origin/terminal window or a complete raw `stop_times` window at a reviewed intermediate
call is stronger evidence. When those exact intermediate times are unavailable, a unique broad
route-envelope fit can still select the best schedule-compatible pattern for line following. That
is a best-fit recommendation, **not proof of which vehicle generated an ETA**. Overlapping fits,
missing/incomplete candidate evidence, or a lone ETA outside a published window do not justify
selecting or discarding a pattern. The implementation lives in
`packages/core/src/departureResolution.ts` and `packages/core/src/gtfsSchedule.ts`; web-level
copy reconciliation lives in `apps/web/src/data/lines.ts`.

## KMB example: 84M

The following 84M rows are a worked crosswalk example. Verify the current profiles in
`data/kmb-gtfs-schedules.json`; the larger coverage totals farther down this page belong to a
particular feed revision.

| TD GTFS route / trip direction | KMB native pattern | Origin call |
|---|---|---|
| `1349` / `1` | 84M `service_type` 1, Chevalier Garden → Lok Fu | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1000634` / `1` | 84M `service_type` 2, circular route | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1349` / `2` | 84M `service_type` 3, Lok Fu → Chevalier Garden | KMB stop `8569ED53DDB3A570`, sequence 1 |

GTFS route IDs are **not** KMB ETA `service_type` numbers, and GTFS `stop_id`s are not KMB stop
IDs. This table is the original 84M worked example, not a full inventory. KMB/LWB and Citybus
have separate schedule artifacts and sequence crosswalks. Builders validate native call IDs
against GTFS `stop_times`; names and coordinates corroborate the mapping but remain
feed-specific:

| KMB `service_type` | KMB ordered calls | GTFS representative trip | GTFS calls | Crosswalk notes |
|---|---:|---|---:|---|
| 1 | 15 | `1349-1-287-0600` | 16 total; 15 matched | First 15 align in order. The extra final Lok Fu call is GTFS drop-off-only (`pickup_type=1`), not a KMB boarding call. |
| 2 | 42 | `1000634-1-287-1005` | 42 | The circular sequence and return to Chevalier Garden align. At call 16, both feeds name Wong Tai Sin BBI, though their supplied coordinates differ by about 117 m within the interchange. |
| 3 | 18 | `1349-2-287-0615` | 18 | The reverse sequence and Chevalier Garden endpoint align. At call 2, KMB says Wing Kwong College and GTFS says Lung Cheung Govt. Sec. School; their coordinates are about 7 m apart. |

The type-3 call-2 name discrepancy was investigated rather than assumed away: the feed-specific
names are co-located in the same position in the ordered route. Recheck the sequences after route
reorganisation before retaining or expanding the mapping.

## Citybus pattern crosswalk

The Citybus artifact, `data/ctb-gtfs-schedules.json`, attaches 742 schedule profiles to exact
`CTB:{route}:{bound}:{variant}` catalogue rows. It tests the Citybus row's own ordered stop list
against GTFS calls using Citybus stop geometry and names; it does not borrow a KMB match merely
because a GTFS record has agency `KMB+CTB` or `LWB+CTB`. Shared-agency records are eligible only
after that same Citybus-side stop test. Of the 925 catalogue patterns, 720 have unique sequence
matches and 22 have a strictly dominant candidate; one tie (`CTB:11:O:1`) is left unmapped. The
other no-route/no-sequence cases carry no schedule profile and are not classified as inactive.

Citybus profiles share the generic evaluator: frequency windows remain headway windows, trips
without `frequencies.txt` retain exact origin/terminal entries, and date exceptions are retained.
Complete exact intermediate `stop_times` can produce per-call windows; otherwise the call uses a
conservative whole-trip envelope. The `2026-11-18` feed revision referenced in this report yields
no complete Citybus intermediate windows. The evaluator requires the CTB stop namespace plus an exact reviewed stop ID
and sequence. This is pattern/schedule evidence, not a real-time vehicle identity claim. See
[the coverage report](gtfs-schedule-coverage.md) for the full matching method, counts, competing
candidate records and the feed-date caveat.

## What the GTFS actually times

For these headway trips, `frequencies.txt` describes origin departure windows. In 84M, the
intermediate `stop_times` are blank; the same is true of every KMB/LWB and Citybus pattern mapped
in the raw feed revision `2026-11-18` cited by this report. A direct audit of all 1,379,794 `stop_times.txt`
data rows found only eight timed calls strictly between a trip's first and last stop: two Peak Tram
trips (`route_id=5001`, agency `PTRAM`), all marked `timepoint=0` (approximate). None is a usable
bus intermediate call. The full audit and generated counts are in
[gtfs-schedule-coverage.md](gtfs-schedule-coverage.md).

The builder now derives intermediate windows only from raw, nonblank stop-time rows mapped through
the verified ordered-call crosswalk. It ignores approximate `timepoint=0` calls and emits a
service/call window only when every selected trip in that service has a usable exact time there.
For frequency templates, the window is translated by that trip's exact stop-time offset from the
origin departure; for fixed trips, the call's exact arrival/departure range is retained. In the
referenced snapshot, no KMB/LWB or Citybus service/call qualifies, so those profiles use the
conservative route envelope described below. A later refresh will discover and emit windows if the
raw feed's usable coverage changes.

- At a reviewed origin, the ETA is checked against each half-open frequency window `[start, end)`.
  The check is window membership, not alignment to an individual headway departure. A profile's
  180-second tolerance expands each edge: `start - 180s` is included and `end + 180s` is excluded.
- Where the KMB terminal call aligns with the GTFS final call (84M service types 2 and 3), each
  frequency window is shifted by the origin-to-terminal duration of that window's GTFS template
  trip. The builder keeps this duration per window; the service-wide maximum is only a fallback
  for older profiles and remains the intermediate-envelope bound. This is a schedule range, not a
  measured duration of the live bus.
- At a reviewed intermediate call with a complete exact stop-time window, the ETA is checked against
  that per-call interval and the evidence basis is `stop-window`. If exact per-stop coverage is
  missing or incomplete, the app uses a broad route-time envelope: from the origin-window start
  through the latest origin-window departure plus the longest origin-to-terminal duration. The
  envelope can reject times beyond the feasible route interval. If exactly one fully evaluated
  pattern remains within range, it becomes the best-fit route for following. Because the envelope
  does not time this particular call, this remains weaker than verified per-stop timing and does
  not prove the bus's actual pattern.
- If the ETA lacks a usable sequence, its stop ID is not in the reviewed KMB call list, or the
  profile lacks duration evidence, GTFS returns no evidence rather than guessing.

The matcher evaluates the timestamp in `etaIso`, converted to `Asia/Hong_Kong`; it does not compare
`Date.now()` directly with the timetable. For overnight terminal/intermediate ETAs, it checks the
preceding service date as well, so a Monday service can end after midnight on Tuesday. The origin
profile has no whole-route duration extension. Calendar start/end dates and `calendar_dates.txt`
additions/removals are applied to the service date. The evaluator checks every ETA state, including
live predictions and KMB's `Scheduled Bus` entries.

### 84M boundary examples from the cited profile snapshot

After merging adjacent frequency rows, the weekday origin windows have these effective ranges
with the three-minute tolerance:

| Pattern | Published origin period | Effective matching range |
|---|---:|---:|
| Type 1 morning | 06:00–09:35 | 05:57–09:38 (end excluded) |
| Type 1 evening | 16:00–18:30 | 15:57–18:33 (end excluded) |
| Type 2 midday | 10:05–15:35 | 10:02–15:38 (end excluded) |
| Type 2 evening | 19:00–23:50 | 18:57–23:53 (end excluded) |

For example, the Type 1 evening pattern no longer matches at 18:33, while Type 2 begins matching
at 18:57. From 18:33 up to (but not including) 18:57, both are outside their windows, so GTFS
cannot choose between duplicated observations. If both candidates are supported near a boundary,
that overlap also produces no unique recommendation. A unique fit is recorded only when all
candidates are evaluable and exactly one is supported; an out-of-window lone ETA is retained.

At a Type 2 weekday terminal, the final 19:00–23:50 origin window is shifted by its template
journey duration and can extend into the following civil day. At intermediate calls the whole-trip
envelope is wider and should be treated as weaker evidence, especially near its start/end edges.

The per-window terminal change matters when durations vary within a service. For example, if the
service-wide maximum is 40 minutes but a later window's template trip takes 30 minutes, an 08:00
origin window now accepts terminal ETAs from 08:27 (start + 30 minutes − tolerance). Applying the
service maximum to every window would incorrectly delay that lower boundary to 08:37. A regression
test covers this case. In the referenced 84M feed snapshot, all windows within each service have
the same duration (41 minutes for types 1 and 3; 53 minutes for type 2), so the existing boundary
examples are unchanged; retained per-window values protect later feed revisions.

## Resolving stop-board ambiguities

There are two related but distinct steps:

1. **Resolve one arrival or an explicitly linked set of alternatives.** `resolveDeparture` uses
   native operator evidence first. A unique native pattern wins without GTFS evaluation. If native
   evidence leaves multiple candidates and the observations form one complete, same-line candidate
   set, GTFS may resolve it even when the set contains just **one ETA observation**. A precise
   origin/terminal window or a complete exact intermediate stop-time window is strongest; a unique
   route-envelope fit is weaker. The result records `resolutionSource: "td-gtfs"`, preserves the
   native candidates and the evidence basis, and does not claim live-vehicle identity. Overlap,
   missing evidence, or incomplete candidates leave the pattern unresolved. An ETA outside a
   schedule range is retained.
2. **Reconcile exact copies across advertised patterns.** The web board groups same-line, same-feed
   reports by operator, route, direction, physical pole, exact ETA, state, data timestamp, and
   remark. It intentionally does not group on `seq`, `eta_seq`, destination, or arrival-only role:
   those can differ by pattern even when the feed republishes the same ETA record. KMB/LWB patterns
   use their native service type; CTB patterns use their native candidate identity and call
   sequence. Joint KMB/LWB/CTB feeds remain separate here because equal times from two operators
   can be different buses. A known jointly operated bound can still be compared by the core resolver
   when the alternatives are explicitly linked under the same canonical joint line.

   Copy suppression is stricter than ordinary pattern fallback: there must be one observation per
   distinct pattern, applicable schedule evidence for every one, and exactly one supported pattern
   with the others outside range. The board keeps the supported prediction under that best-fit
   pattern and represents the suppressed copy with a **no-time / No prediction** entry. Multiple
   observations in one pattern, missing schedule evidence, overlapping ranges, or two supported
   patterns do not justify suppression. This copy-reconciliation rule does not gate the general
   single-observation fallback in step 1.

For example, KMB 80 can return the same 09:56:15 departure at World Wide Gardens as type 1 / call
13 and type 2 / call 7, after the type-2 timetable window ends at 08:50. The intermediate envelope
supports type 1 and excludes type 2, so type 1 becomes the best-fit route and Follow is available;
this does not confirm the actual pattern. If only a native type-2 observation is present, the
feed's own pattern identity is decisive: show **Special trip** and allow following even when GTFS
does not show a scheduled trip in that window.

The schedule coverage report names its source revision and reports no usable exact intermediate
bus stop times for that snapshot. The resulting intermediate best-fit behavior therefore relies
on a wide whole-route envelope in that snapshot; it can exclude candidates outside the feasible
trip range but cannot prove a particular bus identity. A later refresh may add exact per-stop
windows if the raw feed and verified crosswalk support them. Check the committed schedule artifacts
and their revision metadata before treating any count or coverage statement as current.

## Refresh

`npm run gtfs:schedules` reads the official English GTFS tables, selected trip `stop_times`, and
KMB route-stop calls; `npm run gtfs:ctb-schedules` compares the same feed with the Citybus
catalogue's ordered native stop lists. Each builder writes its schedule snapshot and attaches its
verified profiles to exact catalogue keys. `npm run data:routes` also attaches any existing
profiles while rebuilding the catalogue. In the `npm run data:refresh` chain, the route catalogue
is refreshed first, then the KMB/LWB and Citybus builders revalidate and attach their profiles.
The official dataset is described at
[DATA.GOV.HK](https://data.gov.hk/en-data/dataset/hk-td-tis_11-pt-headway-en); the feed's
[GTFS data specification](https://static.data.gov.hk/td/pt-headway-en/dataspec/ptheadway_dataspec.pdf)
describes the origin/destination times, frequency windows and calendar exceptions.
