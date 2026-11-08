# How many Citybus stop-table variants exist, and which ones the catalogue carries

> **Historical desktop stop-table audit, not the current Citybus inventory.** The 48-row
> measurement below predates the mobile journey census now used by the builder. The committed
> catalogue has 925 Citybus rows, including 232 variant rows, and the mobile input contains
> 381 numbers / 946 journeys (baseline `2105c28`). See [data-sources.md](data-sources.md) for
> current refresh rules and [citybus-mobile-api.md](citybus-mobile-api.md) for the active source.
> Re-running this legacy audit is not a complete current mobile-census verification.

**48 extra rows, across 40 of the 864 Citybus number-directions, on 32 numbers.** This page is
the accounting: what a variant is, how many the operator publishes, which ones become rows, and
which ones are still refused — by name.

Re-measure any of it with `npm run audit:ctb-patterns` (`scripts/audit-ctb-patterns.mjs`):
about ninety requests, a minute or two, writes nothing, exits 2 if the operator refused most of
the pages. **Run it twice before believing a low number**: a throttled page renders empty, and
an empty page is indistinguishable from a route with nothing to report. That is why the script
counts pages it could not read and says so.

## 1. Most Citybus variation is not a stop-list variation

A **pattern** is when a number runs: peak only, Monday to Saturday only, school days only,
express, circular, Cityflyer, Rickshaw Sightseeing. The operator's fare pages name 31 distinct
ones, and they are carried as notes on the row — the line screen prints them under *Service
patterns* — because the bus calls at the same stops at a different time. A **variant** has to
take the rider somewhere else.

Of 378 Citybus numbers in the catalogue, **336 advertise a single route page**. One stop table,
nothing to differ from, no row to create.

## 2. Of the 42 numbers that publish more than one page, 32 produced a variant

Those 32 numbers give 40 number-directions and 48 rows (some differ in both directions). Their
tables share a number and a direction but call at different kerbs — 6 outbound runs Central to
Stanley twice over, once around Stanley Gap Road and once skipping it. That is the only kind of
difference that earns a row, and it is what `onlyStops` exists to describe.

## 3. What the build used to refuse, and why it no longer does

Until this round the build asked one question of each stop table — *is 80% of it the feed's
stop list for some direction?* — and used the answer for two different jobs: deciding which
direction the table belonged to, **and** deciding whether it differed enough to keep. So the
tables that differ most, the express and peak-only ones a rider most needs told about, were the
ones discarded. Measured on the same 42 numbers: **50 tables were absent from the catalogue,
across 31 numbers**, and 18 of those were refused silently by the gate.

Now:

- **Direction is settled first, by the page itself.** `attributeDirection()` compares the table's
  heading with the number's terminals: heading matches the origin → that direction; heading
  matches the destination → the opposite. Failing that, the stops decide (≥50% of the table, or
  ≥25% with a clear lead). Otherwise the table is refused — blank beats a guess, and a variant
  filed under the wrong direction would swap termini, which is worse than no row.
- **Every refusal is named at build time.** `buildCtb` prints
  `refused N stop tables that could not be placed in a direction: <code> "<heading>" (n), …`, so a
  drop is visible rather than inferred from a low count.
- **The pages the operator advertises are the pages fetched.** `ctbPatternPages` reads
  `routesearch.aspx` for the number and collects every `(routetype, company)` pair it lists,
  instead of guessing a handful. Guessing was the larger loss: 187 of 378 numbers had no
  `routetype` recorded at all, so a table under `M|7`/`P|7`/`S|7` was never requested.

### Before and after

| | Before | After |
|---|---|---|
| Variant rows | 44 | **48** |
| Number-directions with more than one row | 36 | **40** |
| Numbers carrying a variant | 27 | **32** |
| Citybus directions in `data/fare-stops.json` | 618 | **629** |
| Stop tables on multi-page numbers absent from the catalogue | 50 | **19** |
| …of those refused by the direction rule | 18 | **17 reported by name** |

Both figures were measured with `npm run audit:ctb-patterns` against the same catalogue, not
asserted.

## 4. The 19 tables still absent

- **11 overlap their direction by at least half.** These are readable tables the catalogue
  could still carry; the remaining work is in `ctbSectionsFromPage` (a table becomes a row only
  when *two* tables land on the same direction, so an accepted table with no partner yields
  nothing) and in the 20 kB render check that skips a slow page.
- **8 barely overlap either direction** and are refused by name rather than guessed: H1 `D|7`
  "The Peninsula" (8% — the sightseeing loop calls at stops the feed has no list for), 1P `P|5`
  (20%), and a handful of 2–3-stop tables (15C, 61R) that are too short for any share to mean
  anything.

Where a table cannot be placed, the app shows the number once — no alternate row, no invented
termini.

## 5. Working rules this round settled

1. Direction by terminus and heading first; overlap never decides alone. A table that cannot be
   placed is reported, not filed.
2. A refusal is logged with number, heading and size. A silent drop is indistinguishable from
   nothing being there — the same rule as stale fares.
3. Re-measure with the audit before and after any widening of admission. The target is the
   table census above, not a guess at how many Citybus "should" have.
4. An unread page is not a zero. The audit counts refusals and exits non-zero when they
   dominate.

## 6. How an alternate is marked, and where it is not

A KMB number split by `service_type` is marked in three places: a violet sparkle tag on the
search row, a violet variant pill on the line screen, and a violet message inside an opened
departure row. A Citybus alternate gets the same treatment from the same predicate —
`isSpecialVariant` in `packages/core/src/variants.ts` now answers "not the plain all-day
journey" for a numbered `variant` row as well as for a `service_type` other than 1, because
that is what the operator's second stop list means.

| Place | KMB special trip | Citybus alternate |
|---|---|---|
| Search row | violet `Special trip` tag | violet `Alternate 1` / `Alternate route` tag — the pill label moved off the grey line, so it is said once |
| Line screen, variant switch | violet pill with sparkle | violet pill with sparkle |
| Line screen, pattern note | the operator's remark, violet | `This pattern: not via …, plus N more stops`, violet and wrapping rather than truncated |

The note is **English only**, and it names as many of the differing stops as a note can hold
— three — and then says how many it is not naming. Both halves of that were arrived at by
trying the alternatives. Naming one stop and stopping was the original defect: 788's morning
pattern skips Fullview Garden, Hiu Tsui Street *and* the International Organization for
Mediation, and a rider bound for the third was told about the first. Naming all of them was
the next attempt, and it produced thirty-eight-stop sentences for 104's second inbound
pattern — the note became the route. Three, plus a count, is the most a note can carry. The
operator's own sentence for each journey, which says *when* the pattern runs as well as where,
is Chinese only; it was carried and shown for one round and is deliberately not shown, so the
label a rider reads is in the language of the row it sits in.

The one place the marking stops is the stop screen. KMB labels each departure with its
`service_type`, so a bus at the pole can be shown as the special one; Citybus labels nothing,
and the only per-departure field it publishes is the destination. Where two patterns end at the
same place — 14 outbound has three of them — the destination does not identify the pattern, so
marking a departure there would be a guess dressed as a badge. Rule 1 of round 19 stands:
direction- and pattern-strict, and blank beats a guess.
