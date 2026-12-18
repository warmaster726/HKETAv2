# GTFS as supporting pattern evidence

**Role:** maintained explanation of pattern-resolution behavior and schedule evidence. The
resolver implementation and tests are authoritative; numeric profile counts, exact feed dates,
and worked coverage totals below are source-revision snapshots. See the
[documentation index](README.md), [logic specification](logic-spec.md), and
[data-sources guide](data-sources.md).

## Resolution rules (normative)

This section is the canonical statement of the pattern-resolution rules. The IDs are stable: cite
`PR-n` from other pages, code comments, commit messages and issue reports instead of restating a
rule, so there is one definition to change. Each rule names the code that enforces it and a test
that pins it; a behavioral change must update the rule, the code and the test together.

Implementation: `packages/core/src/departureResolution.ts` (selection), `packages/core/src/gtfsSchedule.ts`
(official GTFS evidence), `packages/core/src/kmbScheduleEvidence.ts` (positive-only KMB gap evidence),
`apps/web/src/data/lines.ts` (stop-board copy reconciliation).

### Glossary

| Term | Meaning |
|---|---|
| **native evidence** | The operator's own published data: route, direction, `service_type`/variant, stop ID, call sequence, destination text |
| **candidate** | A catalogue `RouteEntry` that survives the native stop/sequence filter for an observation (`entriesAtCall`) |
| **canonical line** | `resolutionLineKey(service)`: a published joint boarding key when one exists, otherwise `operator:route:direction`, with LWB folded into KMB |
| **evaluable** | A candidate whose schedule evidence yields `supported` or `outside-window`. `not-applicable` means *not* evaluable |
| **complete** | Every candidate being compared is evaluable; for the narrow profileless-KMB exception, see PR-14 |
| **no-record KMB candidate** | A KMB candidate with neither a runtime-eligible GTFS profile nor a KMB `getschedule` profile. It is omitted from schedule comparison only and remains in the native `candidates`; missing records do not imply inactivity |
| **basis** | Strength of the evidence at the observed call: `origin-window` > `terminal-window` > `stop-window` > `route-envelope` |

Runtime eligibility is attachment-based: a standalone or legacy GTFS artifact record without a
runtime catalogue attachment is not promoted to resolver evidence. Likewise,
`kmbScheduleStatus: 'empty'` or `'timed-data-present'` alone is assessment metadata, not a
positive getschedule profile or a positive fit for an event.

### Decision ladder

Evaluate in order and stop at the first matching step. Steps 2 through 4 exit *before* any
schedule is read: native evidence stays authoritative, and an exact origin-confirmed follow
context may carry its pattern only to the same downstream stop, call, and published ETA.

| # | Condition | Outcome | Rules |
|---:|---|---|---|
| 1 | Build candidates from native evidence for every observation | — | PR-1 |
| 2 | Some observation has no candidates, **or** candidates span more than one canonical line | `status: 'unknown'`; GTFS not consulted | PR-3, PR-5 |
| 3 | Exactly one candidate and all observations agree on it | `status: 'resolved'`, `resolutionSource: 'native'`; GTFS not consulted | PR-1, PR-2 |
| 4 | A carried origin-confirmed local ID names one candidate and the observation has the exact same stop, pattern call, and published ETA | `status: 'resolved'`, `resolutionSource: 'local-follow'`; keep the ID and all native candidates | PR-13 |
| 5 | More than one candidate on one canonical line, set complete (except profileless KMB candidates under PR-14), with no exact local-follow match | GTFS evidence may be evaluated, but it may select only in the Citybus case or the exact duplicated-KMB-event case defined by PR-6; other KMB cases retain their native assignment | PR-3, PR-4, PR-6, PR-14 |
| 6 | Any candidate with an existing GTFS profile is `not-applicable` | No GTFS recommendation; retain unresolved native candidates (evidence may be omitted if none are evaluable) | PR-6, PR-11 |
| 7 | Exact KMB same-event copies across distinct service types include candidates without runtime GTFS, but all mapped candidates are evaluable; exactly one is `supported` and every other mapped candidate is `outside-window` | `status: 'resolved'`, `resolutionSource: 'td-gtfs'`; excluded candidates are reported as `unmapped` and retained in the native candidate list; no-record candidates are also omitted from getschedule comparison under PR-15 | PR-14, PR-15 |
| 8 | Citybus candidates, or exact KMB same-event copies across distinct service types; all candidates being compared are evaluable; exactly one `supported` and all others `outside-window` | `status: 'resolved'`, `resolutionSource: 'td-gtfs'`, `recommended` set, basis recorded | PR-6, PR-7, PR-14 |
| 9 | GTFS produces no recommendation for an exact KMB same-event copy set across distinct service types, and exactly one candidate has positive KMB `getschedule` gap support while not being excluded by GTFS | `status: 'resolved'`, `resolutionSource: 'kmb-getschedule'`; other record-backed candidates remain in `candidates` and are reported as `excludedByGtfs` or `unresolved`; no-record candidates remain in `candidates` but are omitted from the getschedule comparison | PR-15 |
| 10 | Any case not selected above (≥2 supported, 0 supported, all supported, a mapped candidate not applicable, or zero/multiple positive KMB gap fits) | `status: 'ambiguous'`, `recommended: null`, applicable evidence attached | PR-6, PR-11, PR-15 |

### Rules

| ID | Rule | Enforced by | Pinned by |
|---|---|---|---|
| **PR-1** | Native evidence MUST be resolved before any schedule is consulted: route, direction, `service_type`/variant, stop, sequence and published destination. | `resolveDeparture` computes `nativeEntry` before `gtfsEligible` | `operator-native unique matches outrank GTFS for KMB, LWB and CTB patterns` |
| **PR-2** | When native evidence yields exactly one candidate, that candidate MUST be used and GTFS MUST NOT be evaluated. A schedule MUST NOT veto or replace it, **even when the pattern's own window contradicts the ETA**. | `gtfsEligible` is false when `nativeEntry` exists, so `gtfsEvidence` stays `undefined` | `a unique operator pattern bypasses GTFS even when its own window does not match`; `follows the Citybus-native pattern when its exact call is decisive, even if GTFS says outside-window` |
| **PR-3** | GTFS MAY be consulted only when native evidence left no unique entry, the candidate set is complete (subject to the narrow profileless-KMB exception in PR-14), there are at least two candidates, and all observations share one canonical line. | the four conjuncts of `gtfsEligible` | `GTFS never compares ambiguities from different lines as if they were pattern alternatives` |
| **PR-4** | Citybus schedule fallback MUST NOT require duplicate ETA rows: one ETA observation with two or more CTB candidates can be eligible. KMB is narrower: schedule-based selection requires one exact same-event ETA copied under at least two distinct KMB `service_type`s (PR-6). A KMB ETA advertised under only one `service_type` MUST retain that native pattern assignment; GTFS, getschedule, origin heuristics, and line-follow matching MUST NOT reclassify it. | Citybus's single-observation candidate path; KMB's `isKmbDuplicateServiceTypeSet` gate and `gtfsEntry`/`kmbScheduleEvidence` guards | `a Citybus GTFS fit can disambiguate same-stop ETA candidates without proving a live bus identity`; `operator-native unique matches outrank GTFS for KMB, LWB and CTB patterns` |
| **PR-5** | Only observations on one canonical line MAY be compared as pattern alternatives. A verified joint boarding key makes jointly operated KMB/LWB/CTB bounds comparable; unrelated routes, bounds or operators MUST NOT be compared. | `resolutionLineKey`, `jointBoardingKey`, `observationsShareLine` | `a same-line joint KMB/CTB ambiguity may use GTFS across reversed native bounds`; `unrelated KMB and LWB observations cannot become one native pattern by catalogue normalization` |
| **PR-6** | For Citybus pattern ambiguity, and for KMB exact same-event ETA copies advertised under at least two distinct `service_type`s, official GTFS evidence MAY resolve the pattern only when every candidate being compared is evaluable and **exactly one** is `supported` while every other compared candidate is `outside-window`. The KMB case requires one operator, route, direction, stop, exact ETA and state; it applies to both live and scheduled ETAs. A KMB ETA advertised under only one `service_type` is not eligible for schedule-based reassignment: keep KMB's native pattern. Overlapping fits, all-outside fits, multiple supported candidates or any mapped-but-not-applicable candidate MUST remain unresolved by GTFS. Other KMB/LWB cases retain native-first behavior. Profileless KMB candidates are handled by PR-14 in the GTFS comparison. The separate positive-only KMB `getschedule` path is PR-15 and does not relax these GTFS conditions. | `recommended` requires one supported and all other compared candidates outside; the KMB gate additionally verifies exact duplicate event identity and distinct service types | `a unique Citybus schedule fit resolves a shared native pattern`; `a unique GTFS fit resolves an exact KMB duplicate-type ETA; KMB overlap and incomplete evidence remain unresolved` |
| **PR-7** | Evidence strength MUST be recorded and MUST NOT be flattened. `origin-window` > `terminal-window` > `stop-window` > `route-envelope`. A unique `route-envelope` fit MAY resolve an eligible Citybus or KMB duplicate-type pattern under PR-6, but is lower-precision feasibility evidence, **not proof of which vehicle generated the ETA**. Relative time tolerance is 25% of the matched pattern's scheduled journey duration on each window edge. | `basis` and journey-fraction tolerance in `evaluateGtfsScheduleEvidence` | `a unique intermediate-envelope fit resolves a shared Citybus or eligible KMB pattern; overlapping envelopes remain ambiguous` |
| **PR-8** | A schedule selection MUST NOT erase native data. `candidates` retains every native candidate, `resolutionSource` records which layer answered, and `gtfsEvidence.basis` or `kmbScheduleEvidence.basis` records how strong that answer was. | `candidates: all` plus the `resolutionSource`/`gtfsEvidence`/`kmbScheduleEvidence` spread | `a unique GTFS fit resolves a duplicate pattern while preserving all native candidates`; `renders a GTFS-resolved copied prediction without a chooser and preserves variant/final-call labels`; `KMB unique positive gap evidence is decisive even when a record-backed peer remains unresolved` |
| **PR-9** | An ETA outside every published window MUST be retained and shown. It MUST NOT be discarded, and being out of window is not by itself evidence that a pattern is wrong. | suppression is gated on exactly one supported candidate; a suppressed copy still renders as **No prediction** | `does not let a service filter resolve copied departures by hiding their other candidate` |
| **PR-10** | Per-call times MUST NOT be invented. At an intermediate call the evidence is either a mapped complete `stop_times` window or the whole-trip envelope between scheduled origin departure and terminal arrival; a duration MUST NOT be interpolated to a specific call. | unmapped or mismatched `calls` → `not-applicable`; the envelope branch states it proves feasibility only | `intermediate calls use a mapped whole-trip envelope; the terminal uses its exact GTFS offset`; `ETAs are interpreted in Hong Kong local time and only the exact mapped origin call is eligible` |
| **PR-11** | `not-applicable` and `outside-window` MUST be kept distinct. An existing profile with an unmapped call, mismatched stop namespace, or missing duration evidence required by the evaluator is `not-applicable`; it MUST NOT be treated as outside-window or count toward a unique GTFS recommendation. Preserve the native ambiguity for the GTFS decision. A candidate with no runtime-eligible profile in the exact KMB duplicate-event case is instead marked `unmapped` for the GTFS comparison and handled there by PR-14; this is not evidence that the route is inactive or absent. If GTFS makes no selection, the separate KMB gap path may still resolve under PR-15. A service that simply **does not run that day** is still evaluable and yields `outside-window`, because calendar coverage is recorded before the day test. | the incomplete-service guard returns early; `covered` is set from the calendar range before `serviceRunsOn`; tolerance cannot be derived without duration; resolver distinguishes `unmapped` from a mapped but non-applicable profile | `Sunday and public-holiday exceptions use the GTFS service calendar, not weekday guesses`; `exception-only calendars do not claim coverage on dates between their exceptions`; `terminal tolerance and missing duration remain explicit` |
| **PR-12** | Stop-board copy suppression is **stricter** than ordinary fallback. It requires one observation per distinct native pattern, evaluable evidence for every one, exactly one supported with the others outside range, and the canonical resolver reaching the same unique `td-gtfs` fit independently. | the group gates in `lines.ts`: missing native pattern key, `byPattern.size < 2`, repeated rows, `fit === null`, `supported.length !== 1`, and the `groupResolution.resolutionSource !== "td-gtfs"` checks | `keeps a shared Citybus call unfollowable when origin schedule windows overlap`; `80 resolves a copied origin ETA only when the verified GTFS windows uniquely support one pattern` |
| **PR-13** | An app-local departure ID minted only at the confirmed first call MAY carry that already selected pattern to a later stop-board observation only when the native candidate includes the same exact pattern and the stop, call ordinal/sequence, and published ETA match exactly. It MUST NOT resolve a nearby ETA, a different call, or an event with no candidate for that pattern. It carries a prior decision; it is not a general KMB pattern classifier and MUST NOT reclassify a KMB ETA advertised under only one `service_type`. The ID represents the app's tracked departure context, not a physical bus or GTFS `trip_id` and not a real-time claim: a scheduled-only departure (a KMB “Scheduled Bus” row, an NLB timetable row or a scheduled remark) is eligible on exactly the same terms, and without a matching origin-confirmed context, retain ordinary ambiguity. | `FollowedDepartureContext`, `followedEntryFor`, RouteView's matched-call context handoff, and `resolveDeparture`'s local-follow precedence before GTFS | `an origin-confirmed local departure ID resolves its exact fixed-time event at a mid-stop` (covers both `live` and `scheduled` observations); `carries an origin-confirmed local departure ID into an exact matched mid-stop context`; `uses the origin-confirmed context in the stop-board pattern resolver for the exact mid-stop event`; `uses the origin-confirmed context in the stop-board pattern resolver for the exact scheduled mid-stop event`; `preserves an origin-confirmed local ID when following the same scheduled event from a mid-stop board` |
| **PR-14** | For an exact KMB same-event ETA copied across distinct `service_type`s (PR-6), candidates with **no runtime-eligible GTFS profile** MAY be excluded from the GTFS comparison. A candidate with neither such a profile nor a KMB `getschedule` profile is a **no-record** candidate: it MUST be omitted from schedule comparison, reported as `unmapped` for GTFS when GTFS evidence is returned, and retained in `candidates`. At least one mapped candidate must remain, every mapped candidate must be evaluable, and exactly one must be `supported` while all other mapped candidates are `outside-window`. Excluded candidates MUST remain in `candidates`; their missing profiles do not mean no service, and the result selects only among mapped candidates. A candidate with a profile that evaluates `not-applicable` is not excluded. A candidate with a getschedule profile is not a no-record candidate merely because that profile misses this event; PR-15 keeps that gap miss unresolved rather than treating it as negative evidence. This rule does not apply to Citybus, non-duplicate KMB ETAs, LWB-only ambiguity, or duplicate-event groups that fail the exact identity gate. | `gtfsEvidenceOf` marks candidates without runtime GTFS as `unmapped` only for `isKmbDuplicateServiceTypeSet`; `kmbScheduleEvidenceOf` omits no-record candidates from `unresolved`; recommendation requires complete evaluable evidence for all remaining mapped candidates | `an exact KMB duplicate resolves among mapped GTFS candidates while retaining no-record candidates`; `KMB unique positive gap evidence ignores a no-record peer only in schedule comparison`; `a mapped but non-applicable KMB candidate still blocks resolution` |
| **PR-15** | For an exact KMB same-event ETA copied across distinct `service_type`s, if native, local-follow and GTFS evidence produce no selection, positive-only KMB `getschedule` gap evidence MAY supply it. When `kmbScheduleEvidence.supported` contains exactly one candidate, that candidate MUST be selected even if other record-backed candidates remain `unresolved` or `unmapped`; those peers need not be outside a GTFS window and MUST remain in `candidates`. A candidate with neither runtime GTFS nor a getschedule profile is a no-record candidate: it MUST be omitted from this comparison and from `unresolved`, while remaining in `candidates`. A candidate with a getschedule profile that misses the event remains `unresolved`; a gap miss MUST NOT exclude it or be treated as evidence of inactivity. Zero or multiple entries in `supported` MUST leave the result unresolved. `excludedByGtfs` records only candidates ruled out by their GTFS profile, not candidates that merely lack one. This rule does not apply to Citybus, LWB-only ambiguity, non-duplicate KMB ETAs, or a case already selected by native/local-follow/GTFS evidence. Gap support never identifies a physical vehicle. | `resolveDeparture` consults `kmbScheduleEvidenceOf` only after the earlier selection paths return no entry and `isKmbDuplicateServiceTypeSet` holds; `recommended` is the sole `supported` entry; no-record candidates are filtered from `unresolved` | `KMB unique positive gap evidence is decisive even when a record-backed peer remains unresolved`; `KMB unique positive gap evidence ignores a no-record peer only in schedule comparison`; `multiple positive KMB gap fits remain ambiguous`; `no positive KMB gap fit remains ambiguous`; `runtime unresolved monitoring excludes a duplicate resolved by elevated KMB gap evidence` |

### Forbidden inferences

An agent or contributor MUST NOT reason in any of these ways, however plausible the data looks:

- A printed route number, a matching timestamp, a nearby pole, or a similar destination alone is **not** pattern identity.
- A schedule-supported pattern resolution is **not** vehicle identity or a cross-company bus pairing. No basis, including `origin-window`, proves which bus generated an ETA.
- `unknown` is **not** `no service`, and an empty or blocked upstream response is **not** zero.
- Two or more supported candidates in one evidence source are **not** "pick the more common one". GTFS overlap means ambiguous (PR-6); multiple positive KMB gap fits also mean ambiguous (PR-15).
- A KMB `getschedule` gap miss is **not** evidence that the candidate is inactive; gap evidence is positive-only (PR-15).
- A schedule resolution MUST retain every native candidate and label the evidence basis; it never erases the source observations (PR-8).
- An audit count from a snapshot is **not** current behavior; check its source revision and rerun the named audit.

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

The committed `2026-11-18` Citybus artifact, `data/ctb-gtfs-schedules.json`, attaches schedule
profiles to exact `CTB:{route}:{bound}:{variant}` catalogue rows (743 attached patterns in the
committed artifact; inspect its `coverage` for the current counts). It tests the Citybus row's own ordered stop list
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
that overlap also produces no unique recommendation. A unique fit is recorded only when exactly
one compared candidate is supported and every other compared candidate is outside; the narrow
profileless-KMB exception in PR-14 excludes unmapped candidates from that comparison but retains
them in the result. No-record candidates are also omitted from getschedule comparison under
PR-15 without being removed from the native candidates. An out-of-window lone ETA is retained.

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
   native operator evidence first. A unique native pattern wins without GTFS evaluation. A complete
   same-line Citybus candidate set may be resolved by GTFS under PR-6, even when it contains just
   **one ETA observation**. The same unique-fit rule now applies to KMB only for an exact same-event
   ETA advertised under multiple distinct KMB `service_type`s; it applies to both live and
   scheduled rows. In this exact-copy case only, KMB candidates with no runtime-eligible GTFS
   profile are excluded from the timetable comparison and exposed as `gtfsEvidence.unmapped`;
   they remain in the native candidates and are not assumed to be inactive. A mapped candidate
   that evaluates `not-applicable` still blocks selection. Other KMB cases and LWB remain
   native-first without GTFS selection. Precise
   origin/terminal windows and complete exact intermediate stop-time windows are strongest; a
   route-envelope fit is weaker. No schedule fit proves live-vehicle identity or, by itself, that
   copied ETA rows describe one bus. Overlap, mapped-but-not-applicable candidates, and all-outside
   results leave the GTFS result unresolved; a profileless KMB candidate is handled by PR-14 in that
   comparison. For an exact KMB duplicate-service-type event, if native, local-follow and GTFS evidence make
   no selection, a unique positive KMB `getschedule` gap fit is decisive under PR-15 even when
   other record-backed candidates remain unresolved or unmapped. No-record candidates are omitted
   from that getschedule comparison but remain in the native candidates. A gap miss is not negative
   evidence; zero or multiple positive gap fits leave the event unresolved. An ETA outside a
   schedule range is retained.
2. **Reconcile exact copies across advertised patterns.** The web board groups same-line, same-feed
   reports by operator, route, direction, physical pole, exact ETA, state, data timestamp, and
   remark. It intentionally does not group on `seq`, `eta_seq`, destination, or arrival-only role:
   those can differ by pattern even when the feed republishes the same ETA record. KMB/LWB patterns
   use their native service type; CTB patterns use their native candidate identity and call
   sequence. Joint KMB/LWB/CTB feeds remain separate here because equal times from two operators
   can be different buses. A known jointly operated bound can still be compared by the core resolver
   when the alternatives are explicitly linked under the same canonical joint line.

   KMB's duplicate grouping preserves the distinct native `service_type` observations as
   alternatives. A complete unique fit can now select the pattern for that exact duplicate event,
   while retaining every observation. Two or more supported candidates are an overlap, not a
   resolution; all-outside results and mapped-but-not-applicable candidates remain unresolved.
   The exact KMB exception for profileless candidates is PR-14. The scheduled
   [KMB final unresolved-pattern monitor](kmb-gtfs-overlap-monitor.md) reports final unresolved duplicate events and includes GTFS overlap as one evidence category; it
   does not select a pattern itself or prove live-vehicle identity. Pattern selection and suppression
   of a copied display row remain separate decisions.

For example, the KMB 80 fixture has the same 09:56:15 ETA at World Wide Gardens as type 1 / call
13 and type 2 / call 7. If its verified schedule evidence supports one type and excludes the other,
that unique route-envelope fit can select the pattern for following, while still not proving which
physical bus produced the ETA. If only a native type-2 observation is present, its `service_type`
is unique native evidence: show **Special trip** and allow following without consulting GTFS.

The schedule coverage report names its source revision and reports no usable exact intermediate
bus stop times for that snapshot. Intermediate KMB fits therefore commonly rely on a wide whole-route
envelope: it may support schedule feasibility or rule out an impossible range, but it does not time
this stop or identify the live bus. A later refresh may add exact per-stop windows if the raw feed
and verified crosswalk support them. Check the committed schedule artifacts and their revision
metadata before treating any count or coverage statement as current.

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
