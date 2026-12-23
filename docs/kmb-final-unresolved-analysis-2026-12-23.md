# KMB final unresolved patterns — weekly report analysis (2026-12-23)

> **Type: dated analysis snapshot.** This page logs the findings from one weekly
> monitor report so follow-up work has a fixed baseline. It is not a live
> inventory and defines no resolution rule: the normative rules are PR-1 to
> PR-15 in [GTFS pattern evidence](gtfs-pattern-evidence.md#resolution-rules-normative),
> and the monitor scope is defined in the
> [KMB final unresolved-pattern monitor](kmb-gtfs-overlap-monitor.md).
> Numbers must not be quoted as current coverage without rerunning the monitor.

## Source and scope

- Source file: `kmb-weekly-report.zip` (Google Drive; latest copy modified
  2026-12-23), containing `kmb-weekly-report.json` (`schemaVersion: 1`,
  `kind: "kmb-final-unresolved-weekly"`, generated `2026-12-23T04:02:18.746Z`)
  and the matching Markdown summary.
- Window: `2026-12-16T04:02:18.746Z` to `2026-12-23T04:02:18.746Z` (7 days).
- Scans: **84** (84 complete, 0 partial, 0 failed/missing), dispatched every two
  hours. Latest scan `2026-12-23T04:02:13.392Z`: complete, 432/432 route-ETA
  queries, 0 failed queries.
- Inclusion rule (from the report): an exact duplicated KMB ETA announced under
  at least two distinct KMB service types that remains `ambiguous` or `unknown`
  after the production resolver's full elevation path — native matching, then
  GTFS evidence (PR-6/PR-14), then KMB `getschedule` gap evidence (PR-15).
  Resolved events and single-service-type ETAs are excluded. GTFS overlap is
  explanatory, not an inclusion filter.
- Cross-check: the previous weekly zip (window ending 2026-12-18) contains 478
  of the same 482 candidate pattern keys with near-identical totals, so this
  backlog is persistent rather than a one-week transient (the windows overlap
  by two days, so they are not independent weeks).

## Glossary (plain English)

| Term | Plain meaning |
| --- | --- |
| KMB | Kowloon Motor Bus, the operator. `O`/`I` = outbound/inbound bound of a route. |
| Service type ("pattern") | The variant number under one route and bound (1, 2, 3…). A “pattern” is the combination route + bound + service type: it fixes the stop list and timetable variant. |
| ETA / `etaIso` / state / `seq` | The announced arrival/departure time, its exact timestamp, whether it is a live prediction or a scheduled time, and the stop's position number within that pattern's own stop list. |
| Duplicate event | The exact same timestamp at the same stop, on the same route and bound, announced under two or more service types. It is a feed observation, not proof of one physical bus. |
| Resolver (`resolveDeparture`) | The code that decides which pattern a departure belongs to: native evidence first, then schedule evidence. Outcomes: `resolved`, `ambiguous`, `unknown`. |
| Native evidence | KMB's own fields on the announcement: route, bound, service type, stop and `seq`. |
| Candidate | A catalogue pattern still possible after the native stop/sequence filter. |
| Catalogue snapshot | The committed pattern list the resolver runs against (`data/routes.index.json`), refreshed by offline builds, not refreshed during a live scan. |
| GTFS profile | The official Transport Department timetable distilled per pattern: service calendars, headway windows (or exact trip times), journey duration and mapped calls. Only a profile attached to the catalogue entry counts at runtime. |
| Crosswalk | Matching a KMB pattern's stop list to a GTFS route/direction by ordered location alignment. `unique-sequence` = exactly one GTFS candidate aligns completely (attached); `dominant-candidate` = several align and one scores best (kept in the artifact; **attached for KMB** since the 2026-12-23 implementation recorded under Pending rule changes). |
| `supported` | The ETA time falls inside this pattern's scheduled window at that stop. |
| `outside-window` | The pattern could be judged, and the ETA falls outside all of its windows. This is real negative evidence. |
| `not-applicable` | A profile exists but cannot judge this call (unmapped stop, missing sequence/duration, uncovered date). It blocks selection; it is not negative evidence. |
| `unmapped` | No runtime GTFS profile is attached, so in an exact-duplicate case the candidate is left out of the GTFS comparison (Step 6; formerly PR-14) but stays a candidate. It means “not known”, not “does not run”. |
| Evaluable / complete | Evaluable = `supported` or `outside-window`. A comparison is complete when every mapped candidate is evaluable (none `not-applicable`). |
| Evidence basis | Strength of the timing check: origin-window > terminal-window > stop-window (exact per-stop times) > route-envelope (merely inside the whole journey span — weakest). |
| GTFS overlap | Two or more candidates are `supported` at once. The resolver must not guess between them. |
| KMB getschedule gap evidence | A second, positive-only check from KMB's own timetable data (Step 9; formerly PR-15): a fit at the exact origin stop can select a pattern (subject to GTFS priority); a miss proves nothing. In the current evaluator it only applies at `seq = 1` (origin), ±180 s. |
| `kmbScheduleStatus` | Metadata on the entry: `timed-data-present` (getschedule has timed entries) or `empty` (none usable). `unknown` in this report is the aggregator's fallback for “no status recorded” — none of these is a fit. |
| No-record candidate | A candidate with neither a GTFS profile nor a getschedule profile. Omitted from schedule comparisons, retained as a native candidate. |
| Scan / observation | One live crawl of KMB's ETA endpoints. Counts are per scan (the same event seen repeatedly counts repeatedly), and per candidate pattern (one event counts once per implicated service type). |
| PR-6 / PR-14 / PR-15 (retired labels) | **Retired 2026-12-23:** the integrated Steps 1–10 in [GTFS pattern evidence](gtfs-pattern-evidence.md#resolution-rules-normative) are now the only rule identifiers — cite the step, not PR-n. Mapping: PR-6 → Steps 5–8 (GTFS unique fit), PR-14 → Step 6 profileless exception, PR-15 → Step 9 getschedule (now with GTFS priority). The historical uses below are kept as the dated record. **PR-6** (the GTFS unique-fit rule): official GTFS timetable evidence may resolve a pattern only when every compared candidate is evaluable and exactly one is `supported` while all others are `outside-window` — for KMB, only on an exact same-event ETA copied under ≥2 distinct service types (same operator/route/direction/stop/exact ETA/state, live or scheduled); a single-service-type KMB ETA keeps its native pattern and is never reassigned by GTFS. Overlap (≥2 supported), all-outside, or any mapped `not-applicable` candidate must stay unresolved by GTFS. PR-14 = profileless KMB candidates may be excluded from that comparison (but retained as candidates, and at least one mapped candidate must remain); PR-15 = after GTFS makes no pick, a unique positive getschedule fit may then select. |

## How to read the counts

| Measure | Value | Meaning |
| --- | ---: | --- |
| Final unresolved events | **63,921** | Per-scan observations (63,892 `ambiguous`, 29 `unknown`). The same ETA seen in several scans counts once per scan. |
| Candidate patterns | **482** | Route × bound × service-type combinations implicated. 170 routes; 350 outbound, 132 inbound. |
| Candidate-pattern observations | **147,829** | Table total. Each event counts once per candidate service type it implicates (average 2.31), so this is not an event count. |

Portions below use 147,829 candidate-pattern observations as the denominator
unless stated otherwise. The evidence tallies overlap (a candidate-observation
can be both `supported` and part of a GTFS-overlap event), so they are not a
partition of the total. The weekly tuples also lose the joint per-event
evidence distribution; per-event detail lives in each run's own
`kmb-final-unresolved-patterns-<run-id>` artifact (retained 7 days).

## Failure-mode categories

### C1 — GTFS overlap (largest)

- GTFS-overlap candidate-observations: **118,316 (80.0%)**; 424 of 482 patterns
  have at least one overlap observation. 93 patterns overlap on 100% of their
  observations and another 192 on 90–100%.
- Meaning: at least two candidates are GTFS-`supported` for the same copied ETA,
  so PR-6 forbids selection and the event stays `ambiguous` (ladder Step 10).
  This is evidence-positive ambiguity, not missing data — e.g. 37 O types 1/2
  are supported on all 3,715 observations each, and all 159 two-type groups have
  exactly equal observation counts for both patterns.

### C2 — Zero-supported / all-outside

- Patterns never `supported`: **69 patterns, 23,509 observations (15.9%)**.
  Outside-window tally: 23,896 (16.2%); 49 patterns are outside-window on every
  observation. These tallies overlap and are not a disjoint event count.
- Meaning: no compared candidate is supported, so there is nothing to select
  (PR-6 requires exactly one supported with every other compared candidate
  outside-window). Cleanest case: 272A O types 2/3 are outside-window on 100%
  of observations while types 1/4 are unmapped (C3), giving zero supported
  candidates among the mapped set.

### C3 — Profileless / unmapped candidates (PR-14) — smallest category, work starts here

- Unmapped candidate-observations: **8,156 (5.5%)** — the smallest portion of
  the four numbered failure-mode categories, and the smallest positive evidence
  tally in the report. Only 14 patterns ever appear as unmapped:

| Route | Bound | Service type | Observations | Unmapped | Schedule status |
| --- | --- | ---: | ---: | ---: | --- |
| 272A | O | 1 | 3,297 | 3,297 | `timed-data-present` |
| 272A | O | 4 | 3,206 | 3,206 | `timed-data-present` |
| 5C | I | 2 | 555 | 555 | `timed-data-present` |
| 11 | I | 2 | 503 | 503 | `timed-data-present` |
| 273A | O | 3 | 276 | 236 | `timed-data-present` |
| 273A | O | 4 | 218 | 178 | `timed-data-present` |
| 78A | O | 4 | 140 | 140 | `empty` |
| 270 | O | 2 | 14 | 14 | `timed-data-present` |
| 30 | I | 2 | 7 | 7 | `timed-data-present` |
| 34 | I | 2 | 7 | 7 | `empty` |
| 23 | O | 2 | 6 | 6 | `timed-data-present` |
| B9 | O | 2 | 3 | 3 | `empty` |
| B9 | O | 3 | 3 | 3 | `empty` |
| A41 | O | 3 | 1 | 1 | `timed-data-present` |

- Meaning: under PR-14 these candidates have no runtime-eligible GTFS profile,
  are excluded from the GTFS comparison and reported as `unmapped`, and remain
  in the native candidate list. Resolution still requires exactly one supported
  mapped candidate with every other mapped candidate outside-window (or a
  unique PR-15 gap fit) — which never happens for these groups in this window.
  The mapped peers' aggregate fits differ by group: 272A O (types 2/3), 5C I
  and 11 I (type 1) are outside-window on 100% of observations with zero
  supported anywhere in the group, while 78A O type 4 rides on GTFS-overlap
  events and 273A O types 3/4 are unmapped on only part of their observations
  (the remainder records no fit at all; see the next section).

### C4 — No recorded evidence, and an inert KMB gap path

- Patterns with supported = outside-window = unmapped = gap-supported = 0:
  **4 patterns, 8,598 observations (5.8%)** — 98A O types 1/3 (4,194 each) and
  259X I types 1/3 (105 each). Consistent with mapped-but-`not-applicable`
  candidates (PR-11, ladder Step 6) or an incomplete candidate set; the weekly
  tuples cannot distinguish these.
- KMB-gap supported is **0 for every pattern**: the PR-15 `getschedule` path
  neither uniquely rescues nor multiply-fits any unresolved event in this
  window. Most implicated patterns also carry no recorded schedule status —
  464 patterns reported `unknown` (130,995 observations), versus 14
  `timed-data-present` (16,681) and 4 `empty` (153). A schedule status alone is
  metadata, not a fit (98A is `timed-data-present` with zero gap support).

### U-1 — `unknown` outcome (separate counting note)

- Run-level totals include **29 `unknown` events (0.05% of 63,921)**, all in
  00:02 UTC (08:00 HKT) scans at 5–6 per scan on five days. Every pattern row
  nevertheless shows `unknown = 0`: these events contribute no KMB candidate
  patterns to the rollup (consistent with ladder Step 2, where `unknown` is
  returned before GTFS is consulted, typically with an empty candidate set), so
  the pattern table is effectively ambiguous-only. U-1 is smaller than C3 in
  absolute terms but is a resolver-path/reporting nuance rather than one of the
  four failure-mode categories above; it is logged here so it is not lost.

## Concentration and timing

- Largest groups: 272A O (types 1, 2, 3, 4; 10,431 candidate-observations),
  98A O (1, 3; 8,388), 37 O (1, 2; 7,430), B1 O (1, 2, 6; 4,435) and B1 I
  (1, 2; 3,732), 13X O (1, 2, 3, 5; 4,956), B11 O/I (1, 3 / 1, 4). Top 10 routes
  account for 39.8% and top 20 for 52.9% of candidate-observations.
- Time of day (run-level events): 08:00 HKT scans contribute 35.5%, 18:00 HKT
  14.5%, 06:00 HKT 12.4%; 02:00 and 04:00 HKT scans are zero in all 14 scans.
- Day totals dip at the weekend (2026-12-19 Sat: 6,625; 2026-12-20 Sun: 5,896)
  versus ~10.1–10.5k on the surrounding weekdays.

## How C3 cases are produced (built flow)

C3 is not produced by the live scan; it is baked into the committed catalogue
snapshot the resolver runs against, then triggered by KMB's own announcements.

**0. Offline data build (committed snapshot).** `data/routes.index.json`
(generated 2026-11-29) holds one entry per KMB route/direction/service type,
with an attached GTFS profile only when the crosswalk in
`data/kmb-gtfs-schedules.json` (TD headway GTFS, revision 2026-11-18) proved a
complete ordered-stop alignment. Attachment is deliberately
unique-sequence-only (`uniqueGtfsSchedulePatterns` in
`scripts/lib/kmb-gtfs-schedules.mts`, used by `scripts/build-stop-index.mts`).
For the 14 C3 patterns this leaves no runtime GTFS profile, for two reasons
visible in the committed artifacts:

- A profile exists in the schedules artifact but was a legacy
  `dominant-candidate` crosswalk (multiple GTFS candidates; one Pareto-dominant
  but not unique), preserved for audit yet deliberately not attached:
  272A O types 1/4, 5C I type 2, 11 I type 2.
- No profile exists at all (`noSequenceMatch` in the builder coverage, or
  absent from the artifact): 273A O types 3/4, 78A O type 4, 270 O type 2,
  30 I type 2, 34 I type 2, 23 O type 2, B9 O types 2/3, A41 O type 3.

Most C3 patterns instead carry a KMB `getschedule` profile (`kmbSchedule`,
entries evaluated only at the pattern origin) and/or a `kmbStatus` metadata
flag; a few (272A O type 4, 273A O type 3, 78A O type 4, B9, 34 I type 2) have
neither record (`no-record` candidates under PR-14/PR-15).

**1. KMB announcement (live).** The monitor
(`workers/api/src/kmbRuntimeMonitor.ts`) fetches
`route-eta/{route}/{service_type}` for every route type on a multi-pattern
bound (432 targets). KMB republishes the same departure at shared stops under
several service types — the special variant and the main pattern announce the
identical ETA timestamp at the identical stop, each in its own payload and
with its own call sequence (`seq`, which differs between patterns: e.g. 272A O
patterns end at calls 18/10/11/18). Each row's stop ID is recovered from its
`seq` via the attached GTFS profile's calls where present, otherwise via a
live `route-stop` fallback lookup; rows whose `seq` maps to no stop are dropped
before grouping.

**2. Grouping.** `findKmbRuntimeUnresolvedDuplicates`
(`packages/core/src/kmbRuntimeDuplicates.ts`) groups arrivals by
route, direction, stop ID, exact ETA timestamp and state — `seq` is not part
of the key — and keeps groups announced under at least two distinct service
types. Each group is handed to the production `resolveDeparture`
(`packages/core/src/departureResolution.ts`) as one linked observation set;
the monitor has no local-follow context, so ladder Step 4 cannot fire.

**3. Resolver ladder.** Native matching (Step 1) yields one candidate per
observed service type, so with ≥2 types there is no unique native entry
(Step 3 fails). The set is complete and single-line, so GTFS evidence is built
with `excludeUnmapped = true` (the exact-duplicate gate in PR-6/PR-14):
candidates with no attached GTFS profile are scored `unmapped` and removed
from the comparison but kept in `candidates`; mapped peers are evaluated per
observation against calendar/daily windows (origin/terminal/stop-window, else
route-envelope; PR-7/PR-11). A mapped candidate becomes `supported` only if
every one of its observations fits, `outside-window` only if every one misses,
otherwise `not-applicable`, which blocks selection. If no mapped candidate
evaluates at all, GTFS evidence is omitted entirely and the monitor records no
fits for the event (this is the consistent reading of the no-fit remainder on
273A O types 3/4). Recommendation requires a complete comparison with exactly
one supported and all other evaluated candidates outside-window (Steps 7–8).
Failing that, the PR-15 getschedule path runs only if some candidate carries a
`kmbScheduleEvidence` profile, and it can only fire at that pattern's exact
origin stop with `seq = 1` and the ETA clock inside a day-type window
(±180 s tolerance; `kmbScheduleEvidence.ts`) — structurally inapplicable to
duplicated ETAs at downstream shared stops. With no GTFS recommendation and no
unique gap fit, the ladder ends at Step 10: `ambiguous`.

**4. Recording.** The monitor emits every non-`resolved` group with its
candidate service types and the resolver's `supported` / `outsideWindow` /
`unmapped` service-type lists; the weekly rollup
(`scripts/lib/monitor-weekly.mts`) tallies a pattern as unmapped once per
event in which it remains a candidate. C3's 8,156 is therefore the count of
unresolved events whose failure already passed through an unmapped candidate —
the unmapped candidate itself never blocks PR-14; the mapped side does:

- 272A O, 5C I, 11 I: mapped peers outside-window on 100% of observations,
  zero supported in the group → 0-supported ambiguity.
- 78A O type 4: all 140 of its events are GTFS-overlap events on the mapped
  side (C1 shape) that happen to include an unmapped candidate.
- 273A O types 3/4: mixed overlap/outside subsets on the mapped side, plus
  events where no mapped candidate evaluated (no fits recorded).

Worked example — 272A outbound: the catalogue entry for type 1 has a
getschedule profile (6 entries, origin University Station) but no attached
GTFS profile (its crosswalk was dominant-candidate against a competing GTFS
route); type 4 has neither, only `timed-data-present` metadata. Types 2/3 have
attached GTFS profiles. When KMB announces the same ETA at the same stop under
types 1–4, the ladder produces candidates {1,2,3,4}, GTFS fits
{1: unmapped, 4: unmapped, 2: outside, 3: outside} (0 supported → no
recommendation), and the gap path can only test type 1 at its origin stop —
never uniquely satisfied in this window. Result: `ambiguous`, recorded once
under each of the four patterns, with types 1/4 tallied as unmapped. The
identical shape with two types explains 5C I and 11 I (type 1 outside-window
100%, type 2 unmapped 100%).

## Agreed work order

Work begins from the category with the least portion of cases: **C3 —
profileless/unmapped candidates (PR-14), 8,156 candidate-observations (5.5%),
14 patterns.** Proposed ascending order from there: C3 (5.5%) → C4 (5.8%) →
C2 (15.9%) → C1 (80.0% overlap). U-1 is tracked separately.

First slice (C3 diagnosis, before any resolver change):

1. Pull the per-run event-level artifacts for the 14 C3 patterns and record,
   per event, the mapped peers' fits (supported / outside-window /
   not-applicable). Confirm why no event satisfies PR-14's unique-fit test —
   in particular whether extra mapped candidates beyond the observed service
   types, or `not-applicable` blockers, are present (see the 5C I / 11 I note
   under C3).
2. For each unmapped pattern, establish why no runtime GTFS profile is
   attached: absent from the GTFS feed, failed builder crosswalk/attachment,
   or route-code mismatch. Check the committed catalogue and schedule
   artifacts (`data/routes.index.json`, `data/kmb-gtfs-schedules.json`) and
   their revision metadata before treating any count as current.
3. Check getschedule evaluability for the same patterns (most are
   `timed-data-present` yet have zero PR-15 gap support): is there a
   record-backed profile, and does it ever evaluate as a fit at the duplicated
   stops?

Guardrails for the C3 slice:

- Do not widen PR-14: a mapped candidate that evaluates `not-applicable` still
  blocks selection, and missing mappings must not be converted to
  outside-window (see the handoff page's next-session checks).
- Do not assign a sibling pattern's GTFS profile to an unmapped pattern. The
  held 272A signatures stay unassigned
  ([KMB profileless-pattern resolution handoff](kmb-pattern-resolution-handoff.md)).
- Any behavioural change must update the normative PR rule, the owning code
  (`packages/core/src/departureResolution.ts` and related evidence modules),
  and its regression tests together.
- Definition of done for the first slice: a recorded per-pattern diagnosis for
  all 14 C3 patterns (missing profile vs attachment failure vs blocked unique
  fit), with the next action per pattern, appended to this page.

## C3 first-slice diagnosis (2026-12-23)

Method: committed catalogue (`data/routes.index.json`, generated 2026-11-29)
and schedules artifact (`data/kmb-gtfs-schedules.json`, GTFS revision
2026-11-18) for the profile question, and the weekly file's per-run pattern
tuples (84 runs) for the per-event evidence question. Pulling the per-run
event-level artifacts was attempted first: GitHub serves artifact downloads
from Azure blob storage, which is unreachable from the analysis sandbox (as
are the live KMB endpoints), so no fresh monitor run or artifact download was
possible in this session. The per-run tuples still pin down every pattern's
failure shape, because a run's tuples show exactly which patterns were
implicated and their supported/outside/unmapped tallies; the one thing they
cannot show is the stop/`seq` distribution needed to quantify the gap path's
origin-only restriction (see below). Retry the artifact pull (run IDs are in
`runs[].runId` of the weekly JSON) from an environment with artifact/KMB
access before the 7-day retention expires.

### Per-pattern diagnosis (all 14 C3 patterns)

| Pattern | Obs (unmapped) | Why no runtime GTFS profile | Mapped peers in weekly data | Why the unique fit fails | Getschedule record |
| --- | ---: | --- | --- | --- | --- |
| 272A O1 | 3,297 (3,297) | **Attachment failure:** profile in artifact, `dominant-candidate` crosswalk, deliberately not attached | O2/O3 outside-window 100%, 0 supported in group | 0-supported (Step 10) | 6 window entries (MF/S), origin `9F542D4B…` |
| 272A O4 | 3,206 (3,206) | **Attachment failure:** as above | as above | 0-supported; no-record candidate (no getschedule either) | none (`timed-data-present` status only) |
| 5C I2 | 555 (555) | **Attachment failure:** dominant-candidate, not attached | I1 outside-window 100% | 0-supported | 1 MF window 06:20–09:00, origin `4D5FBE46…` |
| 11 I2 | 503 (503) | **Attachment failure:** dominant-candidate, not attached | I1 outside-window 100% | 0-supported | 1 MF window 06:10–08:55, origin `593DE429…` |
| 273A O3 | 276 (236) | **Missing profile:** builder bucket `noSequenceMatch` | O1/O2 outside-window by day, both `supported` in 06:00 HKT runs | Mixed: 0-supported by day, overlap at 06:00 HKT; one run (2026-12-21 16:02 UTC, 40 events) implicated only types 3/4 — no mapped candidate at all, so no GTFS evidence is returned | none (`timed-data-present` status only) |
| 273A O4 | 218 (178) | **Missing profile:** `noSequenceMatch` | as above | as above | 1 fixed entry, daily 05:40, origin `8237ED59…` |
| 78A O4 | 140 (140) | **Missing profile:** `noSequenceMatch` | O1/O3/O5/O6 overlap on 100% of events | Overlap on the mapped side (unmapped candidate is a bystander) | none (`empty`) |
| 270 O2 | 14 (14) | **Missing profile:** `noSequenceMatch` | O1 outside-window 100% | 0-supported | 1 fixed entry, daily 05:30 |
| 30 I2 | 7 (7) | **Missing profile:** `noSequenceMatch` | I1 outside-window 100% | 0-supported | 1 fixed entry, MF 07:15 |
| 34 I2 | 7 (7) | **Missing profile:** `noSequenceMatch` | I1 outside-window 100% | 0-supported | none (`empty`) |
| 23 O2 | 6 (6) | **Missing profile:** `noSequenceMatch` | O1 outside-window 100% | 0-supported | 1 fixed entry, MF 06:00 |
| B9 O2 | 3 (3) | **Missing profile:** absent from artifact; coverage example lists are capped at 40 (58 `noSequenceMatch`, 100 `noGtfsRoute` in total), so its bucket is not recorded in the artifact | O1 outside-window 100% (3 events) | 0-supported | none (`empty`); ends at call 3 |
| B9 O3 | 3 (3) | as above | as above | 0-supported | none (`empty`); ends at call 2 |
| A41 O3 | 1 (1) | **Missing profile:** absent from artifact, bucket not in capped examples | O1 outside-window (1 event) | 0-supported | 1 fixed entry, MF 07:05 |

### Getschedule (PR-15) evaluability

Gap-supported remains 0 for every pattern, C3 groups included. Eight C3
patterns are record-backed (a `kmbSchedule` profile exists): 272A O1, 5C I2,
11 I2, 273A O4, 270 O2, 30 I2, 23 O2, A41 O3 — but the evaluator
(`kmbScheduleEvidence.ts`) can only fire at that pattern's exact origin stop
with `seq = 1`, and for the single-fixed-time entries only within ±180 s of
one clock time (05:30, 05:40, 06:00, 07:05, 07:15). Duplicated ETAs at
downstream shared stops are structurally `not-applicable`, which accounts for
the zero without needing any per-event data; what the weekly tuples cannot
quantify is how many duplicated events occur at the origin stop itself (per-run
artifacts would show stop/`seq`). The other six C3 patterns have no getschedule
record at all and are omitted from the gap comparison as no-record candidates
while remaining native candidates.

### Getschedule support determination for the ten non-dominant C3 patterns

Two different questions must not be conflated: (a) is a getschedule profile
attached in the catalogue (`kmbSchedule` entries, from
`data/kmb-getschedule-gap-fills.json`, captured 2026-12-01), and (b) did the
resolver's PR-15 gap evidence ever return `supported` for the pattern in the
weekly window (weekly `gapSupported` tally)?

| Pattern | (a) Attached getschedule profile? | Entry (origin-only test) | (b) Gap-supported in week | Getschedule on bound siblings |
| --- | --- | --- | ---: | --- |
| 273A O3 | No — `timed-data-present` status, 1 parseable timing entry but 0 mapped gap entries in the artifact assessment | — | 0 | none |
| 273A O4 | **Yes** | 1 fixed, daily 05:40, origin `8237ED59…` (differs from O1/O2 GTFS origin `80C387D8…`) | 0 | none |
| 78A O4 | No — `empty`, 0 parseable entries | — | 0 | none |
| 270 O2 | **Yes** | 1 fixed, daily 05:30, origin `EBE1766B…` (peer O1 origin is `DE9F24A5…`) | 0 | none |
| 30 I2 | **Yes** | 1 fixed, MF 07:15, origin `B93E7E45…` | 0 | none |
| 34 I2 | No — `empty`, 0 parseable; assessment disposition `ignored-by-user` / source `nonstandard-only` | — | 0 | none |
| 23 O2 | **Yes** | 1 fixed, MF 06:00, origin `6E113B96…` | 0 | none |
| B9 O2 | No — `empty`, 0 parseable | — | 0 | none |
| B9 O3 | No — `empty`, 0 parseable | — | 0 | none |
| A41 O3 | **Yes** | 1 fixed, MF 07:05, origin `24F7097D…` (shared with peer O1's GTFS origin) | 0 | none |

So: **5 of 10 have record-backed getschedule info, but 0 of 10 received a
`supported` gap fit in any unresolved event in the window** (the global
gap-supported total is likewise 0 across all 482 patterns). Two structural
reasons, both visible in committed data:

1. The evaluator (`kmbScheduleEvidence.ts`) only fires at the profile's exact
   origin stop with `seq = 1`. For 273A O4, 270 O2, 30 I2 and 23 O2 that
   origin stop differs from every sibling's origin, and duplicate events are
   grouped at shared downstream stops — so the origin test is almost never
   even applicable. A41 O3 is the exception (shared origin), but its single
   weekly sighting evidently was not at `seq = 1` within ±180 s of 07:05 on a
   weekday.
2. Every attached entry here is a single fixed clock time, so even at the
   origin the predicted ETA must land within ±3 minutes of it; drift alone
   defeats most candidate hits. (By construction, a unique hit would have
   resolved the event via PR-15 and removed it from this report — so the
   report can only ever show zero or multiple fits; it shows zero.)

### Trigger check: cases exist only on duplicated announcements

Every C3 case is raised only when KMB announces the same ETA under at least
two service types. This is true by construction at three levels, and visible
in the data:

- Monitor grouping (`findKmbRuntimeUnresolvedDuplicates`): arrivals are
  grouped by route, direction, stop ID, exact ETA timestamp and state, and
  groups with fewer than two distinct observed service types are skipped
  before the resolver is even called. The weekly rollup applies the same
  ≥2-observed-types filter to events (`unresolvedKmbEvents`).
- Resolver: a single KMB announcement matches exactly one catalogue entry per
  service type, so it resolves natively (PR-4); GTFS selection (PR-6) and the
  getschedule path (PR-15) are both gated on the exact-duplicate set.
- Data: every per-run tuple for these patterns records an observed-type set
  of size ≥2, and the implicated siblings co-occur in the same runs.

Worked example — A41 O3: the pattern appears in exactly **one** of the 84
runs, 2026-12-20T22:02:43Z (06:02 HKT, Monday 2026-12-21), with one
observation, observed types {1, 3}, and O1 implicated exactly once in that
same run (outside-window) and in no other run. So the case exists only
because, in that scan, KMB announced an identical ETA at an identical stop
under both A41 outbound type 1 and type 3. A41 O3's own announcements alone
(49 ETA observations in the getschedule capture assessment) never raise a
case. Two things the weekly tuples cannot show are the event's exact ETA
timestamp and stop (those are in the per-run artifact): in particular, since
the gap tally is 0, the event was not (origin stop, `seq = 1`, ETA within
±180 s of the fixed 07:05 MF entry), even though the 06:02 scan time makes a
~07:05 departure plausible.

The same signature holds for the other small patterns: 270 O2 in 7 runs, all
at 16:02 UTC (00:02 HKT), 2 observations each with O1 implicated twice in the
same run; 30 I2 and 34 I2 each in the seven 22:02 UTC (06:02 HKT) runs, 1
observation with O1 implicated once; 23 O2 in one 22:02 UTC run, 6 with O1;
B9 O2/O3 in three runs, 1 each with all of {1, 2, 3} implicated. 273A and 78A
show larger multi-pattern announcement sets per run (including one 273A run
where only types 3/4 were announced — still a duplication, between the two
unmapped patterns themselves).

### Why the ten non-dominant C3 cases are not resolved

For every case the ladder runs the same way: native matching leaves ≥2
candidates (one per announced service type), so Step 3 cannot fire; the
monitor has no local-follow context (Step 4); in the GTFS step the C3 pattern
is `unmapped` and excluded by PR-14 without blocking, so the outcome is
decided entirely by the mapped siblings; and the getschedule step either has
no profile to test or fails its origin-only test. Step 10 (`ambiguous`) is
the only remaining outcome. Which GTFS failure applies differs by group:

| Cases | GTFS step outcome | Getschedule step outcome |
| --- | --- | --- |
| 270 O2, 30 I2, 34 I2, 23 O2, B9 O2/O3, A41 O3 | 0 supported: the mapped peer (type 1; plus type 3 for B9) is outside-window on 100% of sightings, and the C3 pattern is unmapped, so there is no supported candidate to recommend | Where a profile exists (270: fixed 05:30; 30: MF 07:15; 23: MF 06:00; A41: MF 07:05) it only fires at its own origin stop, `seq = 1`, within ±180 s — the duplicated events are at shared downstream stops (A41's origin is shared with O1, so its single event must not have been origin-at-07:05±3 min; the exact stop/ETA is not in the weekly tuples). 34 I2 and B9 have no profile at all |
| 273A O3/O4 | Time-dependent: in daytime scans O1/O2 are both outside-window (0 supported); in 06:00 HKT scans O1/O2 are both supported (overlap). In the 2026-12-21 16:02 UTC run only types 3/4 were announced, so after excluding both unmapped candidates no mapped candidate remains and no GTFS evidence is returned at all | O4's single fixed daily 05:40 origin entry cannot fire for downstream/midnight events; O3 has no profile |
| 78A O4 | Overlap: O1/O3/O5/O6 produce ≥2 supported candidates in all 140 events (O1 is supported in all of its 419), so PR-6 forbids a pick regardless of O4 | No profile (`empty`) — and a gap fit could not override a GTFS overlap in any case, since the gap path only runs when GTFS made no recommendation and requires the candidate not to be GTFS-outside |

Nothing in the rules permits falling back to “type 1 by default”, majority
vote across scans, or treating a gap miss / missing profile as evidence of
inactivity (PR-6, PR-11, PR-14, PR-15): a must-not-guess design. The same
Step-10 outcome explains the four dominant-candidate patterns (272A O1/O4,
5C I2, 11 I2): their mapped peers are likewise outside-window on 100% of
sightings with zero supported in the group.

### Next actions per group

1. **Attachment-failure patterns (272A O1/O4, 5C I2, 11 I2):** re-run GTFS
   crosswalk discovery (`npm run gtfs:schedules`) on the current GTFS revision
   in an environment with KMB/GTFS access, and inspect the competing
   candidates recorded for the dominant mappings (e.g. 272A O1: GTFS route
   8134 via Chong San Road vs 1000575 via Science Park West). If a
   unique-sequence alignment now exists, the normal builder attaches it and a
   monitor rerun measures the effect (today's outside-window peers suggest
   outcomes could move either way). If it remains dominant-only, promotion
   needs a reviewed mapping decision recorded as a PR-14/PR-6 rule change with
   tests — not a hand edit to `routes.index.json`, which the routes build
   would strip. Keep the held 272A signatures unassigned meanwhile.
2. **Missing-profile patterns (`noSequenceMatch`):** same discovery rerun,
   with per-key alignment diagnostics (which calls exceed the 220 m/80 m
   limits, which non-pickup-only calls would need skipping, whether the GTFS
   candidate is a sibling pattern rather than this one). Fix catalogue stop
   sequences only via the normal `data:routes` rebuild from KMB route-stop
   data; do not relax distance thresholds on this evidence alone.
3. **Unbucketed absences (B9 O2/O3, A41 O3):** the rerun will bucket them
   (`noGtfsRoute` vs `noSequenceMatch`). B9's patterns end at calls 3/2 and
   A41 O3 has a single weekly observation — lowest priority; revisit only if
   the rerun shows a usable alignment.
4. **Artifact confirmation (all):** pull the per-run artifacts for the window
   (especially the 2026-12-21 16:02 UTC scan for 273A O types 3/4, and the
   00:02 UTC peak scans for 272A O) to confirm stop/`seq` distribution and the
   getschedule origin share, before scoping any resolver or builder change.

Definition of done for this slice is met on the committed-data evidence:
every C3 pattern is classified as attachment failure, missing profile, or
missing profile with unrecorded bucket, and its blocked-fit shape (0-supported,
overlap, mixed, or no mapped candidate) is identified. The artifact
confirmation in item 4 remains outstanding due to sandbox network limits.

## Pending rule changes

### PRC-D1 — Promote dominant-candidate profiles to runtime attachment

- **Status: implemented 2026-12-23** (builder eligibility widened via
  `runtimeKmbGtfsSchedulePatterns`; the five dominant profiles attached in
  `data/routes.index.json`; builder/web tests updated; rulebook Step 6 eligibility
  updated). **Validation gates outstanding** (not runnable in the implementation
  sandbox): regenerate discovery on the current GTFS revision and confirm the same
  five dominant mappings; paired monitor scans with/without the attachments. If a
  gate fails, revert this item alone (see Prerequisites below).
- **Proposal:** widen KMB runtime GTFS attachment eligibility from
  `unique-sequence` only to also include `dominant-candidate` crosswalks
  (keeping the basis recorded as dominant in the artifact, as Citybus already
  does), so the five affected patterns (272A O1/O4, 5C I2, 11 I2, 285A I2)
  carry their GTFS profiles in `routes.index.json` and are evaluated instead
  of reported `unmapped` in exact-duplicate events.
- **Prerequisites:** (1) regenerate crosswalk discovery on the current GTFS
  revision — the preserved profiles are at revision 2026-11-18 and fresh
  discovery may no longer emit the same dominant mappings; (2) paired monitor
  scans (morning and evening peak, catalogue with/without the five
  attachments) showing newly resolved vs newly overlapped vs sibling-flipped
  events; (3) recorded decision on the stale-profile question if discovery no
  longer emits a mapping that exists only as a legacy-preserved record.
- **Decision criteria:** adopt only if paired scans confirm unique fits on
  the affected duplicated events without sibling flips beyond the window joins
  already identified; if the joins swallow the gains, keep unique-only
  attachment and close this item as rejected with the scan evidence attached.
- **As implemented:** the builder gained `runtimeKmbGtfsSchedulePatterns`
  (`unique-sequence` + `dominant-candidate`; `uniqueGtfsSchedulePatterns` kept as
  the strict filter), used at the `scripts/build-stop-index.mts` call site; its
  tests (`scripts/test/kmb-gtfs-schedules.test.mts`,
  `apps/web/test/gtfs-pattern-evidence.test.ts`) and the runtime-eligibility
  wording in `docs/gtfs-pattern-evidence.md` were updated together. The Step 6
  profileless exception itself does not change: `unmapped` still means “no
  runtime-eligible profile attached”.

### PRC-G1 — Include getschedule evidence inside PR-6, GTFS takes priority

- **Status: implemented 2026-12-23 as the narrow tightening only** (Step 9 GTFS
  priority in `departureResolution.ts` + core tests + rulebook Step 9/matrix).
  Pooling into the GTFS unique fit remains **rejected** (see Recommendation).
  **Validation gate outstanding:** paired-scan measurement of removed gap
  resolutions (expected: a small number become `ambiguous`; no new resolutions).
- **Proposal as received:** let PR-6's unique-fit decision also use getschedule
  evidence, with GTFS evidence taking priority.
- **What already exists:** PR-15 is exactly a sequential version of this.
  When GTFS makes no recommendation, `kmbScheduleEvidenceOf` runs: a candidate
  with a positive getschedule fit at its origin is `supported` for gap
  purposes unless GTFS ruled that same candidate `outside-window`, and exactly
  one such candidate resolves the event (`kmb-getschedule`), even if other
  record-backed candidates remain unresolved/unmapped and even if a mapped
  candidate was `not-applicable`. GTFS already has priority in the one place
  implemented today — a GTFS `outside-window` verdict vetoes a gap fit for
  that candidate — but a GTFS-`supported` *peer* does not veto a different
  candidate's unique gap fit.
- **Coverage reality:** only 76 patterns carry gap profiles (354 entries:
  95 fixed, 259 window; 75 of 76 `coverageComplete`), and only 12 of them are
  among this week's 482 unresolved patterns (272A O1, 5C I2, 11 I2, 98A O1/O3,
  259X I1/I3, and five of the small C3 patterns). The evaluator can only fire
  at the profile's exact origin stop, `seq = 1` (`kmbScheduleEvidence.ts`);
  getschedule captures origin timetables, not intermediate stop times, so
  there is no downstream evidence to pool.
- **Truth-table comparison** (GTFS fit × gap fit, per candidate):

| Situation | Current PR-6 then PR-15 | Pooled into PR-6, GTFS priority |
| --- | --- | --- |
| GTFS unique fit (1 supported, rest outside, complete) | GTFS resolves; gap never consulted | Same |
| GTFS overlap (≥2 supported), exactly one supported candidate also gap-fits at origin | Gap resolves (that candidate is not GTFS-outside) | Same if gap may tie-break GTFS-supported candidates; ambiguous if pooling requires all others outside |
| GTFS unique supported candidate blocked by a `not-applicable` peer, supported candidate gap-fits | Gap resolves | Ambiguous under strict pooling (completeness still fails) |
| GTFS supported candidate exists, but a *different* (unmapped/not-applicable) candidate uniquely gap-fits | Gap resolves to the gap candidate, overriding the GTFS-supported peer | GTFS priority would block this — the only behaviour change that *removes* resolutions |
| GTFS all-outside, one candidate gap-fits | No resolution: GTFS-outside vetoes the gap fit | Same |
| GTFS no evaluable candidate (all unmapped/not-applicable), one candidate gap-fits | Gap resolves | Same |
| Treating a gap *miss* as `outside-window` for record-backed candidates | Not done (PR-15 is positive-only by design) | Would restore “completeness” in some `not-applicable` cases, but a miss at the origin stop says nothing about a downstream duplicated ETA; rejected below |

- **Expected effect on this week's cases:** none new. The ten non-dominant C3
  patterns' five attached profiles are single fixed origin times and their
  duplicated events are at downstream shared stops, so the origin test never
  fires under either ordering. The same applies to 98A O1/O3 (C4, rich
  all-day origin windows, gap-supported 0 across 4,194 sightings each):
  duplicated events are evidently never at a shared origin stop, otherwise
  PR-15 would already have resolved the daytime ones. Pooling cannot create
  evidence at stops where getschedule has none.
- **Recommendation:** do not merge PR-15 into PR-6. Pooling is either a no-op
  or a regression (it loses the overlap tie-break and the
  not-applicable-blocker rescue that PR-15 deliberately provides), and the
  only variant that adds resolutions — counting gap misses as outside-window
  evidence — contradicts the positive-only design and would manufacture
  negative evidence from an origin-only, gap-fill dataset. The real levers are
  data coverage (more gap profiles, if the builder's review admits them) and
  evaluator scope (intermediate-stop getschedule times do not exist in the
  captured data), not precedence.
- **Optional narrow tightening — IMPLEMENTED 2026-12-23:** PR-15 (now Step 9) was
  amended so a gap fit on candidate X cannot override a *different*
  GTFS-`supported` candidate Y (gap may tie-break among GTFS-supported
  candidates, or decide only when GTFS has no supported candidate and X is not
  GTFS-outside). Expected effect: a small number of current gap resolutions become
  ambiguous instead; no new resolutions. Paired-scan measurement of the removed
  resolutions remains outstanding (see Status).
- **As implemented:** Step 9 text, the situation→action matrix, code
  (`kmbScheduleEvidenceOf`) and pinned tests changed together, per
  `docs/gtfs-pattern-evidence.md`.

**Rulebook integration (2026-12-23, documentation only — no behaviour, code or test change):**
the normative rules in `docs/gtfs-pattern-evidence.md` have been consolidated into a single
integrated decision procedure (Steps 1–10, each condition self-contained), a
situation → action matrix, a stop-board suppression gate, a PR provenance index (IDs retained
for citation in code/tests), forbidden inferences, and the pending-changes list above marked
“not in effect”. `docs/logic-spec.md` §5.5b and the stop-board section of the rulebook now
point to that procedure instead of restating it. When PRC-D1 or PRC-G1 is implemented later,
the change must amend the integrated steps named in each item (PRC-D1 → glossary runtime
eligibility + Step 6 `unmapped` definition; PRC-G1 optional tightening → Step 9 precedence +
its matrix row), the matrix, the owning code and the pinned tests together — and update the
status entries here and in the rulebook in the same change.

**Implementation update (2026-12-23, later same day):** both items were implemented as
recorded above (PRC-D1 attachment widening; PRC-G1 narrow Step 9 tightening, pooling rejected),
and the historical `PR-n` labels were retired from the rulebook, code comments and live docs —
Steps 1–10 are now the only rule identifiers (former PR-6/PR-14/PR-15 uses in this dated record
map to Steps 5–8 / 6 / 9). Outstanding validation gates (fresh GTFS discovery regeneration,
paired scans) are recorded per item and in the rulebook's implemented-changes section; they
were not runnable in the implementation sandbox.

## Evaluation: promoting dominant-candidate profiles to runtime attachment

**Status: implemented 2026-12-23 (PRC-D1 above) — evaluation below retained as the rationale; validation gates outstanding.**

Question: what happens if a `dominant-candidate` crosswalk is treated as the
unique candidate — i.e. its profile becomes runtime-eligible like a
`unique-sequence` profile?

Mechanically this is an attachment-eligibility change, not a resolver change.
`scripts/build-stop-index.mts` attaches only `uniqueGtfsSchedulePatterns`
(unique-sequence basis) to `routes.index.json`; `gtfs:schedules` itself
already writes dominant profiles into the catalogue, and the next
`data:routes` build strips them again. Citybus already has the precedent:
`runtimeCtbGtfsSchedulePatterns` admits unique, dominant and
equivalent-sequence bases. The honest implementation keeps the
`dominant-candidate` basis in the artifact and widens KMB runtime eligibility
to match, rather than relabelling the basis.

### Scope: five patterns, four with weekly sightings

| Pattern | Chosen GTFS route | Competing candidate | Dominance evidence |
| --- | --- | --- | --- |
| 272A O1 | 8134 via Chong San Road (18 calls) | 1000575 via Science Park West (18) | chosen wins on name matches 18>16, avg distance 16.6<28.4 m, max 54.5<142.7 m; no skipped calls either side |
| 272A O4 | 1000575 via Science Park West (18) | 8134 via Chong San Road (18) | chosen wins 18>17, 19.2<29.0 m, 54.5<128.3 m |
| 5C I2 | 8551 (28) | 1251, the outbound route, reversed (29) | chosen wins 28>27 name matches, 0<1 skipped, 18.1<24.9 m, 54<215.9 m |
| 11 I2 | 1000707 special departure (27) | 1000706, the outbound route, reversed (28) | chosen wins 26>25, 0<1 skipped, 24<29.8 m, 56.9<187.9 m |
| 285A I2 | 1000421 terminate-at-estate (4) | 1000420 circular evening (5) | chosen wins on 1 fewer skipped call, equal distances |

That is 5 of 1,604 catalogue KMB patterns. 285A I2 has no sightings in this
weekly window, so its expected effect this week is nil. The profiles are
legacy-preserved records at GTFS revision 2026-11-18; a promotion must first
regenerate discovery on the current revision (fresh discovery may no longer
emit dominant records, in which case carrying the legacy profiles forward
needs an explicit decision, not a silent default).

### Expected effect by group

**272A outbound (types 1/4): likely the large win.** The two dominant profiles
are complementary, not duplicates. Type 1 (route 8134) runs MF 06:00–09:45 and
17:00–18:45, Saturday the same; type 4 (route 1000575) runs MF
10:00–16:45, 19:00–00:20 and the only Sunday service. Their windows tile the
service day with only ~9-minute gaps at the joins (09:45–10:00, 18:45–19:00,
before ±180 s tolerance) and a few minutes of envelope overlap at intermediate
calls. Types 2/3 are outside-window on 100% of their current sightings, so at
most duplicated events exactly one of types 1/4 would be supported and
everything else outside — a unique fit resolving the event at ladder Step 8.
The assignments are corroborated independently: type 1's getschedule windows
(MF 06:00–09:45, 17:00–18:45; Saturday identical) match GTFS route 8134's
windows exactly, and the two KMB patterns differ only at calls 5–6, precisely
where the two GTFS routes diverge. Sightings occur in every daytime/evening
scan (~330–350 per scan, 3,320 events by the per-run lower bound), so most
272A sightings would be expected to resolve, apart from the join gaps, the
few minutes of envelope overlap at intermediate calls, and any call where a
profile judged `not-applicable`.

**5C inbound type 2 and 11 inbound type 2: likely majority resolution.** Both
dominant profiles are weekday-morning patterns (5C: MF 06:00–09:00; 11: MF
06:00–08:55) whose type-1 siblings' weekday windows start at 09:00. Their
sightings concentrate in the 06:00 and 08:00 HKT scans (551/555 and 499/503).
On weekday mornings the type-2 profile would be supported while type 1 is
outside, giving a unique fit; on Saturdays type 2 has no service while type 1
runs from 06:00, also a unique fit the other way. The overlap risk is bounded
to the join: at the origin, type 1 starts being supported at 08:57
(09:00 − 180 s) while type 2 remains supported until ~09:03; at intermediate
calls type 2's route envelope extends about an hour past its last window
(journey duration 53 min), so late-morning intermediate sightings can overlap
instead. Expect most, not all, of the 555/503 sightings to resolve.

**285A inbound type 2:** fixed-trip profile, 4 calls, zero sightings this
week. No measurable effect either way.

### Quantified bounds (weekly window)

- Unmapped mentions would fall by up to **7,561 of 8,156 (92.7%)** regardless
  of resolution, as the four patterns move from `unmapped` to
  supported/outside/not-applicable tallies. The residual C3 tail would be
  595 mentions (273A, 78A, 270, 30, 34, 23, B9, A41).
- Sightings involving at least one dominant pattern: **~4,378 by per-run lower
  bound** (272A types 1/4 union ≥3,320; 5C 555; 11 503), at most 7,561 by
  summation — i.e. 6.8% and at most 11.8% of the 63,921 unresolved sightings.
  If the window analysis above holds, most of the lower-bound sightings
  resolve, taking the unresolved total down by roughly 5–10% and removing
  their sibling mentions as well (272A types 2/3 mentions in resolved events,
  5C/11 type-1 mentions), for an overall pattern-mention reduction on the
  order of 10%.
- The 482-pattern count would probably not fall much: gap minutes, envelope
  overlaps and Saturdays/Sundays edges keep at least some sightings per
  pattern unresolved.
- No effect on single-service-type ETAs (native-first, PR-4), on the
  noSequenceMatch patterns, or on any pattern whose crosswalk was not
  dominant. In non-duplicate multi-candidate cases the profiles would add
  evidence but cannot select (PR-6 gate), so no behaviour change there.

### Risks and how they are bounded

- **Wrong candidate chosen:** dominance is Pareto over name matches, skipped
  calls and distances, but both alignments passed the absolute thresholds, so
  the loser is a real alignment, not noise. The worst case is a supported/
  outside flip near window edges, selecting the wrong sibling pattern for a
  duplicated ETA in the app board/follow flow. It cannot create a
  vehicle-identity claim (none is made), and it is bounded to duplicated
  events on five patterns. For 272A the symmetric assignments (each type
  matched to a different one of the same two GTFS routes, each dominating the
  other) plus the getschedule corroboration make a swap unlikely; for 5C/11
  the competing candidate is the reversed outbound route, which the ordered
  alignment already penalises.
- **`not-applicable` blocking:** if a promoted profile cannot judge some
  calls (stop mismatch at calls 5–6-type divergences), those events stay
  ambiguous — fail-safe, same outcome as today. All five profiles matched
  every KMB call in the crosswalk, so this should be rare.
- **Staleness:** legacy-preserved profiles are at the 2026-11-18 revision.
  Regenerate discovery first; if the current revision no longer produces
  these dominant mappings, do not promote the stale copies without a fresh
  alignment check.
- **Audit honesty:** keep the basis recorded as `dominant-candidate` in the
  artifact (as Citybus does) so future readers can see these were not unique
  alignments. Tests that pin unique-only KMB attachment
  (`scripts/test/kmb-gtfs-schedules.test.mts`) must be updated deliberately,
  with the docs' runtime-eligibility wording.

### Measurement plan and recommendation

Do not promote on this aggregate analysis alone. Regenerate the crosswalk on
the current GTFS revision, then run paired monitor scans (same crawl window,
catalogue with and without the five attachments) at a morning peak and an
evening peak, and count: events resolved that were unresolved, events moving
to overlap, and any event whose recommended pattern changes between the two
dominant siblings. Expected outcome if the analysis holds: most 272A and
morning 5C/11 sightings resolve, C3 mentions fall by ~93%, and the residual
unresolved set is dominated by the existing C1 overlap and C2 all-outside
categories. If paired scans show the tiled windows do not produce unique fits
(e.g. envelope overlaps swallow the joins), the change is still harmless —
worst case the patterns move from `unmapped` to `outside-window`/overlap
tallies with identical unresolved outcomes — but it should then not be sold
as a resolution improvement.

## Limits of this snapshot

- Resolved duplicates and single-service-type ETAs are excluded, so this is the
  resolver's residual tail, not its overall duplicate-resolution rate.
- An unresolved duplicated ETA is a diagnostic observation: it is not proof
  that the copied rows describe one physical bus, or that the app resolver
  changed.
- Evidence basis (origin/terminal/stop window vs route envelope) is not present
  in the weekly tuples; it is in the per-run artifacts. Category C1 in
  particular should be split by basis before any GTFS-evidence work is scoped.
