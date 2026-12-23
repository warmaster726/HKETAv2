# KMB profileless-pattern resolution handoff

**Purpose:** transfer the current KMB copied-ETA resolution implementation and its verification
state to the next coding-agent session. This is an implementation handoff, not a live service
inventory or a claim that every KMB pattern is mapped.

## Current operating contract

- Keep a KMB ETA's native `service_type` when KMB advertises it under only one pattern; do not
  override it using GTFS, getschedule, or origin evidence. A confirmed local follow ID may only
  carry that already-selected pattern to the exact downstream event defined by Step 4 of the
  integrated procedure.
- The KMB GTFS schedule-resolution exception is limited to an exact same-event ETA copied under
  at least two distinct `service_type`s (integrated Steps 5–7, including the Step 6 profileless
  exception). Overlaps or incomplete GTFS evidence stay unresolved by GTFS. Step 9 separately
  permits a unique positive KMB `getschedule` gap fit to resolve that same exact-event class
  when GTFS supports no candidate or that same candidate (GTFS priority); zero, multiple or
  GTFS-blocked positive gap fits stay unresolved.
- The every-two-hour Worker runtime monitor is the guardrail for duplicated ETA events; its scan
  reports both the runtime-resolver view and the GTFS-overlap view. They are diagnostic monitors, not persistent vehicle
  trackers and not proof that equal ETAs are one bus.
- App-local follow IDs carry only a departure pattern that was already confirmed at the origin
  to an exact matching downstream observation (Step 4). They are not a general KMB classifier.
- Keep KMB getschedule timing evidence separate from official GTFS, and do not state its day-type
  meanings as verified. The held 272A signatures and shared H candidate stay unassigned.

## Current change

On branch `KMB-resolve`, the resolver now implements the Step 6 profileless exception in
[`gtfs-pattern-evidence.md`](gtfs-pattern-evidence.md#resolution-rules-normative):

- The exception applies only to exact same-event KMB ETA copies across distinct `service_type`s
  that pass the existing duplicate-event identity gate.
- A candidate with no runtime-eligible GTFS profile is excluded from schedule comparison and
  exposed as `gtfsEvidence.unmapped`; it remains in the full native `candidates` list.
- At least one mapped candidate must remain, every mapped candidate must evaluate as
  `supported` or `outside-window`, and exactly one must be supported while every other mapped
  candidate is outside-window.
- A candidate with a profile that evaluates `not-applicable` still blocks resolution. Citybus,
  non-duplicate KMB, and other native-first behavior are unchanged.
- A GTFS recommendation selects among mapped candidates only. It is not proof that an unmapped
  candidate is inactive or that the selected pattern identifies a physical vehicle.

Implementation: [`departureResolution.ts`](../packages/core/src/departureResolution.ts).
Regression coverage: [`gtfsSchedule.test.ts`](../packages/core/test/gtfsSchedule.test.ts) and
[`journey-evidence.test.ts`](../apps/web/test/journey-evidence.test.ts).

## R8 example

The KMB `getschedule` endpoint and live route-ETA sample were checked on 2026-12-01:

- Outbound type 1 has a unique GTFS profile (route `1453`, four calls).
- Outbound type 2 has a unique GTFS profile (route `8769`, six calls).
- Outbound type 3 has no runtime-eligible GTFS profile; its five-call native sequence differs
  from type 2 and is not assigned type 2's schedule.
- At the copied scheduled origin ETA `2026-12-01T15:00:00+08:00`, the unique mapped-profile
  comparison selects type 2; type 1 is outside-window and type 3 is retained as `unmapped`.

The case is pinned by core and web tests. The KMB website schedule source was used to corroborate
the route's origin timetable during analysis; it is **not** fetched or consumed by the application
resolver. No intermediate KMB stop times were inferred.

## Validation completed

- Core tests: **531 passed, 0 failed**.
- Web `journey-evidence.test.ts`: **14 passed**.
- Full workspace `npm run typecheck`: passed.
- `git diff --check`: passed.
- Temporary Node 22.13 and `node_modules` were removed; `package.json` and
  `package-lock.json` were unchanged.
- The Windows web test install needed the Rollup Windows optional package temporarily because
  the committed lockfile omits it; this workaround did not alter the lockfile.

## Full-scope scan context

A live KMB duplicate-event crawl on 2026-12-01 14:56 HKT covered all **432** route/service-type
ETA targets on **181** multi-service routes. It returned 27,714 ETA rows, mapped 27,688 to native
calls, and grouped 9,041 exact duplicate events. The pre-profileless-exception GTFS-only classification was:

| Classification | Events |
|---|---:|
| Unique GTFS fit | 8,088 |
| Multiple supported candidates | 234 |
| All candidates outside-window | 1 |
| At least one profileless/not-applicable candidate | 718 |

This is a time-bounded scan, not live inventory. It was computed before the profileless-exception code change and
must not be represented as post-change resolver output. The KMB website schedule endpoint was
retrieved for 182 route/bounds; an origin-only supplement found 11 possible unique schedule
comparisons, but those had candidates without unique GTFS mappings and therefore do not satisfy
the Step 6 mapping condition. No event-level scan artifact was committed.

## Next-session checks

1. Verify the commit “feat: resolve KMB copies across mapped GTFS candidates” is present on `KMB-resolve` and retain the required non-bot
   author/committer identity and `.githooks` for subsequent commits.
2. Rerun a full-scope case-level audit using the updated resolver and report separate counts for
   newly resolved events, profileless candidates retained, mapped-but-not-applicable cases,
   overlaps, all-outside cases, and unmapped ETA rows.
3. Keep KMB `getschedule` supplemental evidence distinct from GTFS uniqueness. If the endpoint is
   to become a runtime evidence source, design and test a data-delivery/cache path separately;
   this change does not implement one.
4. Do not widen resolution to a GTFS-mapped candidate that evaluates `not-applicable`, and do not
   convert missing mappings into `outside-window`.

The normative rule is the integrated procedure (Step 6) in the linked GTFS evidence guide; update that rule and its focused
tests together for any behavior change.
