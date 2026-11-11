# GTFS as supporting pattern evidence

The official TD headway GTFS is an additional schedule signal for KMB pattern recognition. It does
not replace KMB ETA observations, change a KMB `service_type`, remove a departure, or establish
that a particular vehicle actually ran.

## Current coverage: KMB 84M

The generated file `data/kmb-gtfs-schedules.json` currently contains these stop-sequence-checked
crosswalks:

| TD GTFS route / trip direction | KMB native pattern | Exact origin call used for schedule comparison |
|---|---|---|
| `1349` / `1` | 84M `service_type` 1, Chevalier Garden → Lok Fu | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1000634` / `1` | 84M `service_type` 2, circular route | KMB stop `36D7B643B6B5680A`, sequence 1 |
| `1349` / `2` | 84M `service_type` 3, Lok Fu → Chevalier Garden | KMB stop `8569ED53DDB3A570`, sequence 1 |

GTFS route IDs are **not** KMB ETA `service_type` numbers, and GTFS `stop_id`s are not KMB stop
IDs. The mapping is explicit and limited to 84M until another route's ordered stops have been
compared and reviewed. The 84M GTFS patterns are distinguished in `routes.txt` as peak-hours versus
the non-peak circular service. Crosswalk review compared native KMB `route-stop` lists with
representative GTFS trip `stop_times`, in order, using KMB/GTFS stop names and coordinates as
corroboration (IDs are feed-specific):

| KMB `service_type` | KMB ordered calls | GTFS representative trip | GTFS ordered calls | Crosswalk notes |
|---|---:|---|---:|---|
| 1 | 15 | `1349-1-287-0600` | 16 total; 15 boardable | First 15 calls align in order. The extra final Lok Fu call is GTFS drop-off-only (`pickup_type=1`), not a KMB boarding call. |
| 2 | 42 | `1000634-1-287-1005` | 42 | The circular sequence and return to Chevalier Garden align in order. At call 16, both feeds name Wong Tai Sin BBI, though their supplied coordinates differ by about 117 m within the interchange. |
| 3 | 18 | `1349-2-287-0615` | 18 | The reverse sequence and Chevalier Garden endpoint align in order. At call 2, KMB says Wing Kwong College and GTFS says Lung Cheung Govt. Sec. School; their coordinates are about 7 m apart, explaining the name discrepancy. |

Thus type 3's call-2 discrepancy was investigated, not assumed away: the two feed-specific names
refer to co-located stops in the same position in the ordered route. Other name variations similarly
occur at shared interchanges/stops. This establishes a route-pattern crosswalk, not one-to-one ID
equality or proof of operation. Recheck the sequences after a route reorganisation before retaining
or expanding the mapping.

## How the factor is applied

`resolveDeparture` evaluates an attached profile only when all of these are known:

- the ETA has a timestamp and a positive published `seq`;
- it is at the profile's exact native origin stop and sequence;
- the GTFS calendar covers the date, including `calendar_dates.txt` additions/removals; and
- that timestamp is or is not inside one of the profile's `frequencies.txt` origin windows.

A unique GTFS fit is exposed as a **recommendation** alongside the original candidates. The native
resolution remains `ambiguous`, all ETA alternatives remain available, and the pattern picker marks
the schedule-supported option. An ETA whose native pattern is outside its GTFS window is labelled
as outside the published timetable, not silently reassigned to another pattern. Where the GTFS
files do not supply a schedule for the actual stop/time, the factor returns no evidence.

This is intentionally conservative: `frequencies.txt` gives departure windows at the trip's origin,
not arrival times at every intermediate stop. The app does not project an origin headway onto other
stops. A published window is a plan, not proof of operation; an ETA outside that plan can reflect a
special trip, a service change, an upstream data issue, or another exception.

## Refresh

`npm run gtfs:schedules` reads the official English-version GTFS tables and rebuilds the compact
schedule snapshot. `npm run data:routes` attaches its verified profiles to matching catalogue rows;
`npm run data:refresh` runs both in order. The official dataset is described at
[DATA.GOV.HK](https://data.gov.hk/en-data/dataset/hk-td-tis_11-pt-headway-en); the feed's
[GTFS data dictionary](https://static.data.gov.hk/td/pt-headway-en/dataspec/ptheadway_dataspec.pdf)
describes the frequency windows and calendar exceptions.
