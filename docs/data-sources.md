# Where the data comes from, and how to refresh it

Every number this app shows is a build artefact under `data/`. None of them is fetched at
runtime except the arrival boards themselves, so a figure can be wrong for months without
anything failing — the app cannot tell a stale file from a fresh one. This page is the
answer to "can we update this?": one row per file, the upstream it is derived from, the
command that rebuilds it, and how you can tell it is out of date.

Run `npm run data:check` to see the age of each file and whether something is missing.
`npm run data:refresh` runs the whole chain below in order; it takes about twenty minutes
and needs the network. Both are documented, runnable and tested — `packages/core/test/dataSources.test.ts`
fails if a file under `data/` appears in no row of this table, or if a command named here
is not a script in `package.json`.

## The chain

The steps are ordered, not interchangeable. Each one reads the file written before it, so
running step 3 alone rebuilds yesterday's prices into today's catalogue.

| # | Command | Writes | Reads |
|---|---|---|---|
| 1 | `npm run fares:ctb` | `data/ctb-fares.json` | hkbus + the operator's own route pages |
| 2 | `npm run fares:index` | `data/fares.json` | `data/ctb-fares.json`, KMB's route pages |
| 3 | `npm run fares:stops` | `data/fare-stops.json` | `data/fares.json`, both operators' stop lists |
| 4 | `npm run index:stops` | `data/nlb-patterns.json` | NLB's official service notes, timetable footnotes, explicit special-departure designations and stops served by some departures only, per journey ID | `https://www.nlb.com.hk/en/route` and all 66 linked journey pages, their embedded public route data | `npm run patterns:nlb`, then `npm run data:nlb` to fold it into the indexes | `generatedAt` in the census; refresh after NLB announces a route/timetable change. No stop sequence is invented from a timetable footnote. |
| `data/routes.index.json`, `data/stops.index.json` | `data/fare-stops.json`, `data/ctb-variants.json`, TD's directory |
| 5 | `npm test` | — | the rebuilt files |

`npm run data:refresh` is steps 1–4 in one command. `--routes-only` on step 4 rebuilds the
catalogue and the fare book in about fifteen seconds without touching the stop directory,
which is the right move after a fare change.

Every Citybus pattern row also carries the operator's own name for the journey, in **both**
languages — 「繞經置富花園班次」/「Via Chi Fu Fa Yuen」 — and that name, not any wording this
build derives from comparing stop lists, is what the app prints under a violet "Alternate"
label. The operator writes its names for a timetable column ("Sun & PH Routeing (omit Chater
Rd)", 「星期日及假日路線 (不經遮打道)」), so `scripts/lib/journey-labels.mjs` rewrites the
shorthand into a rider's words and tidies the Chinese punctuation before either is written. It
changes the wording only: every place name, day and direction stays the operator's, and a label
whose class word is outside the rewrite table is printed as published. Nothing is printed for a
journey the operator calls 「正常路線」/"Normal routeing", because that would argue with the
label; 251 of the 257 named patterns carry a label, and the 6 that do not belong to two numbers
(A12, A22) whose journeys the current list does not enumerate. `npm run data:check` fails on a
label that is missing its Chinese or still reads like a timetable column, and
`npm run audit:routes` is the wider check.

### When the operator prints no 正常路線

Citybus names one journey per direction 正常路線 for 607 of the 655 number-directions it lists. For
**48 of them it names none**, and 9 is the one a rider notices: four runnings, all conditional —
經鶴咀班次, 經鶴咀及大浪灣班次, and two Sunday-and-holiday routeings that skip 鶴咀. What the
government feed publishes for such a direction is the *union* of the runnings: 20 kerbs for 9,
including 鶴咀 and 大浪灣, which no Sunday bus calls at. Showing that as the row — under the label
"Normal departure" — was the app inventing a service.

The operator's own order settles it: **the first running it prints is the normal**, and the row
takes that running's stop list and name. So 9 outbound opens on 經鶴咀班次 (19 kerbs) with the
other three as alternates, exactly as a number that names its ordinary run does. A number printed
with a single running is the same case with nothing left over — 101R's 跑馬地馬場賽馬日提供服務 and
388's 指定日子提供服務 are the row, name and all.

`npm run audit:routes` checks it: for every such direction the plain row's name must be the
operator's first running, in both languages. Swapping 9's back to the via-both-branches name — the
state that shipped for a round — fails the audit by name.

A default row also takes the operator's own name when the number has a single running, and where
two journeys publish the same sequence — 11 outbound's 正常路線 and its 深夜班次 are both 31 stops
in the same order — the ordinary one wins.

Step 4 also reads `data/ctb-variants.json`, for two different jobs. It gives a Citybus number
its extra rows, and — the newer one — it puts the operator's own **ordinary** journey on the
standard row. The list the app would otherwise read for a Citybus direction comes from
`rt.data.gov.hk`, and checked against the operator's site that list is a superset: of the 115
number-directions the operator publishes a `正常路線` for, 155 differ, carrying 252 stops the
ordinary bus never calls at, and a handful are absent from the feed altogether. So the
`正常路線` stop sequence is written onto the ordinary row (and into the fare book, so the prices
belong to the stops shown). Numbers with no journey in the census keep the feed's list — 705
ordinary rows as of November 2026. `npm run audit:ctb-standard` is the check; `--live` also
re-fetches the government feed to show what the overlay is correcting. As of the full census
that is 607 number-directions matched row for row, with 213 ordinary rows still reading from
the feed because the operator publishes no journey for them.

## The files

| File | What it holds | Upstream | Rebuild with | Staleness |
|---|---|---|---|---|
| `data/ctb-fares.json` | Every Citybus number the operator currently sells, with its pattern notes and prices | `https://hkbus.github.io/hk-bus-crawling/routeFareList.min.json`, cross-checked against citybus.com.hk route pages | `npm run fares:ctb` (`--refresh` to ignore the on-disk copy) | `generatedAt` in the file; prices change when the operator announces a fare revision, a few times a year |
| `data/fares.json` | The end-to-end fare and the service patterns for all 1,605 KMB/LWB rows and 864 Citybus rows | search.kmb.hk stop list, citybus.com.hk route pages, `data/ctb-fares.json` | `npm run fares:index` (`--kmb-only`, `--ctb-only`, `--refresh`) | as above; a Citybus row without a current price is written as `fare: null` on purpose, never carried over |
| `data/fare-stops.json` | What boarding costs at each stop, per (operator, number, direction) and per Citybus pattern | the same two operator pages, joined by stop id | `npm run fares:stops` (`--kmb-only`, `--ctb-only`, `--refresh`) | rebuild after any fare change; a row the current list does not price is written as `0`, not filled from the page |
| `data/gmb-fares.json` | Green minibus fares that can be stated per stop: for 455 of the 1,161 variants the operator's own fare table holds one number for every origin and destination, so boarding anywhere on the route costs it. Also records the cheapest fare of the 693 sectional routes (`lowest`) for the route header's "from", and the whole-route fare of every route whose page prints a table (`full`), which fills in for the special departures TD's route file leaves unpriced | TD's GMB route pages, `https://h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php?lang=EN&route_id=…` (the "Faretable" block), against `fullFare` in `data/stops.index.json`'s `gmbRoutes` | `npm run fares:gmb` (`--refresh` to re-read every page; pages are cached in `.cache/gmb-fares/`) | `generatedAt` in the file. Where the two publications disagree the dearer number is shipped and both are listed under `disagreements`; the 13 variants whose page has no fare table are listed under `unpriced` |
| `data/stops.index.json` | The stop directory: 14,128 stops, Citybus stop→route relations, GMB patterns and names | TD `JSON_BUS.json`, KMB `route-list`, Citybus `route-list`, TD `JSON_GMB.json` / GMB GeoJSON | `npm run index:stops` (`--include-ctb` for stop names, `--routes-only` to skip stops) | TD publishes a new directory most months; `tdBuiltAt` records the one that was used |
| `data/ctb-variants.json` | The operator's own journey list: every Citybus number the operator answers for, every journey each one runs, with its stop sequence, per-stop adult/child/elderly fares, and the operator's own name for the journey in Chinese and English | `https://mobile.citybus.com.hk/nwp3/` — `routesearch.php`, `getvariance.php`, `getstopinroute.php` | `npm run variants:ctb -- --all` fills `.cache/ctb-mobile/variants.json`; `npm run variants:names -- --all` adds the English names (two calls per number, no stop lists); `npm run variants:build` turns that into this file (`--check` reports without writing) | built from the same session-based endpoints as `data/ctb-fares.json`; `generatedAt` in the file. It is a **build input, not shipped to the browser** — `npm run index:stops` folds it into the catalogue's extra rows |
| `data/routes.index.json` | The searchable catalogue: 3,715 route entries, per-row fares and pattern notes, plus the per-stop fare book the views read | the two operator route lists, `data/fares.json`, `data/fare-stops.json` | `npm run index:stops -- --routes-only` | rebuild whenever any of the three is rebuilt; the app loads it in the background after first paint |
| `packages/core/src/data/jointRoutes.ts` | The 40-odd cross-harbour numbers that KMB and Citybus both operate, so a row can say so instead of guessing | operation of the franchised network | edit by hand | changes when a joint number is introduced or withdrawn; `packages/core/test/special-joint.test.ts` pins the list |

## Things that are deliberately not data files

- **Arrivals** — fetched from `data.etabus.gov.hk`, `rt.data.gov.hk` and
  `data.etagmb.gov.hk` at request time through the relay, never stored.
- **Fare figures from the retired Citybus HTML pages** — pre-2025 numbers. The pages are
  still scraped for *patterns* (which hours, which stops) and never for prices.
- **Stop order from the hkbus feed** — the catalogue's order is what the app shows; hkbus
  supplied prices only, matched by stop id.

## Known gaps

- 42 Citybus numbers have no current price, so their rows show no fare: `101R 102R 104R
  118R 20R 22R 347 388 389 38S 43R 50R 61R 629M 73S 796R 88R 971R 976S 989 9C A25S B13S B7X
  H0 H20 NB3 NT3 ONPA R11 R22 SP10 SP11 SP12 SP2 SP2A SP5B SP9 TCD4 X1 X55 X797`.
- Citybus stop ids are the operator's own; TD's `JSON_BUS.json` uses a different id space
  and must not be used to query the Citybus ETA API.
- The GMB audit needs a cold cache: delete `.cache/td/JSON_GMB.json` before running
  `npm run audit:variants`, because the cache is not age-checked.
- 693 of the 1,161 minibus variants have a *sectional* fare table and no per-stop fare: TD
  names its fare sections after places ("Central", "Queensway", "After Aberdeen Tunnel"), not
  stops, and never says which stop a section starts at. Anchoring a section to a stop would
  be a guess, so those routes show the full fare in the header and the cheapest fare in the
  table ("from $3.5"), and their stop rows carry no price. The table itself is parsed and
  counted by `npm run fares:gmb`; only the flatness is shipped.

## Citybus variants from the operator's mobile site

`mobile.citybus.com.hk/nwp3/` exposes route variants as three XHR fragments — the route search,
a variant list per direction, and each variant's ordered stop ids. No captcha, three requests
per number, and the direction comes with the data instead of being inferred.
`node scripts/probe-ctb-mobile.mjs 6 12 --stops` prints what it finds for given numbers and
writes nothing. `npm run variants:ctb -- --all` caches the full census under
`.cache/ctb-mobile/`, and `npm run variants:plan` turns it into a shipping decision — how many
rows, how many gzipped bytes, and whether that fits the budget — exiting 1 if it does not. It
prices the fare side too: the per-variant tables, and how many stops in them disagree with the
one-table-per-direction in `data/fare-stops.json`. See [citybus-mobile-api.md](citybus-mobile-api.md) for the endpoints, the token
format, the measured census and the caveats.

## Refreshing the data

Two commands, and the difference between them is what the operator's servers are asked for.

`npm run data:refresh` is the routine one. It rebuilds the operator's journey list from the
cache the census fetcher leaves behind (`variants:build`), re-reads the fare and pattern pages,
rebuilds the route catalogue from them (`data:routes`, the fast path), and then refuses to call
the job done unless `data:check`, `npm run audit:routes` and the test suite all pass. It does not
re-enumerate Citybus stops, which is thousands of requests and only changes when the operator
moves a stop.

`npm run refresh:data` is that slow one: a full `build-stop-index.mjs --include-ctb`. Run it when
Citybus has added or moved a stop, not on a routine refresh. `npm run variants:ctb -- --all` comes
before either when the operator has published new journeys; it is the only step that reads their
mobile census, and it takes minutes.

## Audits

`npm run audit:routes` asks whether every row in the catalogue is a journey a rider could pick.
It reports five things and exits 1 on four of them: a number that lists the same stop sequence
twice (two rows nobody can tell apart), a label published in one language only, a label still
written in the operator's timetable shorthand ("Sun & PH", "omit", "Terminate at"), a Citybus
number whose normal row is not the normal run the operator publishes (see above), and — for
information only — the Citybus variants the operator has not named, which carry no label rather
than one this build made up. Round 53 was all four at once on CTB 9, whose seven rows read as
「Alternate 1」/「Alternate 2」/「Alternate 3」 with the Chinese slot empty.

`npm run audit:ctb-standard` answers "do the standard Citybus routes follow the operator's own
website?". It compares every ordinary row against the `正常路線` journey in
`data/ctb-variants.json`, reports how far the government feed had drifted from that journey,
counts the rows with no journey to check against, and exits 1 if any standard row stops
following the operator. `--live` re-fetches `rt.data.gov.hk` (cached for a day under
`.cache/ctb-standard/`) so the disagreement can be seen as it stands today rather than as it
stood when `data/fare-stops.json` was built. It never calls the mobile site — the census file
is the record of what the operator published, and `npm run variants:ctb -- --all` refreshes it.

`npm run audit:ctb-patterns` re-reads every Citybus route page the fare scrape advertised and
reports the stop tables the catalogue does not carry. It writes nothing; the number at the end
is the point. See [citybus-patterns.md](citybus-patterns.md) for what it found and why.

Citybus rate-limits unkindly, and a refused page renders empty — which reads exactly like a
route with nothing to report. The audit therefore counts the pages it could not read, prints
them, and exits 2 when they are more than a quarter of the total. If you get a suspiciously low
number, wait and run it again.

The page list it audits is the one the build uses: `ctbPatternPages()` asks
`routesearch.aspx?routenumber=<code>` for every `(routetype, company)` pair the operator
advertises, rather than guessing a few. Guessing was the larger loss — 187 of 378 numbers had
no `routetype` recorded, so their `M|`/`P|`/`S|` tables were never requested.

### Boarding-direction and pole-group evidence

`data/stops.index.json` also carries optional per-stop `p` evidence, regenerated by
`npm run data:poles` (`scripts/build-pole-evidence.mts`). It uses the operator-native ordered
stop IDs already published in `data/fare-stops.json`, `data/ctb-variants.json`, and NLB's journey
stop lists inside the stop index; `data/routes.index.json` supplies the corresponding published
journey destinations where available (otherwise the published final-stop names are used). It derives conservative bearings and endpoint evidence and
records each pole's published route/bound/destination memberships (including both bounds when
both call at one pole), with canonical mapping for joint routes. Circular/repeated-stop patterns
are marked inconclusive for roadside direction comparison. Shared-route evidence is primary;
conservative bearings are its fallback, not a replacement for contradictory published routes. It does not infer physical shared
poles from proximity or coordinates. Full, route-only, minibus-only, and targeted NLB refreshes
run the same enrichment after writing the index. This changes no IDs, stop orders, route
patterns, fares, or published names. See `docs/logic-spec.md` §5.7–5.8 for grouping and detail scope.
