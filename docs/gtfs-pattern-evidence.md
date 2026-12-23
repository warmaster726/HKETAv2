# GTFS as supporting pattern evidence

**Role:** maintained explanation of pattern-resolution behavior and schedule evidence. The
resolver implementation and tests are authoritative; numeric profile counts, exact feed dates,
and worked coverage totals below are source-revision snapshots. See the
[documentation index](README.md), [logic specification](logic-spec.md), and
[data-sources guide](data-sources.md).

## Resolution rules (normative)

This section is the **single integrated statement** of pattern-resolution behaviour. Read the
[glossary](#glossary), then follow the [integrated decision procedure](#integrated-decision-procedure)
from the top: evaluate the steps in order and stop at the first matching step. Every condition
needed to choose an action is spelled out in the step itself, and the
[situation → action matrix](#situation--action-matrix) maps each recurring situation directly to
its outcome, so no situation requires composing two or more separate rules to decode what
happens. **Steps 1–10 are the only rule identifiers.** The historical `PR-n` labels have been
retired: citing them forced readers to compose separate rules — notably the former GTFS and
getschedule rules — to decode a single outcome. Cite the step (for example “Step 9”) in code
comments, tests and other pages instead (see the [implementation map](#implementation-map-by-step)).
A behavioral change must update this procedure, the owning code and the pinned tests together;
changes that are not yet in effect are listed separately and must not be implemented from this
section alone.

Implementation: `packages/core/src/departureResolution.ts` (selection), `packages/core/src/gtfsSchedule.ts`
(official GTFS evidence), `packages/core/src/kmbScheduleEvidence.ts` (positive-only KMB gap evidence),
`apps/web/src/data/lines.ts` (stop-board copy reconciliation).

### Glossary

| Term | Meaning |
| --- | --- |
| **native evidence** | The operator's own published data: route, direction, `service_type`/variant, stop ID, call sequence, destination text |
| **candidate** | A catalogue `RouteEntry` that survives the native stop/sequence filter for an observation (`entriesAtCall`) |
| **canonical line** | `resolutionLineKey(service)`: a published joint boarding key when one exists, otherwise `operator:route:direction`, with LWB folded into KMB |
| **compared candidate** | A candidate included in a schedule comparison at Steps 6–9. In an exact-duplicate KMB event, profileless candidates are not compared (Step 6); everywhere else every candidate is compared |
| **mapped candidate** | A compared candidate with a runtime-eligible GTFS profile attached |
| **evaluable** | A candidate whose GTFS fit is `supported` or `outside-window`. `not-applicable` means *not* evaluable |
| **complete** | Every compared candidate is evaluable; for the narrow profileless-KMB exception, see Step 7 |
| **no-record KMB candidate** | A KMB candidate with neither a runtime-eligible GTFS profile nor a KMB `getschedule` profile. It is omitted from schedule comparison only and remains in the native `candidates`; missing records do not imply inactivity |
| **gap-supported candidate** | A candidate with positive KMB `getschedule` proof at its origin (Step 9) that GTFS has not ruled `outside-window` |
| **basis** | Strength of the evidence at the observed call: `origin-window` > `terminal-window` > `stop-window` > `route-envelope` |

Runtime eligibility is attachment-based: a standalone GTFS artifact record without a runtime
catalogue attachment is not promoted to resolver evidence. For KMB, both `unique-sequence` and
`dominant-candidate` crosswalk records are runtime-eligible (the basis stays recorded in the
artifact; see [Implemented rule changes](#implemented-rule-changes-and-outstanding-validation)).
A dominant crosswalk is weaker *mapping* evidence, but once attached the profile is compared
like any other mapped profile at Step 6 — attachment alone never selects a pattern; Step 7
still requires a unique fit. Likewise, `kmbScheduleStatus: 'empty'` or `'timed-data-present'`
alone is assessment metadata, not a positive getschedule profile or a positive fit for an event.

### Integrated decision procedure

Evaluate in order and stop at the first matching step. Steps 2 through 4 exit *before* any
schedule is read: native evidence stays authoritative, and an exact origin-confirmed follow
context may carry its pattern only to the same downstream stop, call, and published ETA.
Schedule selection is available only at Steps 7 and 9, under the eligibility gate at Step 5.

| # | Condition (complete as written — no other rule is needed to act) | Action / outcome |
| --- | --- | --- |
| 1 | Build the candidate set: for every observation (the arrival plus any explicitly linked alternatives), take the catalogue entries matching its native evidence (operator, route/code, direction, `service_type`/variant, route ID where applicable) and keep those that survive the native stop/sequence filter (`entriesAtCall`, including its single-visit stop fallback); de-duplicate entries across observations, remembering which observations each candidate accounts for. Destination text narrows only Citybus candidates with genuinely different published endpoints. | Candidate set built; go to Step 2 |
| 2 | Some observation produced **no** candidates, **or** the observations do not all share one canonical line (comparing patterns across different lines/joint keys is never permitted) | `status: 'unknown'`; no schedule evidence is consulted; go to Step 10 output rules |
| 3 | Exactly one candidate remains and every observation agrees on it (native evidence unique — including a KMB ETA advertised under a single `service_type`) | `status: 'resolved'`, `resolutionSource: 'native'`; GTFS is not evaluated and cannot veto or replace this pattern, even if its window contradicts the ETA |
| 4 | No Step 3 winner, but a carried origin-confirmed local-follow context names one of the candidates and an observation matching that candidate has the exact same stop, pattern call and published ETA | `status: 'resolved'`, `resolutionSource: 'local-follow'`; keep the departure ID and all native candidates. A follow context never selects a different pattern, a nearby ETA or a different call, and a scheduled-only departure is eligible on the same terms as a live one |
| 5 | **Schedule eligibility gate.** None of Steps 2–4 fired, there is more than one candidate, and all observations share one canonical line. Schedule *selection* is then available only for: (a) Citybus candidates — one ETA observation is enough, no duplicate rows required; or (b) an **exact KMB duplicate event** — ≥2 observations, all KMB, same route and direction, same stop operator and stop ID, identical `etaIso`, identical state (`live` or `scheduled`), spanning ≥2 distinct `service_type`s. Every other case (single-service-type KMB, non-duplicate KMB/LWB ambiguity) keeps its native assignment with no schedule selection; go to Step 10 | Eligible: go to Step 6. Ineligible: Step 10 |
| 6 | **Score GTFS fits** (eligible cases only). For each candidate, evaluate its attached GTFS profile(s) against each observation assigned to it, at that observation's own stop/sequence: a call the profile cannot map, a stop-namespace mismatch, a missing sequence, or missing duration evidence yields `not-applicable` and is never counted as `outside-window`; a service that is calendar-covered but does not run that day yields `outside-window`. Candidate fit is `supported` only if *every* assigned observation is supported, `outside-window` only if every assigned observation is outside, otherwise `not-applicable`. Per-call times are never invented: an intermediate call uses a mapped complete `stop_times` window or the whole-trip origin-to-terminal envelope, never an interpolated duration. **Profileless exception (exact KMB duplicates only):** a KMB candidate with no runtime-eligible GTFS profile attached is scored `unmapped`, removed from the comparison, reported in `gtfsEvidence.unmapped` and retained in `candidates`; it does not block selection and implies nothing about activity. Record the evidence basis (the weakest basis among the candidate evaluations; `route-envelope` dominates) | If no candidate is `supported` or `outside-window`, GTFS evidence is omitted entirely; go to Step 9. Otherwise go to Step 7 |
| 7 | **GTFS selection.** At least one mapped candidate remains after Step 6 exclusions, no mapped candidate is `not-applicable`, exactly one compared candidate is `supported`, and every other compared candidate is `outside-window` | `status: 'resolved'`, `resolutionSource: 'td-gtfs'`, `recommended` = the supported candidate, basis recorded; unmapped/no-record candidates stay in `candidates` (and are also omitted from the Step 9 comparison) |
| 8 | **GTFS non-selection.** Any other evaluable outcome: ≥2 `supported` (overlap), 0 `supported` (all outside), all `supported`, or a mapped `not-applicable` candidate (Step 7 completeness failed). GTFS makes no recommendation; candidates and applicable evidence are retained | Go to Step 9 if the case is an exact KMB duplicate event; otherwise Step 10 |
| 9 | **Getschedule selection** (exact KMB duplicate events only, and only when Steps 3, 4 and 7 produced no selection). A candidate is *gap-supported* when: it carries a KMB `getschedule` profile, an observation assigned to it sits at that profile's exact origin stop with `seq = 1`, and the ETA clock (Asia/Hong_Kong, current or previous service date) falls inside a day-type entry for that date within the profile tolerance — **and** GTFS did not rule that same candidate `outside-window` (such candidates are reported `excludedByGtfs`). No-record candidates are omitted from this comparison and from the `unresolved` list but stay in `candidates`; a profiled candidate that misses stays `unresolved` and a miss is never negative evidence. **Precedence (GTFS priority):** the sole gap-supported candidate is selected only if GTFS supports no candidate, or supports that same candidate (tie-break among GTFS-supported candidates); a gap fit must **not** override a *different* GTFS-`supported` candidate. A GTFS-`not-applicable` peer does not by itself block selection (see [Implemented rule changes](#implemented-rule-changes-and-outstanding-validation)) | Exactly one gap-supported and not blocked by a different GTFS-`supported` candidate: `status: 'resolved'`, `resolutionSource: 'kmb-getschedule'`, other record-backed candidates retained as `excludedByGtfs`/`unresolved`. Zero, multiple, or blocked: go to Step 10 |
| 10 | **Fallback.** No step above selected a pattern (including ineligible schedules at Step 5, GTFS non-selection at Step 8 with no gap rescue, and zero/multiple gap fits at Step 9) | `status: 'ambiguous'` (or `unknown` from Step 2), `recommended: null`; all native candidates and applicable evidence are retained, and the ETA is retained and shown — being outside every window is not, by itself, grounds to discard it |

**Output contract (all outcomes).** A schedule selection must not erase native data: `candidates`
always retains every native candidate, `resolutionSource` records which step answered, and the
evidence `basis` records how strong that answer was (`origin-window` > `terminal-window` >
`stop-window` > `route-envelope`; a unique route-envelope fit is weaker feasibility evidence,
never proof of which vehicle generated the ETA). Relative time tolerance is 25% of the matched
pattern's scheduled journey duration on each window edge, as carried by the profile and
implemented in `evaluateGtfsScheduleEvidence` (see *What the GTFS actually times*).
Suppression of a copied display row on a stop board is a separate, stricter decision — see
[Stop-board copy suppression](#stop-board-copy-suppression-separate-gate) below.

### Situation → action matrix

One row per recurring situation; the step column is where the procedure above produces it.

| Situation | Action | Step |
| --- | --- | --- |
| Some observation matches no catalogue pattern, or linked observations span different canonical lines | `unknown`; schedules not consulted | 2 |
| KMB ETA announced under one `service_type` only (native pattern unique) | `resolved` / `native`; GTFS and getschedule never consulted or applied | 3, 5 |
| Origin-confirmed follow ID matches the exact downstream stop, call and ETA | `resolved` / `local-follow`, before any schedule | 4 |
| Citybus, several candidates, exactly one GTFS-`supported`, all others `outside-window`, none `not-applicable` | `resolved` / `td-gtfs` | 6–7 |
| KMB exact duplicate, exactly one mapped candidate `supported`, all other mapped candidates `outside-window` (profileless candidates may also be present and are reported `unmapped`) | `resolved` / `td-gtfs`; unmapped candidates retained, not excluded from `candidates` | 6–7 |
| KMB exact duplicate, ≥2 GTFS-`supported` (overlap) | GTFS makes no pick; a unique origin getschedule fit on one of the GTFS-`supported` candidates may tie-break at Step 9, otherwise `ambiguous` | 8–10 |
| KMB exact duplicate, 0 GTFS-`supported` (all mapped candidates `outside-window`) | `ambiguous`; a getschedule fit on a GTFS-outside candidate is vetoed and cannot rescue it | 8–10 |
| KMB exact duplicate, a mapped candidate is `not-applicable` | GTFS makes no pick; a unique origin getschedule fit may still resolve at Step 9 unless a different candidate is GTFS-`supported`, otherwise `ambiguous` | 8–10 |
| KMB exact duplicate, no mapped/evaluable candidate at all (e.g. only profileless patterns were announced) | No GTFS evidence is returned; a unique origin getschedule fit may still resolve at Step 9, otherwise `ambiguous` | 6, 9–10 |
| KMB exact duplicate, exactly one gap-supported candidate (not GTFS-outside, not blocked by a different GTFS-`supported` candidate) | `resolved` / `kmb-getschedule` | 9 |
| KMB exact duplicate, exactly one gap-supported candidate but a different candidate is GTFS-`supported` | `ambiguous` — GTFS priority blocks the gap override; the gap fit stays in the evidence | 9–10 |
| KMB exact duplicate, zero or ≥2 gap-supported candidates | `ambiguous` (a gap miss is not evidence against any candidate) | 9–10 |
| Non-duplicate KMB/LWB ambiguity (no exact copied event) | No schedule selection is available; native candidates retained, outcome `ambiguous` | 5, 10 |

### Stop-board copy suppression (separate gate)

Pattern *selection* (above) and suppression of a copied display row are separate decisions. The
board may suppress a copied row only under a stricter gate than Step 7: one observation per
distinct native pattern, evaluable GTFS evidence for every pattern, exactly one `supported`
with the others outside range, **and** the canonical resolver independently reaching the same
unique `td-gtfs` fit. Grouping mechanics for board copies are described under
[Resolving stop-board ambiguities](#resolving-stop-board-ambiguities) below.

### Implementation map (by step)

Where each part of the procedure is enforced and pinned. Steps are the only rule identifiers;
historical `PR-n` labels are retired and must not be cited for new work.

| Step(s) | Concern | Enforced by | Pinned by |
| --- | --- | --- | --- |
| 1, 3 | Native evidence first; a unique native pattern bypasses GTFS entirely | `resolveDeparture` computes `nativeEntry` before `gtfsEligible`; `gtfsEligible` is false when `nativeEntry` exists, so `gtfsEvidence` stays `undefined` | `operator-native unique matches outrank GTFS for KMB, LWB and CTB patterns`; `a unique operator pattern bypasses GTFS even when its own window does not match`; `follows the Citybus-native pattern when its exact call is decisive, even if GTFS says outside-window` |
| 2 | One canonical line only (glossary, Step 2) | `resolutionLineKey`, `jointBoardingKey`, `observationsShareLine` | `GTFS never compares ambiguities from different lines as if they were pattern alternatives`; `a same-line joint KMB/CTB ambiguity may use GTFS across reversed native bounds`; `unrelated KMB and LWB observations cannot become one native pattern by catalogue normalization` |
| 3, 5 | Operator scope: Citybus single-observation vs KMB exact-duplicate only; GTFS eligibility conditions | Citybus's single-observation candidate path; KMB's `isKmbDuplicateServiceTypeSet` gate and `gtfsEntry`/`kmbScheduleEvidence` guards; the conjuncts of `gtfsEligible` | `a Citybus GTFS fit can disambiguate same-stop ETA candidates without proving a live bus identity` |
| 4 | Origin-confirmed local follow | `FollowedDepartureContext`, `followedEntryFor`, RouteView's matched-call context handoff, and `resolveDeparture`'s local-follow precedence before GTFS | `an origin-confirmed local departure ID resolves its exact fixed-time event at a mid-stop` (covers both `live` and `scheduled` observations); `carries an origin-confirmed local departure ID into an exact matched mid-stop context`; `uses the origin-confirmed context in the stop-board pattern resolver for the exact mid-stop event`; `uses the origin-confirmed context in the stop-board pattern resolver for the exact scheduled mid-stop event`; `preserves an origin-confirmed local ID when following the same scheduled event from a mid-stop board` |
| 5–8 | GTFS unique fit (exactly one `supported`, every other compared candidate `outside-window`; KMB gate verifies exact duplicate event identity and distinct service types) | `recommended` in `gtfsEvidenceOf` requires one supported and all other compared candidates outside | `a unique Citybus schedule fit resolves a shared native pattern`; `a unique GTFS fit resolves an exact KMB duplicate-type ETA; KMB overlap and incomplete evidence remain unresolved` |
| 6 | Basis strength recorded; no invented per-call times; `not-applicable` ≠ `outside-window` | `basis` and journey-fraction tolerance in `evaluateGtfsScheduleEvidence`; unmapped or mismatched `calls` → `not-applicable`; the envelope branch states it proves feasibility only; the incomplete-service guard returns early; `covered` is set from the calendar range before `serviceRunsOn` | `a unique intermediate-envelope fit resolves a shared Citybus or eligible KMB pattern; overlapping envelopes remain ambiguous`; `intermediate calls use a mapped whole-trip envelope; the terminal uses its exact GTFS offset`; `ETAs are interpreted in Hong Kong local time and only the exact mapped origin call is eligible`; `Sunday and public-holiday exceptions use the GTFS service calendar, not weekday guesses`; `exception-only calendars do not claim coverage on dates between their exceptions`; `terminal tolerance and missing duration remain explicit` |
| 6–7, 9 | Profileless KMB candidates excluded from comparison (`unmapped`), retained in `candidates` | `gtfsEvidenceOf` marks candidates without runtime GTFS as `unmapped` only for `isKmbDuplicateServiceTypeSet`; `kmbScheduleEvidenceOf` omits no-record candidates from `unresolved`; recommendation requires complete evaluable evidence for all remaining mapped candidates | `an exact KMB duplicate resolves among mapped GTFS candidates while retaining no-record candidates`; `KMB unique positive gap evidence ignores a no-record peer only in schedule comparison`; `a mapped but non-applicable KMB candidate still blocks resolution` |
| 9 | Positive-only getschedule gap path, with GTFS priority (no override of a different GTFS-`supported` candidate) | `resolveDeparture` consults `kmbScheduleEvidenceOf` only after the earlier selection paths return no entry and `isKmbDuplicateServiceTypeSet` holds; `recommended` is the sole gap-`supported` entry not blocked by a different GTFS-supported candidate; no-record candidates are filtered from `unresolved` | `KMB unique positive gap evidence is decisive even when a record-backed peer remains unresolved`; `KMB unique positive gap evidence ignores a no-record peer only in schedule comparison`; `a unique gap fit cannot override a different GTFS-supported candidate`; `a unique gap fit tie-breaks among GTFS-supported candidates`; `multiple positive KMB gap fits remain ambiguous`; `no positive KMB gap fit remains ambiguous`; `runtime unresolved monitoring excludes a duplicate resolved by elevated KMB gap evidence` |
| 10; output contract | Selections retain all native data; out-of-window ETAs are retained | `candidates: all` plus the `resolutionSource`/`gtfsEvidence`/`kmbScheduleEvidence` spread; suppression is gated on exactly one supported candidate; a suppressed copy still renders as **No prediction** | `a unique GTFS fit resolves a duplicate pattern while preserving all native candidates`; `renders a GTFS-resolved copied prediction without a chooser and preserves variant/final-call labels`; `does not let a service filter resolve copied departures by hiding their other candidate` |
| Stop-board gate | Copy suppression stricter than selection | the group gates in `lines.ts`: missing native pattern key, `byPattern.size < 2`, repeated rows, `fit === null`, `supported.length !== 1`, and the `groupResolution.resolutionSource !== "td-gtfs"` checks | `keeps a shared Citybus call unfollowable when origin schedule windows overlap`; `80 resolves a copied origin ETA only when the verified GTFS windows uniquely support one pattern` |

### Implemented rule changes and outstanding validation

Implemented 2026-12-23 (code, data and tests changed together with the steps above).
Evidence and analysis: [KMB final unresolved patterns — weekly analysis 2026-12-23](kmb-final-unresolved-analysis-2026-12-23.md).
The validation gates listed for each item were **not** run in the implementation sandbox
(no outbound access to the live GTFS/KMB endpoints) and remain required before relying on
the change in production monitoring; if a gate fails, revert that item on its own.

- **Dominant-candidate runtime attachment (Step 6 eligibility).** KMB runtime GTFS attachment
  now admits `dominant-candidate` crosswalk records as well as `unique-sequence` ones
  (`runtimeKmbGtfsSchedulePatterns` in `scripts/lib/kmb-gtfs-schedules.mts`, used by
  `scripts/build-stop-index.mts`); the basis stays recorded as dominant in the artifact, and
  `uniqueGtfsSchedulePatterns` remains as the strict unique-only filter. The five preserved
  dominant records (272A O1/O4, 5C I2, 11 I2, 285A I2) are attached in `data/routes.index.json`,
  so those patterns are `mapped` at Step 6 instead of `unmapped`; selection still requires the
  Step 7 unique fit. *Outstanding validation:* regenerate crosswalk discovery on the current
  GTFS revision and confirm the same dominant mappings are still emitted (the preserved records
  are at revision 2026-11-18); run paired monitor scans (catalogue with/without the five
  attachments) showing unique fits without sibling flips beyond the window joins identified in
  the analysis. If fresh discovery no longer emits a mapping, drop that attachment.
- **Getschedule precedence tightening (Step 9).** A unique gap-supported candidate no longer
  overrides a *different* GTFS-`supported` candidate: getschedule may tie-break among
  GTFS-supported candidates, or decide when GTFS supports no candidate (the candidate must
  still not be GTFS-`outside-window`). Pooling getschedule evidence into the Step 7 GTFS
  unique fit was evaluated and **rejected** — do not implement pooling. *Outstanding
  validation:* paired-scan measurement of how many current gap resolutions the tightening
  removes (expected: a small number become `ambiguous`; no new resolutions).

### Forbidden inferences

An agent or contributor MUST NOT reason in any of these ways, however plausible the data looks:

- A printed route number, a matching timestamp, a nearby pole, or a similar destination alone is **not** pattern identity.
- A schedule-supported pattern resolution is **not** vehicle identity or a cross-company bus pairing. No basis, including `origin-window`, proves which bus generated an ETA.
- `unknown` is **not** `no service`, and an empty or blocked upstream response is **not** zero.
- Two or more supported candidates in one evidence source are **not** "pick the more common one". GTFS overlap means ambiguous (Steps 8–10); multiple positive KMB gap fits also mean ambiguous (Step 9).
- A KMB `getschedule` gap miss is **not** evidence that the candidate is inactive; gap evidence is positive-only (Step 9).
- A schedule resolution MUST retain every native candidate and label the evidence basis; it never erases the source observations (output contract).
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
profileless-KMB exception (Step 6) excludes unmapped candidates from that comparison but retains
them in the result. No-record candidates are also omitted from getschedule comparison under
Step 9 without being removed from the native candidates. An out-of-window lone ETA is retained.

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

1. **Resolve one arrival or an explicitly linked set of alternatives.** This step *is* the
   [integrated decision procedure](#integrated-decision-procedure) above, applied unchanged:
   native evidence first (Steps 1–4), then the GTFS unique fit (Steps 5–8), then the unique
   getschedule origin fit for exact KMB duplicates (Step 9). The
   [situation → action matrix](#situation--action-matrix) there is authoritative for outcomes;
   this page does not restate it. The board-specific additions are only the copy grouping in
   step 2 below and the stricter [suppression gate](#stop-board-copy-suppression-separate-gate).
   No schedule fit proves live-vehicle identity or, by itself, that copied ETA rows describe
   one bus, and an ETA outside a schedule range is retained.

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
   The exact KMB exception for profileless candidates is Step 6. The scheduled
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
