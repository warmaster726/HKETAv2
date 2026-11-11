# GTFS as supporting pattern evidence

The official TD headway GTFS adds schedule evidence for KMB pattern recognition. A unique fit can
resolve otherwise duplicated pattern candidates, but the source remains advisory: it does not
prove a vehicle operated, and a lone ETA outside a published window is never discarded.

## Current coverage: KMB 84M

The generated file `data/kmb-gtfs-schedules.json` currently contains these reviewed crosswalks:

| TD GTFS route / trip direction | KMB native pattern | Origin call |
|---|---|---|
| `1349` / `1` | 84M `service_type` 1, Chevalier Garden → Lok Fu | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1000634` / `1` | 84M `service_type` 2, circular route | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1349` / `2` | 84M `service_type` 3, Lok Fu → Chevalier Garden | KMB stop `8569ED53DDB3A570`, sequence 1 |

GTFS route IDs are **not** KMB ETA `service_type` numbers, and GTFS `stop_id`s are not KMB stop
IDs. The mapping is explicit and limited to 84M until another route's ordered calls have been
reviewed. The builder records the current KMB call IDs for each profile and checks them against
the crosswalk's expected call count and origin. Representative GTFS `stop_times`, in order, were
compared with the KMB `route-stop` sequences; names and coordinates corroborate the mapping but
remain feed-specific:

| KMB `service_type` | KMB ordered calls | GTFS representative trip | GTFS calls | Crosswalk notes |
|---|---:|---|---:|---|
| 1 | 15 | `1349-1-287-0600` | 16 total; 15 matched | First 15 align in order. The extra final Lok Fu call is GTFS drop-off-only (`pickup_type=1`), not a KMB boarding call. |
| 2 | 42 | `1000634-1-287-1005` | 42 | The circular sequence and return to Chevalier Garden align. At call 16, both feeds name Wong Tai Sin BBI, though their supplied coordinates differ by about 117 m within the interchange. |
| 3 | 18 | `1349-2-287-0615` | 18 | The reverse sequence and Chevalier Garden endpoint align. At call 2, KMB says Wing Kwong College and GTFS says Lung Cheung Govt. Sec. School; their coordinates are about 7 m apart. |

The type-3 call-2 name discrepancy was investigated rather than assumed away: the feed-specific
names are co-located in the same position in the ordered route. Recheck the sequences after route
reorganisation before retaining or expanding the mapping.

## What the GTFS actually times

For these headway trips, `frequencies.txt` describes origin departures. The TD data specification
says `stop_times.txt` carries the origin departure and destination arrival for these headway
trips; the intermediate 84M rows have no times. Therefore:

- At a reviewed origin, compare the ETA with the exact GTFS frequency window.
- Where the KMB terminal call aligns with the GTFS final call (84M service types 2 and 3), shift
the frequency window by the observed origin-to-terminal duration and compare against the exact
terminal window.
- At a reviewed intermediate KMB call, there is no real per-stop offset to use. The app uses a
  conservative **feasible route-time envelope**: from the earliest origin departure in the
  frequency window through the latest origin departure plus the longest GTFS origin-to-terminal
  duration. This can show that one pattern is feasible and another is outside its envelope; it
  cannot claim the bus was exactly on schedule at that intermediate stop.
- If the ETA lacks a usable sequence, its stop ID is not in the reviewed KMB call list, or the
  profile lacks duration evidence, GTFS returns no evidence rather than guessing.

The schedule profiles use the latest `calendar.txt` and `calendar_dates.txt` rules, including
explicit additions and removals. The evaluator checks every ETA state, including live predictions
and KMB's `Scheduled Bus` entries.

## Resolving duplicate stop-board data

A unique TD-GTFS fit now resolves an otherwise ambiguous candidate: the chosen `entry` is the
schedule-supported pattern and the resolution records `resolutionSource: "td-gtfs"`. The complete
native candidate list and GTFS evidence remain attached for audit. A unique fit shows its
schedule basis; when evidence does not choose one pattern, the native choices remain available
without a generic ambiguity-status label. At intermediate calls the UI describes a feasible
travel-time range, not an exact timetable match.

For 84M copies published under different KMB service types, the board groups reports with the
same operator/route/direction, physical KMB stop, exact ETA, state, remark and data snapshot. It
does **not** require matching `seq` or `eta_seq`: these indices are local to each pattern's stop
list and ETA ordering, which can differ even when reports refer to the same physical call. Nor do
destination and arrival-only role identify the feed record; they can be pattern-specific. Instead,
each candidate's own sequence is checked independently against that pattern's reviewed KMB calls
and TD-GTFS schedule.

If (and only if) a grouped report has one observation per pattern, every candidate has applicable
GTFS evidence, and exactly one pattern fits, the board keeps the prediction under that pattern and
replaces the unsupported copy with a **no-time / No prediction** entry. This prevents one feed
record being presented as two pattern-specific buses without treating a lone out-of-window ETA as
invalid. Multiple observations within one pattern, partial GTFS evidence, overlapping feasible
envelopes, or two supported patterns are left intact; they do not imply that service did or did
not operate.

When schedule evidence cannot uniquely resolve the candidates, the native pattern choices remain
available and no single pattern is attached to the prediction. That is intentional: the TD feed
has no intermediate stop times for a more precise comparison, and a wide envelope cannot
truthfully break every tie.

## Refresh

`npm run gtfs:schedules` reads the official English GTFS tables, the selected frequency trips'
`stop_times`, and the corresponding KMB route-stop calls. It writes a compact schedule snapshot;
`npm run data:routes` attaches the reviewed profiles to catalogue rows, and `npm run data:refresh`
runs both in order. The official dataset is described at
[DATA.GOV.HK](https://data.gov.hk/en-data/dataset/hk-td-tis_11-pt-headway-en); the feed's
[GTFS data specification](https://static.data.gov.hk/td/pt-headway-en/dataspec/ptheadway_dataspec.pdf)
describes the origin/destination times, frequency windows and calendar exceptions.
