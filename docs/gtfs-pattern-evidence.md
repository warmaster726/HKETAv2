# GTFS as supporting pattern evidence

The official TD headway GTFS adds schedule evidence for KMB/LWB and Citybus pattern recognition.
A precise origin/terminal-window fit can resolve otherwise duplicated pattern candidates. A broad
intermediate route-envelope fit is only compatibility evidence: even if it supports one candidate
and excludes another, it does not establish which vehicle generated a copied ETA. The source remains
advisory, and a lone ETA outside a published window is never discarded. The crosswalk scope and full operator counts are in
[gtfs-schedule-coverage.md](gtfs-schedule-coverage.md).

## KMB example: 84M

The generated file `data/kmb-gtfs-schedules.json` currently contains these reviewed crosswalks:

| TD GTFS route / trip direction | KMB native pattern | Origin call |
|---|---|---|
| `1349` / `1` | 84M `service_type` 1, Chevalier Garden → Lok Fu | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1000634` / `1` | 84M `service_type` 2, circular route | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1349` / `2` | 84M `service_type` 3, Lok Fu → Chevalier Garden | KMB stop `8569ED53DDB3A570`, sequence 1 |

GTFS route IDs are **not** KMB ETA `service_type` numbers, and GTFS `stop_id`s are not KMB stop
IDs. This table is the original 84M worked example, not the full current scope: the separate
KMB/LWB artifact now contains 1,463 verified profiles, and Citybus has its own stop-sequence
crosswalk. The KMB builder records current native call IDs and validates them against GTFS
`stop_times`; names and coordinates corroborate the mapping but remain feed-specific:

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

Citybus profiles share the existing generic evaluator: frequency windows remain headway windows,
trips without `frequencies.txt` remain exact origin/terminal entries, date exceptions are retained,
and untimed intermediate calls use a conservative whole-trip envelope. The evaluator requires the
CTB stop namespace plus an exact reviewed stop ID and sequence. This is pattern/schedule evidence,
not a real-time vehicle identity claim. See
[the coverage report](gtfs-schedule-coverage.md) for the full matching method, counts, competing
candidate records and the feed-date caveat.

## What the GTFS actually times

For these headway trips, `frequencies.txt` describes origin departure windows. The TD data
specification says `stop_times.txt` carries the origin departure and destination arrival for these
trips; the intermediate 84M rows have no times. Therefore:

- At a reviewed origin, the ETA is checked against each half-open frequency window `[start, end)`.
  The check is window membership, not alignment to an individual headway departure. A profile's
  180-second tolerance expands each edge: `start - 180s` is included and `end + 180s` is excluded.
- Where the KMB terminal call aligns with the GTFS final call (84M service types 2 and 3), each
  frequency window is shifted by the origin-to-terminal duration of that window's GTFS template
  trip. The builder keeps this duration per window; the service-wide maximum is only a fallback
  for older profiles and remains the intermediate-envelope bound. This is a schedule range, not a
  measured duration of the live bus.
- At a reviewed intermediate KMB call, there is no per-stop offset to use. The app uses a broad
  route-time envelope: from the origin-window start through the latest origin-window departure
  plus the longest GTFS origin-to-terminal duration. It can reject a time beyond that envelope,
  but it cannot verify a particular intermediate arrival time. The lower edge does not add a
  minimum time to reach that stop.
- If the ETA lacks a usable sequence, its stop ID is not in the reviewed KMB call list, or the
  profile lacks duration evidence, GTFS returns no evidence rather than guessing.

The matcher evaluates the timestamp in `etaIso`, converted to `Asia/Hong_Kong`; it does not compare
`Date.now()` directly with the timetable. For overnight terminal/intermediate ETAs, it checks the
preceding service date as well, so a Monday service can end after midnight on Tuesday. The origin
profile has no whole-route duration extension. Calendar start/end dates and `calendar_dates.txt`
additions/removals are applied to the service date. The evaluator checks every ETA state, including
live predictions and KMB's `Scheduled Bus` entries.

### Boundary examples for the current 84M profiles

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
test covers this case. In the current refreshed 84M feed, all windows within each service have the
same duration (41 minutes for types 1 and 3; 53 minutes for type 2), so existing 84M boundary
results are unchanged; the retained per-window values protect later feed revisions.

## Resolving duplicate stop-board data

A unique TD-GTFS fit resolves an otherwise ambiguous candidate only when the observation is at a
reviewed origin or terminal, where the exact frequency/terminal window is applicable. The chosen
`entry` then records `resolutionSource: "td-gtfs"`; the complete native candidate list and GTFS
evidence remain attached for audit. At intermediate calls, a unique route-envelope fit is not enough
to identify a vehicle: the resolution stays ambiguous and cannot supply a special-trip mark or a
follow route.

For 84M copies published under different KMB service types, the board groups reports with the
same operator/route/direction, physical KMB stop, exact ETA, state, remark and data snapshot. It
does **not** require matching `seq` or `eta_seq`: these indices are local to each pattern's stop
list and ETA ordering, which can differ even when reports refer to the same physical call. Nor do
destination and arrival-only role identify the feed record; they can be pattern-specific. Instead,
each candidate's own sequence is checked independently against that pattern's reviewed KMB calls
and TD-GTFS schedule.

If (and only if) a grouped report has one observation per pattern, every candidate has applicable
GTFS evidence, exactly one pattern fits, and the evidence is a precise origin/terminal window, the
board keeps the prediction under that pattern and replaces the unsupported copy with a **no-time /
No prediction** entry. This prevents one feed record being presented as two pattern-specific buses
without treating a lone out-of-window ETA as invalid. A unique intermediate route-envelope fit is
not enough: retain and link the native alternatives, keep the departure ambiguous, and do not enable
following or a candidate-specific special mark. Multiple observations within one pattern, partial
GTFS evidence, overlapping feasible envelopes, or two supported patterns are likewise left intact.

For example, KMB 80 can return the same 09:56:15 departure at World Wide Gardens as type 1 / call
13 and type 2 / call 7, after the type-2 timetable window ends at 08:50. The intermediate envelope
supports type 1 and excludes type 2, but that broad timetable fit alone does not prove which feed
copy is the bus. Keep it ambiguous. If only a native type-2 observation is present, the feed's own
pattern identity is decisive: show **Special trip** and allow following, even when GTFS does not
show a scheduled trip in that window.

This is intentional: TD supplies no intermediate stop times for a precise schedule comparison, and
a wide envelope cannot truthfully break every tie. The alternatives are retained in the evidence,
not offered as a manual service chooser.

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
