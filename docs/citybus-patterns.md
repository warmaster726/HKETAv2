# Why the catalogue carries so few Citybus patterns

44 extra rows, across 36 of the 864 Citybus number-directions. That looks low for an operator
that publishes a dozen different "Express / Peak only / School Days only" services, so this
page is the accounting — what those variants are, which ones become rows, and how many the
build is throwing away.

Re-measure any of it with `npm run audit:ctb-patterns` (`scripts/audit-ctb-patterns.mjs`):
about ninety requests, one minute, writes nothing.

## 1. Most Citybus variation is not a stop-list variation

A **pattern** is when a number runs: peak only, Monday to Saturday only, school days only,
express, circular, Cityflyer, Rickshaw Sightseeing. The operator's fare pages name 31 distinct
ones, and they are carried as notes on the row — the line screen prints them under *Service
patterns* — because the bus stops at the same stops at a different time. A **variant** would
have to take the rider somewhere else.

Of 378 Citybus numbers in the catalogue, **336 advertise a single route page**. One stop table,
nothing to differ from, no row to create.

## 2. Of the 42 numbers that do publish more than one page, 27 produced a second table

Those 27 are the 36 number-directions (some differ in both directions) behind the 44 rows.
Their tables share a number and a direction but call at different kerbs — 6 outbound runs
Central to Stanley twice over, once around Stanley Gap Road and once skipping it. That is the
only kind of difference that earns a row, and it is what `onlyStops` exists to describe.

## 3. The build is dropping the rest

All 42 multi-page numbers were re-fetched and parsed the way `build-fare-stops.mjs` parses
them. **50 distinct stop tables on those pages are not in the catalogue, across 31 numbers.**

| Bucket | Tables | Why |
|---|---|---|
| Rejected by the direction rule | 18 | `assignDirection` keeps a table only when **80%** of its stops appear in one of the feed's two stop lists (and at least 4 do). A peak-only express diverges more than that, so the table is discarded — and silently, taking its fares and its variant row with it. Worst cases: H1 `D|7` "The Peninsula" at 8%, 1P `P|5` at 20%, 796X `S|7` at 25%, 796X `D|7` at 31%, 796P at 31–45%. |
| Clear the rule, still absent | 32 | Not yet isolated. Candidates: the pages fetched are only those the fare page advertised plus five guesses (capped at four candidates), so a company-7 number whose extra tables sit under `M|7`/`P|7`/`S|7` is never asked for; a table also becomes a row only when **two** tables land on the *same* direction, so one accepted table plus one rejected produces nothing; and a page under 20 kB is skipped as a failed render. None of this is logged at build time, which is why the count has stayed invisible. |

The gate is not a bad idea — it is what keeps a table from being filed under the wrong
direction — but it is doing two jobs. A table's *direction* can be settled by its terminus and
heading; its *stop list* is then allowed to differ from the feed by as much as the route
actually differs. Using the overlap as both tests means the tables that differ most — the
express and peak-only ones, which are exactly the ones a rider needs told about — are the ones
dropped.

## What a fix would look like

1. **Split the two questions.** Attribute a table to a direction by terminus name first, then
   by best overlap without a threshold; only withhold when both directions are equally good,
   which is the honest "cannot say". Keep the 80% rule for *picking the fare table* if it is
   load-bearing there, not for admitting a pattern.
2. **Record what was dropped.** A build log line per rejected table, with its number, page,
   heading and overlap, would have made this page unnecessary. That is the same rule as the
   stale fares: a silent drop is indistinguishable from nothing being there.
3. **Then re-measure** with `npm run audit:ctb-patterns` before and after. The target is the
   50 tables above, not a guess at how many Citybus "should" have.

Nothing here is applied yet: widening admission changes which stop lists the app shows and
which fares it quotes, so it wants the audit to run before and after rather than a quiet
loosening of a threshold.
