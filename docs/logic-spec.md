# The logic, written down

**Role:** maintained behavior specification for contributors, reviewers, and coding agents. It describes intended user-visible rules; it is not a live inventory or generated-data report. Executable behavior is defined by the owning source code, tests, and configuration. If they disagree, investigate and update the relevant rule and test rather than silently relying on this page.

See the [documentation index](README.md) for source authority and freshness, the [project overview](../README.md) for setup, and [data-sources.md](data-sources.md) for refresh procedures.

Ownership is split deliberately: `packages/domain` holds pure shared identity, fare, time, and row-building rules; `packages/core` owns adapters, search, and prediction/stop matching; `scripts` owns source ingestion and generated evidence; `apps/web` handles query/session state and presentation. A rule has one owner, with tests alongside the responsible layer.

## Navigate this specification

- [Identity: number, line, pattern](#1-identity-number-line-pattern)
- [Circular routes](#2-circular-routes)
- [Boarding fares](#3-fares-what-you-pay-to-get-on-here)
- [Jointly operated routes](#4-jointly-operated-routes)
- [Copied departures](#4a-one-bus-is-one-row)
- [Special journeys and labels](#5-special-departures-and-alternates--one-idea-three-attributes)
- [Following and pattern resolution](#55b-following-a-selected-departure)
- [Search and stop-board rows](#57-a-search-lists-what-it-found-not-what-won)
- [Data and sources](#7-where-the-data-comes-from)
- [Changing a rule](#8-changing-a-rule)
- [Exact-number search and joint summaries](#9-exact-number-search-and-joint-departure-summaries)
- [App navigation and scrolling](#10-app-navigation-and-scrolling)

---

## 1. Identity: number, line, pattern

A rider says a **number** ("104"). A screen shows a **line**. A feed publishes a **pattern**.

| level | what it is | key |
| --- | --- | --- |
| number | what you say out loud; shared between companies and, on minibuses, between unrelated routes | `numberOf` |
| line | one company running one number in one direction | `lineKey` — `operator:number:bound` |
| pattern | a line plus the operator's own variant field (KMB `service_type`, minibus route/sequence) | `patternKey` |

Rules:

1. **Two lines are the same row only if operator, number and bound all match.** A 104 outbound
   and a 104 inbound are two lines.
2. **A minibus number is not an identity.** 69 is a Cyberport–Quarry Bay service *and* a Laguna
   City–Kowloon City one, run by different operators, so minibuses are keyed by the operator's
   own ids (`routeId:routeSeq`), never by the number. (`identity.lineKey`)
3. **Citybus has no variant field.** Its second journey is a second stop table, which the build
   numbers; that number identifies a pattern and never changes which line a row belongs to.
4. **A blank number never matches.** An empty number is "we do not know", not a wildcard.

### 1.1. Rider-facing LWB branding is not a new feed identity

The KMB API and shipped catalogue also carry Long Win routes under the native `KMB`
namespace. For display only, `routeDisplayOperator` maps those published LWB route numbers
to **LWB / 龍運**, using the existing amber plate/badge colour; ordinary KMB routes remain
**KMB / 九巴** in red. Search result captions, route headers, stop rows, saved route plates,
expanded operator badges and joint-company strips use this same mapping.

Ownership comes from TD's [official franchised-bus GeoJSON](https://static.data.gov.hk/td/routes-fares-geojson/JSON_BUS.json):
`companyCode` containing `LWB`, including `LWB+CTB`, supplies the 57 route numbers stored in
`packages/core/src/data/lwbRoutes.ts`. Refresh that reference from the published company
field, not an A/E/N/NA/R/S prefix heuristic. TD stop IDs are not imported for this purpose.
A Citybus or minibus with the same printed number never becomes LWB.

This does **not** rewrite operator-native services, physical stop IDs, catalogue identities,
query/cache/pin keys, fare keys, native directions, joint matching or prediction following.
Existing pins continue to match their feeds.

Stop search results, the nearby-stop list and the stop-detail header use `stopDisplayOperators`
for their company tags. It reads the published serving-route keys on **every own scoped pole**
(`cluster.poles`, falling back to `cluster.members` only when that list is empty), not nearby
poles or borrowed joint-company partner feeds. On native KMB-family poles, the same published
route-company mapping above gives **KMB + LWB** for mixed service, **LWB** for LWB-only service,
and **KMB** for ordinary KMB service. Missing route evidence retains that pole's native label.
Canonical joint route keys are interpreted only for the pole's own company; Citybus, NLB and
minibus poles never acquire LWB merely from a shared printed number. Tags are deduplicated
in KMB, LWB, Citybus, NLB, minibus order. This is a display-only union on the **existing stop
row**: it does not create separate KMB/LWB rows, change grouping or scoped membership, mutate
`cluster.operators`, or add requests.

Joint LWB/Citybus numbers still name both companies and retain their scoped partner rules;
an opened Citybus no-info joint row remains Citybus-blue.

### 1.2. Saved-board startup and recovery

The saved board owns one arrival query per **native operator + native stop ID**, not one
whole-stop request per saved row. KMB and LWB share the native KMB feed namespace only;
stored pins and their display identities are not rewritten. Each row still selects its exact
native service, direction and variant, including NLB journey ID and minibus route sequence.
No other, opposite-direction or consecutive stop's feed is borrowed.

Waiting for the stop directory is **loading**, not a successful empty prediction. A failed
request gets a localized saved-line warning; only a successful response with no matching
arrivals gets the normal no-prediction message. Existing predictions may remain visible with
a warning when an update fails.

Saved arrival requests have a 15-second deadline. Citybus allows enough time for the existing
relay's route-count/concurrency waves and upstream timeout, plus five seconds, with a
15-second minimum. Cancellation or expiry stops the saved request lifecycle and ignores late
results. Failures get two automatic retries after one and two seconds; the existing 30-second
polling and 15-second freshness remain, with stale queries refetched on focus/reconnect.
Recovery does not require opening another stop or search view.

A partial Citybus batch preserves good lines and marks only saved routes reported as failed.
It retries automatically; recovering Citybus requests use a saved-only URL cache-buster so a
cached partial batch does not block the retry. The relay itself, global transport and other
views' query policies are unchanged. This adds no manual refresh control and does not change
pin persistence, scoped/repeated-call protections or prediction-following rules.

## 2. Circular routes

A loop is published as **one** bound and ends where it starts: Citybus 12A, KMB 5M, most minibus
`CIRCULAR` services. (`circular.isCircularRoute`)

1. **Decided from the published shape, not from a list.** A route is circular when its two ends
   name the same place, when the operator's own endpoint annotation or pattern remark says
   循環 / 循环 / Circular (Route), or when the published stop list comes back to its first
   stop ID or full stop name (departure and drop-off poles may have distinct IDs). Citybus 12A is titled
   "Admiralty (Tamar Street) → MacDonnell Road" and is still a loop, because its sixteenth stop
   is its first. A hand-maintained list of loops is the thing that goes stale.
2. **Same place means the same whole name**, compared with case, spacing, width and a trailing
   circular annotation in English or Chinese folded away — never by substring. A place called
   "Loop Road" or "Circular Road" is not a circular-service annotation. Two different "Central"
   piers are two places.
3. **No direction switch on a loop.** There is nothing to switch to, so no dead button: the
   line view prints 循環線 / Circular where the switch would be; route-search subtitles use
   the same label instead of an artificial Outbound. A one-way route is not a loop — no return trip is published, which is a
   different fact about a different shape.
4. **"Inbound" is not the return trip** on a loop, because there is no return trip. The terminus
   printed on a row is where the rider boards.
5. **The boarding fare of a late kerb on a loop is not a section fare** merely because the kerb
   is late in the sequence (`fares`, `circular.boundsOf`).
6. **A stop list is not a list of places.** A loop calls at its terminus twice — 37B at Chi Fu
   置富 first and last — and both calls are real, because the last one is the ride home. So a row
   on the line view is identified by its **call**, not by its stop (`routeStops.routeRowKey`),
   and a tap is resolved to a call by the stop key plus the feed's own sequence number
   (`routeStops.callAtStop`). Identified by stop, the two calls were one identity to React, which
   then duplicated the terminus once per re-render — switch to an alternate routeing and back and
   it spawned another copy.

## 3. Fares: what you pay to get on *here*

The number that matters is the fare for the kerb the rider is standing at, not the end-to-end
fare. KMB's own stop list for 1A falls from $8.2 to $5.8 along the route. (`fares.boardingFare`)

Four states reach the screen, because they are four different things:

| state | meaning | shown as |
| --- | --- | --- |
| `full` | board here, pay the whole fare | the price |
| `section` | board here, pay less than the whole fare | the price, marked as a section fare |
| `no-boarding` | the operator sells no ticket at this kerb | a dash — a statement, not a blank |
| `unpriced` | nobody has told us | nothing — never a guess |

Rules:

1. **`no-boarding` is checked first.** It is a statement about this kerb; `full` is a statement
   about the whole pattern. Printing the full fare at a no-boarding kerb tells the rider they can
   board a bus that will not open its doors.
2. **The ordinary KMB/LWB/Citybus book is keyed per (company, number, direction)** —
   `tableKey` — not per catalogue row. NLB is the explicit native-journey exception (§6a),
   and GMB fare records use their own native route/sequence keys. The franchised tables price
   a number, not each of its service types: KMB's 1A charges every variant
   the same, and copying the table per variant would quadruple the payload to say the same
   thing. Where an operator does price a variant differently, the table follows the ordinary
   journey and the row claims no price of its own rather than inventing one.
3. **A minibus fare is a native TD OD record, not a section-name guess.** The builder consumes TD's
   `ROUTE_GMB.xml`, `RSTOP_GMB.xml`, `STOP_GMB.xml` and `FARE_GMB.xml`. Each fare remains keyed by
   native `routeId|routeSeq` and the source's 1-based `ON_SEQ` / `OFF_SEQ`; ordered stop IDs are
   retained next to the matrix. No route-name or fare-section name matching participates in the
   current pipeline. The workflow-local `data/gmb-fares-od.json:od` sidecar is the lossless
   fare matrix, published to the isolated `staging/gmb-od/current.json` KV key. The app's
   existing boarding-fare interface receives only the compact compatibility projection to the
   final stop (`byStop`) from `data/gmb-fares.json`.
   `queryGmbOdFare` in `packages/core/src/gmbOdFares.ts` is prepared for future custom
   boarding/alighting-stop queries, but is intentionally not loaded or called by the app yet.
   It returns only an exact published OD cell, preserves zero fares, and reports ambiguity when
   a repeated stop ID (such as on a loop) needs an explicit occurrence or sequence number.

   3a. **Native stop and fare coverage.** In the TD XML snapshot used for this build, all 1,164
   route-direction keys have route-stop sequences and fares; all 98,146 fare rows reference a
   valid pickup/alighting sequence, and all 4,773 referenced stop IDs have HK1980 coordinates.
   The pickup/drop flags are validated (1=drop-off only, 2=pick-up only, 3=both). Coordinates
   transform from HK1980 / EPSG:2326 to WGS84 using the published seven-parameter datum shift;
   a comparison with TD's GeoJSON coordinates for the same stops differed by at most 0.075 m.

   3b. **Catalogue changes are explicit.** XML-to-GeoJSON route/stop sequences matched for all
   1,164 variants in the validation snapshot. Relative to the prior local index, 12 native
   variants were added and 9 prior variants no longer occur in the TD XML. The builder reports
   those counts; absent variants are not silently retained or replaced with name-matched journeys.
   TD's live GMB ETA integration is unchanged and continues to use `(routeId, routeSeq, stopId)`.

   The old page-scraped fare-table and name-alignment pipeline has been removed. A TD fare cell
   of zero is retained as zero in the lossless OD matrix; it is not turned into a positive fare by
   a fallback or inferred from another destination.

## 4. Jointly operated routes

Joint numbers such as 102, 104, 106, 112, 118 and 171 are run by KMB and Citybus together. To a rider that is **one** line: a 104 is a 104 whoever's bus it is.
Two rows both reading "104" at the same minute is the bug this rule exists to prevent.
(`joint.pairsJointly`, `joint.jointGroups`, `joint.isJointGroup`)

1. **Jointness requires official shared-operation evidence plus unique native crosswalks.**
   TD's combined-agency route records (`KMB+CTB` or `LWB+CTB`) are accepted only when the same
   official `route_id` and `direction_id` each have a complete, unique ordered-stop crosswalk to
   a KMB/LWB native pattern and a Citybus native pattern. Route-number coincidence, terminus
   wording, and stop-pattern similarity alone never classify a route as joint. Under the current
   TD snapshot this produces 84 route numbers. Ambiguous or incomplete crosswalks remain unknown.
   (`scripts/joint-routes.mts` writes `packages/core/src/data/jointRoutes.ts`.)
1a. **Bound correspondence is source-backed too.** `JOINT_BOUNDS`, consumed by
   `joint.jointPartnerBound`, contains only native direction pairs sharing that official
   `route_id`/`direction_id` and unique crosswalk evidence. If one native bound has multiple
   possible partner bounds, no pair is emitted; there is no terminus-name or geometric fallback.
   `search.pairsJointly` therefore merges only a uniquely established partner bound.
1b. **A joint route does not identify the live vehicle.** The stop board keeps each operator's
   live prediction under its own native pattern identity. If the same ETA is published under
   multiple candidate patterns, it stays ambiguous and cannot be followed as one selected bus.
   The official bound table may align route directions, but it never merges or suppresses live
   arrivals based on a timetable or a guessed cross-operator bus identity.
1d. **Joint journey pairing is source-backed.** `jointJourneys.ts` is generated from the official
   combined-agency GTFS route/direction identity only when one native KMB-family pattern and one
   Citybus pattern each have a unique ordered-stop crosswalk to it. The route page uses this table
   to constrain cross-company pairing; stop geometry may describe differences and lay out axes,
   but cannot establish that two patterns are the same journey. Missing, dominant-candidate, or
   ambiguous evidence stays separate/unknown. GTFS remains schedule evidence, never live-vehicle
   identity.
1c. **A line published only at the kerb is a row like any other.** Citybus publishes no
   prediction for most of its lines most of the time, and the builder used to append those
   empty rows *after* the joint grouping, which printed a joint number twice: once with the
   partner's times, once as an empty row. They now join the grouping, so the partner is one
   more company on one row with `No prediction` under it, not a line of its own.
2. **Only franchised buses pair.** A green minibus carrying the same number is a different
   service run by a different company; pairing it invents a through service.
3. **One row, both names on it**, and each departure keeps the operator that actually runs it.
   The search list is where this is most visible: two rows reading "104 · KMB" and "104 ·
   Citybus" were never two routes. `searchRoutes` returns one hit per journey with `operators`
   naming both, merged before the result limit is applied.
3a. **A variant is a journey of its own — unless it is the partner's journey too.** Citybus's
   "Express" or a KMB short-working does not fold into the other company's plain row: it is the
   thing the rider searched for. But one bus is often published twice, once by each company, in
   rows that never name each other: KMB sells 606X's morning short-working from Kai Yip as service
   type 2, Citybus sells the same bus as variant 1, "Morning, from Kai Yip Est". Only the stop
   lists say so, and the official combined-agency GTFS identity plus each side's unique ordered
   stop crosswalk is recorded in `packages/core/src/data/jointJourneys.ts` by
   `npm run joint:journeys`. `joint.jointSameJourney` feeds both search grouping and the route
   page's pairing constraint. A special pairs only when that source-backed identity is unique;
   the partner's missing or ambiguous pattern stays its own row. Geometry can label differences,
   but does not establish a cross-company match.
3b. **One colour for the plate, both colours for its bottom line.** The number's plate keeps the
   stop screen's design: one company's tinted ground with that company's ink, so the characters
   never change colour to suit a two-tone ground. On a joint number that one colour is the company
   working the next **unexpired timed departure**, including the feed's own "KMB Cycle" mark
   when it identifies the partner. If there is no upcoming timed departure, the stop row uses
   the opened stop's primary operator colour and shows no collapsed next-operator badge (§9);
   it does not use an expired last bus or a placeholder remark. That the number is run by two
   companies is the line along the plate's bottom edge, one
   hard-edged segment per company in that company's colour (`ui.plateCompanies`, in a fixed order
   so the same number never paints its segments the other way round). The plate is a glance: the
   number's colour says whose bus is coming, the line says who else runs it. A number one company
   runs has no line at all, and a minibus never gets a partner's segment.
3b-1. **Where no bus is in hand, the plate is painted once.** "Whoever's bus is next" is the
   stop screen's question, and only the stop screen can answer it. A list with no arrivals —
   search results, the line page's own header — has no cycle to read, and taking the colour from
   whichever pattern the row happened to be painted one number half red and half blue: R8's
   shared journeys came out Citybus-blue and the direct run beside them KMB-red, for one line.
   Those places paint a joint number in one fixed company's colour (`ui.plateOperator`, the first
   company in the app's order) and let the bottom edge say both.
3b-2. **One standard pattern per direction, decided across the companies.** Each feed states
   its own ordinary journey — KMB by publishing `service_type` 1, Citybus by publishing one
   pattern without a variant number — and every number in the catalogue has one. A joint line
   needs a single answer for both, and they can disagree: R8's LWB `service_type` 1 is a direct
   run that skips Inspiration Lake, while the journey Citybus publishes plainly — and the one LWB
   numbers 2 — calls there. Reading each company's plainness on its own named both of them
   "Standard", so the page carried two standards and a pill marked violet whose label said
   "Standard". The ranking is measured from the data, not from a company's say-so: the standard is
   the journey the most companies publish as their ordinary one, and among those the one carrying
   the most companies. A direction where nothing is published plainly at all — 102P's and 118's
   tunnel spur, which only a KMB short-working runs — takes the lowest number the operator gave,
   because a page that answered "no standard" would paint that direction's only bus violet.
   (`jointLine.standardEntryOf`; on 162 axes this changes R8 and nothing else.) The words on a
   pill are read off the journey too, never off the row the company on screen publishes: a service
   type is a "Service", a pattern is an "Alternate route", and the same journey reads the same
   from either company's page.
3b-3. **A mark says what is different, not which feed said so.** No mark prints the word for its
   own kind: the operator's words are the whole pill — "✦ Special trip", "✦ Alternate route",
   "✦ Last bus". See §5.1. (`ui.MarkContents`, `lineLabels.markKey`.)
3c. **One line page, not one per company.** Opening a joint number gives one page: naming both
   companies, one direction switch, one stop list. The three sentences on it
   that speak for a *feed* — "lists no time beyond here", "publishes no stop list" — still name the
   one company whose data is behind the page, because that is all they know.
3d. **The direction switch is ordinal: Outbound, then Inbound.** A letter cannot label a joint
   line's directions — the companies letter their bounds independently, so 101's KMB outbound is
   Citybus's inbound, and a pill would name a different journey on each company's page of the
   same line. The two pills therefore carry the same two words in the ledger's order whichever
   page they are drawn on, and where each one goes is carried in its accessible name ("Shau Kei
   Wan → Tsim Sha Tsui (Mody Road)") and by the page heading. A loop has one direction and keeps
   the circular chip instead.
4. **The row belongs to whoever runs the next bus** — the badge, the saved pin and the "departs
   in" follow the bus the rider can actually catch, not whoever sorted first.
5. **The joint-route and journey tables are generated evidence, and they go stale.**
   `jointRoutes.ts` is derived from official combined-agency GTFS route/direction identities with
   unique native ordered-stop crosswalks; `jointJourneys.ts` uses the same identity plus unique
   per-pattern crosswalks. The route/bound table is regenerated with `npx tsx scripts/joint-routes.mts`;
   journey pairs with `npm run joint:journeys`. A changed official feed appears in the generated
   diff. Geometry can describe journeys and layout axes, but cannot classify joint operation or
   match native patterns; neither GTFS artifact identifies live vehicles.

## 4a. One bus is one row

KMB can publish copies of a departure under several service types. On an already-scoped line,
`lines.onePerTime` collapses identical **operator + published ETA timestamp** keys and prefers
the ordinary service. This is a display-copy rule, not proof of physical vehicle identity.

1. Stop and saved departure lists use the same rule.
2. No-time departures get distinct keys; absence of an ETA never establishes a duplicate.
3. Different timestamps remain different departures, even within the same displayed minute.
4. Different companies predicting the same timestamp remain separate departures. This is not
   permission to merge unrelated lines, opposite bounds or neighbouring published pole rows.

## 5. Special departures and alternates — one idea, three attributes

"Special" arrives in the feeds in three unrelated shapes, and treating them as one is what put
violet badges on ordinary buses. (`specials.remarkKindOf`, `isSpecialDeparture`, `specialWords`)

The remark is classified before it is used:

| class | example | special? |
| --- | --- | --- |
| `operator` | "Operated by KMB" | no — an operator mark, never text |
| `schedule` | "Runs on Mondays to Fridays only" | only on a bus that is special for another reason |
| `service` | "Special Departure", "Departs from Exchange Square", racecourse, short-working | **yes** |
| `status` | "The final bus has departed from this stop", "Scheduled bus" | **no** |
| `null` | anything else | no |

That is the whole of the classification, and it is the only place it happens. There used to be a
second answer beside it — `specialVerdict`, with four reasons of its own (`service-type`,
`pattern`, `kerb`, `departure`) — which the app no longer asked. Two vocabularies for one
question is where the answers drift apart, so it is gone.

### 5.1 A label says what is different, in the operator's own words

A violet pill that says only *that* something is different leaves the rider guessing whether the
bus, the route or the timetable is the exception, so a label always prints what the operator
published about it — 「特別班次」/“Special trip 2”, 「經鶴咀班次」/“via Cape D'Aguilar”, “Last bus”.
It does not print which of the three feeds the words came from. It used to: 「班次」/“Service” for a
KMB service type, 「走線」/“Pattern” for a Citybus variant, 「備註」/“Note” for a remark. That word
told the rider where the app had read the difference, which is the app's business, and it was the
one thing on the pill that changed when the same bus was described by the other company — 110's
special read “Service · Special trip” from KMB's page of the line and “Pattern · Alternate route”
from Citybus's. A difference is a difference: the sparkle says one exists, the operator's words say
what it is. (`lineLabels.lineMarks`, `ui.MarkContents`)

| reason | what the operator published | example label |
| --- | --- | --- |
| `service` | KMB/LWB `service_type` other than 1; a minibus run the operator named | 特別班次 2 / Special trip 2 |
| `pattern` | Citybus's second, third… published stop list | 經鶴咀班次 / via Cape D'Aguilar |
| `departure` | the remark on *this* trip | 由交易廣場開出 / Departs from Exchange Square |

Where the operator named nothing (every KMB service type), the plain wording is used —
「特別班次」/“Special trip”. No name is ever invented, and KMB's open data has none to borrow:
`/route/{route}/{bound}/{service_type}` publishes the number, the origin and the destination of
each journey and no word for the service type, so the count is the fallback.

**The count is a series, not a code.** A number with more than one special journey numbers them
1, 2, 3 in the operator's own order (`variants.ordinalAmong`), and a number with one gets no
number at all. It is not `service_type`: KMB files 110 under 1, 2, 5 and 6, so numbering by code
left a picker reading “Special trip 2”, “Special trip 5”, “Special trip 6” — three journeys a
rider cannot count, in a code with gaps. The count covers only the named alternatives: the line
page's switch also has a plain “Standard” option, which does not use up a special number. R8 —
whose LWB service type 2 *is* the line's standard — therefore reads “Standard”, “✦ Special trip”,
not a stranded “Special trip 2”. At a kerb the mark is the attribute alone (“✦ Special trip”): a
number exists to separate pills with nothing else between them, and a departure's own row already
says where that bus goes and when. The reason is still carried, because it is what tells the app
which of these three questions a mark answers, but it is not printed: two marks that read alike
are therefore one pill, and `lineLabels.markKey` — the sparkle and the text, not the reason — is
what dedupes them.

The line page's switch draws the same mark, not a second version of it: its special journeys are
pills whose contents are `ui.MarkContents`, the element `MarkPill` itself uses, so 101's KMB
short-workings read ✦ Special trip and 722's Citybus patterns read ✦ Alternate 1 — one
appearance for three attributes that mean the same thing to a rider. Violet there is not a
selection state: it says what the bus is, so it shows whether or not the pill is the one on
screen, and being on screen is the tint behind it.

### 5.2 A label rides on the departure it describes

A stop is a list of times, and a heading above them says the wrong thing about the ordinary bus
three rows down. So the marks belong to departures: the next bus's label sits inside its own row,
under the destination, and each later row in the opened panel carries its own.

Two cases the feeds force:

1. **The whole line is the exception** — a minibus run the operator named for the route, a Citybus
   kerb only one pattern calls at. Every departure carries the mark, because every departure at
   that kerb is that run.
2. **There is nothing predicted at all** — a saved line, a kerb before the next bus. The row shows
   what it is, so the label does not wait for an arrival.

A closed row prints the marks of the bus it is counting down to. When nothing is predicted there is
no bus to speak for, and then it prints the line's own.

**One row per line and direction, one destination per departure.** The patterns of a line travelling
one way from a kerb — each KMB service type, each Citybus stop table, each NLB journey — stand in a
single row, even where they end at different places. The row prints the first upcoming departure's
destination, re-read as the clock moves, so the heading always names the bus the countdown counts
down to; a departure whose own pattern ends elsewhere carries its terminus on its own row in the
opened list, beside the violet mark that names its pattern. Splitting the row by terminus printed
the same line once per place it can be reached by from that kerb. Opposite directions stay separate
rows (§1, §6).

**A kerb is not the only evidence.** For a long time this section ended by accepting a hole: at a
kerb the ordinary service also calls at, two Citybus patterns stand side by side, `alternateIndex`
can name neither, and their times were printed as one unmarked row — an ordinary 969 and its night
service at Tin Shui Wai Park, five buses, none of them saying which was which. The kerb was not the
only thing the feed says. Every Citybus prediction carries `seq`, the position of this kerb in the
call order of *the pattern that bus is running*, and the catalogue carries each pattern's call
order. At that kerb the ordinary 969 reports 8 and the night service reports 16, because the night
service calls at seven more kerbs before it gets there. So a departure is placed on the pattern
whose list has this kerb at that position (`variants.patternSeqIndex`), and it is that pattern's
mark it carries — 19:11 and 19:32 sparkle, 18:54 does not.

**What is still deliberately not marked.** A position that fits more than one pattern. Two
alternates that share a prefix have the same position at every kerb they share, and there the
answer stays "unknown" rather than becoming a guess: a violet pill that might be the all-day
service is worse than none, which is the rule both companies' sides settled for remarks. The plain
row is never returned either — the ordinary service is not an alternative to itself — and where no
pattern fits the position at all (a sequence from somewhere else entirely) nothing is claimed.

### 5.3 The rules, in the order they apply

1. **A `service_type` other than 1 is special, taken as given.** It is the operator's own
   structural statement, not our reading of a sentence. A Citybus numbered pattern is the same
   statement made the only way Citybus can make it, and gets the same treatment.
2. **A status remark is never special.** Marking the ordinary service violet is worse than
   printing nothing.
2a. **A note about the days is a property of the route, not of a departure.** A weekday-only
   route is not a special one on a weekday, so "runs on Mondays to Fridays" on its own earns no
   violet and is not printed. On a departure that *is* special — a `service_type`, a Citybus
   pattern — the same sentence is the operator explaining why that journey exists, and there it
   is the label.
3. **A copy is not a special.** When a variant publishes the same buses as the ordinary service
   — equal list length, every time within 60 s, spread within 15 s — it is the ordinary service
   listed twice and is folded in. A single near-time pair is not enough evidence: with one sample,
   the offset always has zero spread, so two different buses scheduled close together are
   indistinguishable from a copied prediction. A one-item list is folded only when its timestamps
   are exact; a non-zero offset needs a multi-arrival list to demonstrate the same drift. An
   earlier live-feed audit observed this behavior for 60 of KMB's 288 special variants. The
   survivor is the ordinary one: a rider wants the row they can board. (`specials.sameDepartures`,
   `lines.dropCopies`)
4. **Patterns of one line and direction are one row, wherever they end.** Route 5C at TST Star Ferry
   lists service_type 1 and 2 with the same times, and a short-working pattern ends at a different
   place from the ordinary service at the same kerb; both are the one row. The patterns stay
   available in that row (the variant filter acts on them, each departure keeps its own destination,
   and the violet marks above tell the patterns apart); only the row per terminus is gone.
   (`lines.rowsOf`, keyed on the line alone)
5. **The words are the operator's.** Where the operator named the pattern, that name is the
   label; where it named nothing, the plain wording. A shouted remark is de-shouted and nothing
   else about it is rewritten.
5a. **Only a kerb can name a pattern, and only when it belongs to that pattern alone.** The
   build works out, per number and direction, the stops only one pattern calls at
   (`onlyStops`); a bus of that number standing at one of them can only be that pattern, so
   every departure there carries its name (`variants.alternateIndex`). Everywhere else the row
   says nothing about patterns — see §5.2. KMB does not need this: its feed states a departure's
   `service_type` outright, and the departure carries its own mark.
6. **One attribute, one pill.** Two sources saying the same thing (a kerb naming a pattern the
   feed also remarks on) print one label, deduped by attribute and words.

### 5.4 One provision across operators

The minibuses are the operator whose specials used to go unmarked, because their runs are named
rather than numbered and the remark classifier only knew the franchised buses' vocabulary. The
classifier now carries the minibus words too (`Short working`, `Express service`, `Morning
departure (…)`, `Special departure (not via …)`), so a minibus special gets the same violet, in
the same shape, as a KMB one.

What stays grey, in the operator's words, is a name that says *when* the ordinary route runs
rather than what is different about the journey: “Supplementary service”, “Overnight service”,
“Night service”, “Holiday Schedule”, “Busy Hour”. A named attribute is printed; only an exception
is violet. Catalogue rows use this same classifier, so a whole bound of timetable descriptions is
no longer turned into a list of violet specials (§5.6b).

### 5.5 A minibus is named by its region

The department publishes a green minibus route under one of three regions — 港島區專線小巴,
九龍區專線小巴, 新界區專線小巴 — and the region is part of the number's identity: three regions
publish a route “69”. Wherever the app names the operator of a minibus it names the region
instead of the bare word “Minibus”: the stop view, the saved board, the line page, the search
results. (`ui.operatorName`, `ui.regionName`, `stopIndex.gmbRegionOf`)

The build collects minibus variants only from the GMB source's explicit `gmbRoutes` field,
never the shared `routes` property used by Citybus and other builders. Every GMB entry must
have positive integer native `routeId` and `routeSeq`, a published region (`HKI`, `KLN`, `NT`)
and a nonempty code. Duplicate native journey keys or malformed entries fail validation;
`--routes-only` enforces the same check. The shipped minibus route catalogue must match the
stop index's native journey keys exactly. A franchised bus route must never be relabelled as
a minibus because it appears in another source's route array. These are source/identity rules,
not route-number exclusions: legitimate same-number routes, both directions and specials remain.
Absence from the ETA catalogue alone is not proof that a TD-published minibus was withdrawn.

### 5.5a No running-now sentence in the line view

The line view does not display a "Running now: …" sentence or poll route-wide running-pattern
status solely for that sentence. Published variant switches, pattern descriptions and
per-departure information remain unchanged.

### 5.5b Following a selected departure

Following uses the tapped arrival's native journey: KMB/LWB direction and service type,
NLB direction and `routeId`, or minibus `routeId` and `routeSeq`. A missing catalogue row keeps
those identifiers in the fallback; it must not select another journey with the same number.
Citybus timeline observations on multi-pattern lines use the same resolver (integrated Steps
1–8); only observations resolved to the selected pattern can contribute a time. Stop-list
cache keys include `routeId`, sequence, service type, variant and any baked stop list. Timeline
cache keys also identify the rendered call list and competing variants.

#### Pattern resolution: operator-native first, GTFS fallback

Resolve the operator's own route, direction, service type or variant, stop, sequence, and
published destination evidence before consulting a schedule. If that native evidence uniquely
identifies a matching pattern, keep it; GTFS must not veto or replace it.

Schedule fallback is operator-specific and is defined in **one place only**: the integrated
decision procedure (Steps 1–10) and the situation → action matrix in
[GTFS pattern evidence § Resolution rules](gtfs-pattern-evidence.md#resolution-rules-normative).
Steps 1–10 are the only rule identifiers (historical `PR-n` labels are retired); product code
and other documents must cite the step rather than restate a rule here, so a situation never
has to be decoded from two places.
The product-level consequences are: a KMB ETA advertised under one `service_type` keeps its
native pattern and is never reassigned by schedule, getschedule or origin evidence; a confirmed
local follow ID may only carry an already-selected pattern to the exact downstream event
(Procedure Step 4) and is not tied to real-time tracking — a scheduled-only departure may mint
and carry the same ID at the confirmed first call, with the same exact stop, call and
published-time match required downstream; and known jointly operated bounds use their verified
canonical joint key while unrelated routes, bounds or operators are never compared as pattern
alternatives (Procedure Step 2).
The primary implementation is
`packages/core/src/departureResolution.ts` and `apps/web/src/data/lines.ts`.

Predictions are keyed by operator, native stop ID **and call sequence**. Repeated visits are
separate calls, queried once per pole where appropriate. KMB's route-level sequence is retained;
other feeds must identify the visit before a pole's prediction is assigned to repeated calls.
If they cannot (including NLB's sequence-less batch feed), leave those calls unpredicted instead
of copying one pole's times to both laps. A repeated tapped stop requires an exact published
sequence; a sole native-stop match still wins over differing ETA/list sequence numbers.

The line view uses **best-effort matching** to carry the tapped departure through both earlier
and later calls while their predictions remain current. The heading retains the original
selection, while the selected call's current prediction may update. Capture only the tapped
native journey/call's prediction window, never the other company's joint arrivals or another
service type. A refresh at the same call requires reciprocal unique nearest timestamps and a
runner-up margin of at least
15 seconds or the drift itself. Drift is limited to 45% of the neighbouring headway and at most
three minutes; an isolated prediction allows at most one minute. A scheduled-only anchor (a KMB
“Scheduled Bus” row or an NLB timetable row) renews by exact membership only — a static timetable
never drifts, and a row that vanished from the window is another story, not a drift. Large,
competing or crossing changes stay unmatched rather than silently rolling onto the next departure.

The line view traces both sides of a middle-stop tap while the selected departure is still
current. Earlier route calls may show their own published ETAs only when those times are still
future and a unique reverse, order-preserving window match connects them to the tapped departure;
ambiguous, missing, or already-passed calls stay blank.

A timetable reprints times instead of measuring them, so the two readings of a window can
disagree there in a way they never do on a live feed. Two departures can share one published
minute, and the by-time alignment then has no unique answer while the queue still does. The
reading is therefore chosen from the evidence, not declared by the app: when a watched time
survives into the new window while the row around it changes, the feed reprints in place, and the
queue (the only order a reprint carries) must name the same minute as the by-time alignment.
Otherwise time is the default and the queue position is only a veto. At the middle call, where
the chain has no pace yet, a queue position lower than the departure's own is the bus behind it,
never this departure: buses on one route do not pass each other. A call that publishes no time at
all is no data and is reported as such. After the selected call has passed, the
trace continues from remembered downstream calls and does not revive upstream predictions. The
forward chain then proceeds as follows. A downstream call first updates through the bounded
same-call continuity above from the previous snapshot. If that check fails, a previously known
call stays a gap; it must not be replaced by another bus. A newly matched call compares two
independent readings of the same evidence. Operators publish the next buses at a call in arrival
order, and a bus keeps its place while it travels, so the departure's queue position and its
recent segment pace are one reading.
The mandatory unique counterpart among all maximum-overlap, order-preserving window alignments is
the other. A queue position that continues the departure's own pace by a decisive five-minute
margin wins, because window alignment can pair a call with a bus that only entered the window at
this stop. Otherwise the forced counterpart decides; with a pace reading whose margin is not
decisive, the queue position breaks the tie, preferring the same rank, then a lower rank (an
ahead bus finished before this departure). Rank alone is not evidence: without a pace reading for
this call, the same queue slot may belong to another departure — and a static timetable never
drifts far enough to reveal the mistake — so the call stays a gap until the forced alignment names
exactly one counterpart or the bracketing elimination names exactly one candidate under the pace
reading. The elimination path always requires that reading: an uncorroborated bracket singleton
(typically the far edge of a feed that lists only the tracked buses, e.g. the KMB route-eta tail)
is another departure's time, not this one, and the call stays a gap. When a pace reading exists, the reading is
only good to the same drift bound the same-call continuity uses — 45% of the neighbouring headway,
capped at three minutes (three minutes when the last resolved window is isolated) — and every pace-based
adoption must honour it: a candidate beyond the bound is another departure even if it beats the
runner-up decisively, a counterpart forced as unique by a far-away candidate is no counterpart at
all, and a bracket single candidate beyond the bound does not print. A static timetable never
drifts far enough to reveal the mistake, so an uncorroborated call whose only candidates lie
outside the bound stays a gap. Every candidate must be no earlier than
the previous resolved call. The chosen value is one of the operator's own timestamps; no value is
interpolated, averaged, or speed-estimated.

A gap is a fact about the departure, not an empty slot in a queue. Once a call has published
predictions without this departure's own time, the departure has left that call: it may be
re-attached only while the row's reappearance is still the same bus's republished number, bounded
by the shared three-minute departure grace and by how far that bus's own time could have moved. A
row that comes back later is whichever departure now holds that slot — the following bus on a
narrow headway — and is never printed as this one. The chain also stops reading a call once the
departure's own pace (or its last recorded estimate for that call) says the bus should have been
there more than that grace ago. These rules hold whether a call is entered from the tap, from a
recently matched call, from the queue, from elimination, or from the reverse pass.

A gap at one call never blanks the calls after it: the next call continues from the last call
that was resolved. Every downstream call with a compatible, current published time can be
considered; there is no total elapsed-time cutoff from the tapped departure. Genuine missing
evidence — a failed lookup, an empty window, or no candidate compatible with the matching and
pace rules — remains a gap. No earlier/later departure label or dividing notice is drawn. These matches infer one physical bus
from the operator's published order; they are not GPS tracking. Each time keeps its tooltip and
accessible status, and failed lookups are distinguished from missing predictions.

Three statuses are distinct and must stay distinct. A **live** time is the operator's real-time
prediction. A **timetable** time is the operator's own published schedule for that call — KMB's
“Scheduled Bus”, NLB's no-GPS row, a minibus “未開出” row — carried with the same matching rules but
never presented as tracking; in the line view it is coloured as a timetable time and its accessible
status says so. A **gap** is either `no-times` (the call published nothing) or `unmatched` (the call
published times, none of which can be shown as this departure), and the two are labelled
differently because only the second is a mismatch to investigate. A followed chain never upgrades
a timetable reprint to a live arrival, and a tapped timetable departure says so in its heading
rather than leaving the rider to infer it from the colour.

After the tapped call passes, continue from a recently matched upcoming call rather than switch
to a later bus back at the original stop. A missing current anchor must not erase independently
supported matches. Ambiguous repeated visits still require native call evidence.

Timeline answers older than one minute or in a failed-query state do not supply current ETAs.
Clock ticks do not renew evidence age. Remembered future matches can seed continuity for at most
three minutes; current predictions are retained across the full published stop list and dropped
once they have passed. Reset this memory when the native journey, tapped call or selected departure
changes. Fares, stop grouping, joint-feed scope and stop-row plate behaviour remain unchanged.
The stricter trace primitive keeps its separate 90-minute default, but is not the line view's
selected best-effort mode.

### 5.6 The violet appears wherever a row about that line appears

* the **stop view** — under the next bus's countdown, and on every later departure's row;
* the **saved board** — the same labels, computed from the pin and the catalogue so they do not
  wait for an arrival, and shown on the row when nothing is predicted;
* the **line view** — beside the operator name, saying which pattern or service this row is, and
  saying it with the verdict of the journey pill that is pressed. The plate does not decide for
  itself: a joint number elects one standard per number, so a row that is a plain `service_type`
  1 for its operator can still be the number's alternate (R8's direct run), and a plate that
  asked the row and a switch that asked the ledger answered differently — one page violet over a
  violet pill, its sibling bare, the same journey described in two sets of words. The plate
  therefore takes the pill's verdict, and both spend the same `journeyName` (§5.6a): the
  operator's own description where one was published, the variant's own label where none was.
  A standard journey wears no violet, in either place;
* the **search results** — one violet pill under the destination, carrying that same
  `journeyName`, so two patterns of one number are tellable apart before the rider opens
  either. A pattern remark that only describes the route ("Circular", "Express") is a grey
  caption, not a journey name;
* the **variant pills** — when the line has a choice, every journey gets a selector pill. The
  standard pill reads “Standard”/「正常班次」 without violet; named alternatives use the same
  description-first `journeyName` and violet mark (§5.6a).

### 5.6a Shared journey names and the line-view selector

The ordinary journey still has no shared `journeyName`: `variantName` and `variantLabel` return
empty for it, and it has no violet mark. The line view's variant selector is the one explicit
presentation exception. When a bound has more than one journey, it includes every published
journey: the standard is a plain “Standard”/「正常班次」 choice, and named alternatives keep the
operator's own description first, falling back to their variant label. This restores the earlier
line-view control behavior without turning the standard into a violet exception or naming it on
other screens.

* the **line page's variant switch** lists all journeys in the bound, standard first. The ordinary
  option uses the selector-only `stop.standard` label and no violet; each nonstandard option uses
  `journeyName` (operator description first, then “Special trip”/“Alternate route” as needed) and
  keeps its violet mark. A line with just one published journey has no switch because there is no
  choice to make;
* the **joint switch** also includes every journey, with the ledger's standard first and labelled
  “Standard”. Named alternatives prefer the description from the deterministically chosen
  realisation, then the variant label, so their pill words do not change with the operator page;
* **one shared journey name** still governs search results, the line plate and the service-type
  chips. `journeyName` asks the bound's standard verdict first (§5.6b), then returns the operator's
  own description where it published one ("Short working", 「經鶴咀班次」), the variant's own label
  where it did not ("Special trip", "Alternate route"), and the empty string for the standard.
  The line-view selector alone maps that empty result to “Standard” as a navigational choice, not
  as a journey mark;
* the **stop-board Follow action** is available only when the app resolves one route automatically.
  Ambiguous departures remain visible, but the stop view does not ask riders to choose a pattern;
* the **service-type chips** above a kerb's departure list remain the named alternatives only;
  “All” already includes the ordinary departures;
* a **search result** draws one violet pill with the journey's `journeyName` under the
  destination, and prints no journey name in the grey caption beside it. The pill wraps rather
  than truncating a long description. A timetable description such as "Busy Hour" stays a grey
  route note, not a violet name (§5.6b); the old `search.normal` fallback called the ordinary
  row "Normal"/「正常」 and remains removed;
* `variantName` (`apps/web/src/ui.tsx`) and `variantLabel` (`packages/core/src/variants.ts`) still
  return the empty string for `kind: "standard"`. `stop.standard` is used only by the line-view
  selector; the `route.variant.ordinary` and `search.normal` stand-in keys remain absent.

“Standard” is therefore a line-view choice label only. It is never a violet mark, search name,
stop-board chip or substitute journey name.
### 5.6b Every line bound has a standard

A bound is one published line in one direction: `operator:number:bound` for the franchised
buses, and a minibus's own `routeId:routeSeq` because its number is not an identity (§1). Each
bound has at least one standard departure or pattern. The web app does not invent one; it
classifies the journeys the feed already published (`variants.isStandardVariant`, measured from
the complete bound through `entriesOfBound`).

1. **A description is not by itself a special.** The words say whether the journey differs.
   “Short working”, “Special departure”, “not via …” and “Express” describe a departure that
   differs; “Overnight service”, “Supplementary service”, “Busy Hour”, “Circular route”,
   “Operates on specified days only” and Citybus's “Express”/“Circular” route remarks say when
   or how the ordinary route runs. The latter are standard, so they are not violet journey
   names. Where the operator published such words, search keeps them as a grey route note —
   the same treatment Citybus pattern remarks already had — rather than deleting the words or
   turning them into a pill (`domain.remarkKindOf`, `core.remarkKind`, `StopSearch`).
2. **The feed's plain row is the standard.** No `special` flag, no numbered Citybus/NLB stop
   list, `service_type` 1, and no description of a different journey. A bound may publish more
   than one such row; all of them are standard and all are unnamed.
3. **A bound with no plain row elects one published row.** Some bounds publish only named
   specials — NLB 7S, GMB 22S, CTB 101X inbound. Calling all of them special leaves the bound
   with no standard at all. The first journey in the operator's own numbering is that bound's
   baseline: lowest `service_type`, then pattern number, route id, route sequence, then published
   order. Its shared journey name is empty and it wears no violet; the line-view selector calls it
   “Standard” only as a plain choice label, while the later published rows keep their special names.
   This is the same tie-break §3b-2 uses for a joint direction where nothing is published
   plainly, applied generally instead of by route or screen.
4. **The verdict needs the whole bound.** A search result limited to six rows or an incomplete
   candidate list is not evidence that no standard exists. Search passes the complete catalogue,
   the line page passes every variant of the opened direction, and the stop board passes the
   catalogue's bound for a resolved departure. `journeyName` asks this verdict before spending
   the operator's description, so a schedule note on a standard row cannot become a violet name.
5. **The selector label is scoped.** The elected standard stays unnamed in `journeyName` and
   wears no violet. The line-view selector alone uses “Standard”/「正常班次」 as a plain choice
   label when multiple journeys exist; it is not a shared journey name. Search, the plate and
   ordinary service-type chips receive no standard tag or stand-in, and a single-row bound still
   has no selector. The stop-board Follow action is available only when the departure resolves to
   one route automatically.

This fixes the misclassification at the source: those patterns and departures were standard in
the published data, but the app had called every described row special. No new bus, stop list,
fare or timetable is created to satisfy the rule.

## 5.7 A search lists what it found, not what won

Two rules, one idea: a query is a question about a family, not a demand for a single winner.

* **a number typed in full leads, and does not end the list.** `codeMatchList` puts the rows whose
  code *is* the query first — all of them, because 101 has four outbound journeys — and holds
  slots back (three) for the numbers that merely contain it. Typing "970" therefore lists 970 and
  then 970X and X970, which are different buses along the same corridor. The reserve exists so
  that a number with nine published rows cannot push its neighbours past the cut; when there is
  no neighbour, the number takes the whole list.
* **one place is one place, however many of it the operator wrote.** Name matching compares word
  *stems*, so "Holford Gardens" (the minibus stop) and "HOLFORD GARDEN" (the KMB and Citybus stop
  at the same kerb) are answers to either spelling. Without the fold, a rider typing the name off
  one sign was told the stop did not exist. The letter mask that rejects names cheaply uses the
  stemmed letters too — otherwise the stemmed comparison could never run, because "gardens"
  carries an `s` that "garden" does not publish.
* **word fragments and initials can be mixed in one query.** Stop names and route origins/
  destinations share the same scorer. `cen fp` / `cenfp` finds Central Ferry Piers; `hk uni`,
  `hkuni`, `hongk ust` and `hongkust` can find Hong Kong University of Science and Technology.
  Each query token may be a word prefix or an ordered run of full words, word fragments and
  initials. Inside a compact token, a partial word needs at least three letters; shorter
  prefixes use spaces (`hk un`). Whole short words and one-letter initials remain valid.
  This keeps `hkust` from matching HKU Station by cutting Station down to `st`.
  Function words such as “of”, “and” and “the” are optional in both the query and the name.
  New expansions follow consecutive meaningful words, in order, starting anywhere in the name;
  they are not arbitrary character subsequences. Existing loose, unordered multiword-prefix
  matching remains as a weaker fallback.
* **a query can name a number, a place and a company at once.** `parseRouteQuery` reads the
  company words a rider types — KMB/九巴, LWB/龍運, Citybus/城巴 (and “city bus”), NLB/嶼巴 and
  大嶼山巴士, minibus/GMB/小巴 — and, only inside a phrase that also says minibus, a region
  (“NT GMB”, 新界小巴, Kowloon minibus, HK Island minibus). What is left is read as a route
  number plus the place around it: “KMB 5C Tsim Sha Tsui” lists only KMB 5C journeys whose
  published origin or destination matches, “23 Wan Chai” only 23s that reach Wan Chai, and
  “NT GMB 69” the New Territories minibus 69 rather than the two other 69s. `searchRoutes`
  applies the company and region as filters and `codeMatchList` still keeps the typed number at
  the head. Every named part must hold: a number with no matching place returns no rows rather
  than every route with that number, and beside a place a route whose number merely *contains*
  the typed digits is not offered — the place has to match the terminus in order, not by the
  loose “every word somewhere” fallback. The same words are also read whole as a place, so a
  terminus whose name ends in a number (“Central Pier 3”) still answers, and the number inside it
  is not treated as every route with a 3 in it. A company or region without a number or a place
  is a filter waiting for a term: the panel asks for the missing half instead of listing the
  company's catalogue. Long Win follows the plate the app prints, so “LWB A41” finds it and
  “KMB A41” does not; and a minibus region the directory cannot place never satisfies the
  filter. Origins and destinations are matched in every published language, so 堅尼地城 finds
  the routes whose terminus is “Kennedy Town” and vice versa. Stop-name search is otherwise
  unchanged: it receives the query with the company words taken out, so “KMB Central” still
  offers the stops called Central rather than searching for the letters k-m-b in a stop name.
* **the words around the number and the place are read as words, not as text to match.** Riders
  wrap the same three parts in the words they would say out loud, so `parseRouteQuery` also reads
  the words that carry no information of their own. Connectors — `to`, `towards`, `via`, `going`,
  `at`, `for`, `direction`, `route`, `line`, `rte`, `service`, `no`/`number`, `bus` — and their
  Chinese counterparts (去, 往, 至, 到, 向, 經/经, 途經/途经, 開往/开往, 號線/号线, 路線/路线, 方向)
  are dropped from the place, so “5C to Tsim Sha Tsui”, “No. 5C”, “5C via Mong Kok” and “5C號線”
  ask what “5C Tsim Sha Tsui” and “5C” ask. Chinese writes these words onto their neighbours, so a
  connector glued to a word is peeled off it rather than dropped whole: “往尖沙咀” is 往 + 尖沙咀,
  “5號線” is the number 5 wearing its marker, and “城巴10號線 去堅尼地城” is Citybus 10 to Kennedy
  Town. A route marker is peeled only off a word that carries a number — “循環線” and “維港1號” are
  names of their own — while a direction word is peeled off a place as well, because “屯門方向”
  names where the route is going. The list of dropped words is deliberately short: every entry
  must be a word that cannot occur inside a published terminus. `and`, `near` and `via` stay,
  because the catalogue publishes “Airport (Cargo and Catering Area)” and termini that say “near”
  or “via a road”; “to” is dropped and “To Kwa Wan” is still found as “Kwa Wan”.
* **a company and a number typed as one word are still two words.** English is normally spaced, so
  “kmb5c”, “citybus10” and “minibus69” were read as numbers named KMB5C. The company name is
  split off the front when the rest of the word is a route number on its own, and the same split
  is applied inside Chinese, which is written without spaces at all: “九巴5C” is KMB 5C,
  “九龍小巴69” is the Kowloon minibus 69. A region may also follow the minibus word instead of
  preceding it (“GMB NT 69”, “gmb 69 nt”), but only when a route number follows the region word —
  “gmb kowloon bay” is still a minibus to a place called Kowloon Bay. A number written onto the
  front or the back of a Chinese place is likewise a number (“中環5C”, “城巴10堅尼地城”), while a
  Chinese name that counts its own piers keeps its digit: “中環3號碼頭” is the pier, so it is read
  as a place with no number reading at all, and the search for it returns Citybus 12 rather than
  every route whose number contains 3.
* **literal answers stay ahead of abbreviation expansions.** Exact names, literal prefixes,
  substrings, whole compact names and existing acronym matches retain their stronger tiers.
  Ordered mixed expansions precede the loose multiword fallback. Exact/prefix route-number
  ranking, operator fairness, stop grouping and distance tie-breaking are unchanged. Names and
  query tokens are prepared once per index/keystroke; memoized failed states avoid generating
  exponentially many abbreviation strings.
* **a row and its opened stop have the same scope.** Nearby, search, and route-stop
  navigation use one canonical partition of the directory, not a newly assembled place around
  the selected pole. Operators are separate by default, including KMB/LWB labels. Only an
  explicit, source-confirmed `sharedPoleId` permits a cross-operator row; identical coordinates,
  names, routes or bearings do not establish a shared physical pole. No such IDs are inferred.
* **no distance or heading requirement for group membership.** Same-operator poles require
  matching **full named locations**, ignoring pole codes, case, punctuation and the supported
  BBI/interchange abbreviation. A full-name match in any corresponding language is sufficient;
  every pair must match. A shared road prefix before a comma does not make different landmarks
  one location. This stricter membership matcher is separate from the existing local
  street-suffix aliases used for joint-feed matching and published-sequence interpretation.
  There is no maximum pair distance, overall span, geometric heading tolerance, or chain-link
  connectivity requirement. Missing, opposite or differing geometric/compass headings do not
  split an otherwise qualifying group; no neighbour heading is inferred. This deliberately
  permits matching full-name poles at geographically separate locations to group. Legacy
  `withinM`/`sameNameM` grouping options are deprecated and ignored; `maxMeters` still
  controls nearby-list inclusion.
* **published shared-route direction still governs compatibility.** A shared route's
  unambiguous opposite bounds leading to different destinations, or conflicting unambiguous
  shared-route evidence, prevent merging. Some matching overlap is enough; unrelated routes
  need not match. A service observed in both bounds, circular/repeated-stop patterns, distinct
  short-working destinations in the same bound, and opposite bounds with the same destination
  are inconclusive, not opposition. Missing, disjoint or inconclusive route evidence does not
  create a heading requirement. No majority vote or intermediate pole may bypass a pair's
  opposing/conflicting published route evidence. Every pair must pass the operator,
  full-name/confirmed-physical-pole and route-compatibility checks.
* **canonical, largest-clusters-first partition.** The deterministic partition is computed for
  the complete directory, independent of search pools, viewport or selected pole. There is
  a maximum of **12 poles per group**. Choose the largest valid cluster first, then the
  next-largest, comparing descending size profiles; this takes priority over the fewest rows.
  Equal size profiles minimize total within-group pairwise distance, which remains a tie-break
  rather than a membership restriction. Equal-score ties use stable identities, not input order
  or user location. Capacity limits start another group and never discard a pole. Candidate
  groups are streamed with safe profile/cost bounds; the objective remains exact, not greedy.
* **confirmed terminals retain the same-operator route-direction exception.** Compatible-name,
  same-operator confirmed terminal/interchange platforms may group despite differing published
  route directions. Published sequence endpoints and terminal names establish terminal evidence;
  multiple endpoints alone cannot turn a through roadside pole into a terminal. Explicit shared
  physical-pole confirmation permits cross-operator membership but does not grant this
  same-operator terminal exception. Stop titles omit pole codes and generated operator/native-ID
  suffixes after grouping; meaningful location qualifiers remain. Internal operator/native-ID keys
  are retained, and every line retains its published destination. The long merged-pole description stays hidden.
* **original direction evidence is built from published sequences.** `scripts/build-pole-evidence.mts`
  reads the published KMB/Citybus stop orders in `fare-stops.json`, all Citybus variant stop
  orders, and NLB journey stop orders. It skips too-close neighbors and sharp bends, and
  retains a bearing only when observations agree. It also records operator-qualified route
  memberships, all bounds observed at each pole, normalized published journey destinations
  (from the route catalogue where available, otherwise the published final-stop names), and
  circular/repeated-stop ambiguity. Unrelated operators' identical route numbers do not become
  shared-route evidence. Different short-working termini in the same bound, or opposite bounds
  sharing the same destination, are inconclusive rather than proof of opposition. Minibus stops
  without published route memberships have no route-direction veto; matching full names and
  operator/physical-pole rules still apply. Bearings remain available to the separate local
  joint-feed query rule, not group membership. Refresh paths rebuild this optional metadata,
  and its content hash invalidates the browser's cached directory.

### Clock-based departure grace

The shared departure grace is **three minutes after the current published ETA**. A live
prediction can read “Due” through that boundary; once it is more than three minutes past,
it leaves upcoming lists and a standalone display reads “No prediction”. Scheduled times
keep their clock-time format rather than becoming live countdowns, and expire at the same
boundary. Sorting and prediction following use the same shared expiry constant; matching,
continuity and repeated-call protections are otherwise unchanged. A feed update can revise
the ETA; this grace is not evidence that a vehicle remains at or has departed from the stop.
There is no additional seven-minute last-bus notice or inferred departure wording.

## 5.8 A place screen stays one list

The screen §5.7 opens holds **one flat list sorted by the next unexpired bus**, re-evaluated
as the clock advances, with timed lines first and no-prediction lines last: no operator sections,
kerb sections, or separate NLB section. Scope is the selected canonical operator/pole group
from §5.7, not every nearby bus. The nearby-list radius still filters which groups appear;
when any member qualifies, the whole canonical group is opened, including distant members.

A matching joint-route partner is the one cross-operator arrival exception. **A common name,
route and short distance do not establish the same boarding call.** Build-time matching aligns
both companies' published stop sequences for each canonical joint route/bound, in order and
one-to-one. Local candidate pairs must satisfy the existing 40 m, compatible-name and published
direction checks (bearing fallback only when inconclusive). Starting calls match starting calls,
not a following roadside stop; terminal-name qualifiers may be folded for two starting calls.
Alignment maximizes matched calls, then minimizes pair distance. A pair must be forced by a
published-pattern alignment, not merely appear in one possible optimum. Conflicting or equally
optimal counterparts are left unpaired, never guessed. Only reciprocal, unique published-call matches
are available to the runtime query plan. No proof, no imported feed. Explicit physical-pole
associations remain valid own poles, not inferred from matching.

Partner lookup stays directly local and does not recursively expand. Each partner query is
allowlisted to the **verified published joint boarding call and canonical route/bound**, not
to the routes present in the selected operator's live ETA answer. A pending, failed or empty
own answer, or one omitting this route during the partner's operating cycle, must not hide
valid partner departures. This applies symmetrically when opening either company's stop.
Native operator/stop-ID validation still applies to every accepted line and departure; no
unverified route, wrong direction or neighbouring pole gains permission from an empty own feed.
Corresponding boarding calls use the same native feed pair in either direction of opening;
**consecutive stops remain distinct**, even if they are nearby and serve the same joint route.
There is no shared feed group spanning neighbouring stops to make their lists artificially
identical. Unrelated partner lines, other bounds and nearby NLB/minibus services are not imported.

A joint line stays one combined row, sorted under its next bus. Operator-specific arrival
information is visible only when expanded; the collapsed row retains its combined summary and
changing next-operator plate colour. Published routes with no prediction remain listed. Within
either company's own services, patterns travelling the same direction already share the one row
(§5.2, §6) — the scope rule above governs which poles and partner feeds may enter that row, and
adds no row of its own.

## 6. Building the rows a stop screen shows

One builder for every path — KMB/LWB, Citybus, minibus, the saved board and the merged kerb.
The old app had four, so a rule fixed in one left the other three wrong. (`lines.buildLines`)

Applied in this order:

1. copies go (§5.3);
2. one row per line and direction, however many patterns that line runs that way and wherever
   each pattern ends — each KMB service type, Citybus stop table and NLB journey in the same row,
   named (destination, badge service) by the first upcoming departure at the caller's clock, and
   re-read by the screens as their clock moves (§5.2, §5.3 rule 4);
3. a joint line is one row with both companies on it (§4);
4. a line published at the kerb with no prediction **still gets a row** — "this bus stops here
   and we have no prediction" is different from the line being absent;
5. rows sort by the next bus, then by number — never by the order the feed happened to send;
6. arrival-only calls remain listed, with “Arrival Only” after the destination
   (`lines.markArrivalOnly`); the Traditional Chinese label is 「只供落客」.

Step 6 uses **published native stop order, independently of fare information**. A journey's
final arrival-only call stays visible on the opened stop board and is labelled **Arrival Only**,
whether its fare is positive, missing, zero, or not yet loaded. This applies to KMB/LWB, Citybus,
GMB and NLB; it does not infer a terminus from its name, physical proximity, a direction label alone, or the last priced
stop. A native stop ID that also occurs earlier in the same circular/repeated-stop journey
retains its real boarding service rather than losing the whole row.

The catalogue carries compact final-call evidence (`end` → `RouteEntry.endCall`: final native
stop ID plus whether that ID occurs earlier) for KMB/LWB and GMB. KMB uses the published ordered
native IDs already retained alongside the fare tables, **not their price values**; missing
sequences are fetched from the native route-stop API at build time. GMB uses TD's published
`routeId` + `routeSeq` stop order, retained through full, minibus-only and routes-only builds.
Citybus and NLB use their published ordered `stops`; Citybus ordinary sequences missing from
the catalogue are filled from the existing native ID tables or the official route-stop API.
There is no extra route-stop request on each ETA poll.

The check is native-service scoped: KMB/LWB route + bound + `serviceType`, GMB `routeId` +
`routeSeq`, and NLB `routeId`. Citybus does not publish a variant ID in an ETA. Its native
stop position (`seq`) and whole published multilingual destination narrow the applicable
patterns **within that operator, route and bound**. A short-working final call is therefore
labelled even where another pattern continues through the same pole. A valid position that
matches no published pattern is contradictory evidence, not permission to assume a terminus.
With no per-call position, destination evidence can still narrow the listed patterns.

A Citybus call is labelled only when **every remaining applicable pattern** proves it is final.
Patterns known not to serve that pole/position or published destination do not count. An
indistinguishable through or unknown pattern leaves the call unlabelled rather than inventing
its identity. Position evidence also distinguishes the last occurrence from an earlier
boarding occurrence of the same Citybus stop ID; without that evidence the earlier boarding
visit is protected. Unknown stop order/price does not imply arrival-only, but unknown fare
cannot override known final-call evidence.

Catalogue-wide regression checks cover KMB, the LWB-to-KMB native namespace, Citybus, NLB and
GMB, not just minibuses. Component checks require the label in both languages, in collapsed
and expanded rows, with and without a prediction. Of the current 925 Citybus final-call
patterns, 924 can be identified using the published pole, position and destination; one shares
all that evidence with a through pattern and intentionally remains unclaimed. This is a data
ambiguity, not an operator exemption.

Checks run on individual arrivals and listed/no-prediction calls at each native pole **before
scoped/joint merging**. Nothing is removed by this rule: the same rows, native service identities,
ETAs, no-prediction states and ordering remain. A whole-row suffix is shown only when **all**
represented calls are arrival-only, including a joint partner that has no prediction. In a mixed
through/arrival-only row, the relevant next-bus countdown and expanded individual arrivals/company
summaries carry the label instead; the through service is not described as arrival-only.

The existing fare-based evidence is still used, but now **annotates rather than hides**: an
operator's explicit no-boarding/drop-off tail (`noboard` → `no-boarding`) also stays visible with
“Arrival Only”, including calls before the final stop. Missing fare alone does not label a
nonterminal row. Published positive fares remain visible; absent fares remain absent, and the
expanded arrival-only row does not describe its displayed fare as a price for boarding here.
The route screen keeps its terminating stop (§7), and the saved board's existing behaviour is
unchanged; this display rule is for opened stop boards only.

## 6a. New Lantao Bus — a direction is not a property of a bus

NLB is the fourth company and the one whose data is shaped differently, in a way that decides
everything else about it: **a direction is a separate `routeId`, not a field**. "11" is four
journeys — Tai O → Tung Chung, Tai O from Shui Hau → Tung Chung, Tung Chung → Tai O, Tai O from
Sha Tsui → Tung Chung — and "3M" is three. Its real-time feed therefore publishes `dir: null` and
`seq: null` on every row, and stops are shared: 98 of its 332 stop ids are called at by both
directions of one number.

* **the build derives the bound, the runtime never guesses.** The number's lowest routeId sets
  the orientation and every other journey is outbound if it ends where that one ends, inbound if
  it ends where that one starts — so a short-working ("Tong Fuk (from Shui Hau) → Mui Wo Ferry
  Pier") lands on the bound a rider would say it is. Each stop carries the journey ids that call
  there, and a row is placed by matching its destination against those journeys. Match whole
  multilingual names after width, case, spacing, punctuation and circular-annotation folding.
  Resolve against **all** journeys at the pole, retaining and labelling arrival-only calls, so a
  terminating bus cannot be relabelled as a departure in the opposite direction. A destination
  that matches no journey may use the number only when its bound is unambiguous; retain the
  feed's destination rather than replace it with an invented terminus. Ambiguous rows do not
  supply an ETA to either bound; the published boarding lines remain listed.
* **the feed's traps are dropped at the adapter.** `eta` is an empty string when nothing is
  predicted, `rmk` is the same paragraph of boilerplate on every row ("Actual arrival time can be
  affected by traffic conditions…"). **`departed: 1` means left the route's first stop**, not
  passed this stop: keep its downstream ETA. A timestamp is live only when `departed === 1`
  and `noGPS === 0`; not-yet-started trips, no-GPS trips and unknown flag combinations are
  scheduled. Empty or invalid timestamps are no prediction. Old timestamps expire through the
  common clock-based grace rule, not through `departed`. See the
  [NLB API documentation](https://www.nlb.com.hk/datagovhk/BusServiceOpenAPIDocumentation2.0.pdf)
  for `departed`; the [reference adapter](https://github.com/hkbus/hk-bus-eta/blob/master/src/nlb.ts)
  corroborates the timetable/live flag combination (the official dictionary's `noGPS` wording
  is inverted relative to that usage).
* **route tracking uses NLB, never the minibus API.** Each stop's NLB batch response is
  resolved to the selected journey before constructing the trace. Tracking may include a final
  arrival-only call; opened stop boards also retain it with “Arrival Only”. Saved-board behaviour
  is unchanged. Shared-stop rows do not prove a special journey
  merely because its destination equals the ordinary journey's.
* **one request per pole.** The batch service in front of NLB answers every route at a stop in
  the Citybus envelope, so NLB costs what KMB costs and nothing needs the Worker's fan-out.
* **fares are per journey, not merged by bound.** The fare key includes `routeId`. Both the
  weekday and holiday prices are retained at every priced stop, including holiday-only routes.
  One price is selected by the date in **Asia/Hong_Kong**: Sunday or an official general holiday
  uses `fareHoliday`; an ordinary Saturday uses `fare`. The official 1823 calendar currently
  covers 2025–2027 (`scripts/build-holidays.mts` refreshes it). No price on the selected day
  means unknown, never a guessed fare or the other day's price. Route summaries and boarding
  columns use the same dated table.
* **the final call is arrival-only**, even if NLB repeats a positive fare there. A circular
  route that calls at the same stop earlier retains that boarding call. Intermediate zeroes
  remain unpriced, not proof of no boarding. Thus inbound 7S remains visible at Mui Wo with
  “Arrival Only”, while outbound 7S to Lai Chi Yuen Cemetery remains listed without that label.
* **every journey stays selectable.** Within one number/bound the operator's explicit
  “Special departures” designation distinguishes short-workings/extensions from the ordinary
  journey, not stop-list length. They receive counted “Special trip 1”, “Special trip 2” pills,
  their own stop lists/fares and the operator's endpoint wording. Other distinct journeys remain
  counted alternates. NLB's explicit `specialRoute` flag is also retained. At a
  shared stop the batch feed cannot distinguish same-destination patterns, so it must not claim
  an alternate; only a uniquely identifying stop supplies that evidence. `routeVariants` groups
  NLB by number/bound, not by routeId (the minibus routeId grouping still applies to minibuses).
* **all refresh paths preserve NLB.** A route-only rebuild includes its directory journeys and
  retains its fare tables; a minibus-only refresh leaves both untouched. A targeted refresh is
  available through `scripts/refresh-nlb.mts`, using the same builder as the complete index.
* **NLB is not only Lantau and it is not joint.** `1R` runs from Hung Hom, `NB2` from Shenzhen
  Bay, `36`/`36M` serve Disneyland and Sunny Bay — every number is included, and where an NLB
  stop is near another operator it remains a separate selectable row and scoped stop board
  unless a source confirms the same physical pole (§5.7). NLB never borrows unrelated nearby
  operators' arrivals; no separate NLB section is added to any board.

## 7. Where the data comes from

The package contains no data. Numbers it cannot get from the operators do not exist: a blank is
better than a guess. Labels, place names, days and directions are the operator's own words; the
build may rewrite phrasing, never a place name, a day or a direction. English and Chinese are
both present wherever a label shows.

### MTR line with no current ETA

For a successful MTR line/station response, an explicit empty direction array still gets a row.
Current-feed `plat` and `dest` metadata from invalid rows may also be shown, but an invalid row's
`time`/`ttnt` is never presented as an arrival. The [official data-absence example](https://opendata.mtr.com.hk/doc/Next_Train_API_Spec_v1.6.pdf) omits both direction arrays and sets the station clocks to `"-"`; in that state, both bounds get unavailable rows. In an otherwise live response, an omitted direction array is not inferred to be a bound. Whenever the feed does not supply a platform or destination, it remains `—`; it is not guessed from another train or a static station index. The [MTR data dictionary](https://opendata.mtr.com.hk/doc/Next_Train_DataDictionary_v1.7.pdf) describes the live platform and destination fields. This can leave metadata unavailable after the last train, which is preferable to presenting stale information as current.

---

## 8. Changing a rule

1. Change the relevant paragraph above, in the words a rider would use.
2. Change the owning rule in domain, core, the builder or the app, without duplicating it.
3. Add or adjust the regression test at that layer. Build-time identity tests belong in
   `scripts/test`; query/presentation tests belong in the web test suite.
4. `npm test` (scripts + core + domain + app), `npm run typecheck`, `npm run data:check`,
   `tsx scripts/audit-routes-listing.mts`, `npm run build`.

The app has its own tests now (`apps/web/test`, vitest, `npm test -w @hkbus/web`): what a row
says — the violet, its words, which bus owns a remark — is decided by pure functions, so it is
checked there rather than by opening the app and looking.

If a change needs the same rule written twice, the design is wrong — say so before writing it.

Two packages may be involved in one rule; only one may own it. `@hkbus/core` holds the feeds,
the adapters and the generated data, and it *calls* the rules in `@hkbus/domain` — its fare
lookups are adapters over `domain/fares.ts`, not a second implementation, so the two views that
ask "what does boarding cost here" cannot get different answers.

## 9. Exact-number search and joint departure summaries

* Exact-code result slots are shared across operators before additional patterns consume the
  budget. Each operator's ordinary bounds precede its alternate patterns; the related-number
  reserve still applies. A heavily patterned KMB/Citybus/minibus number cannot hide the NLB
  number. Both search truncations use this rule.
* A collapsed joint stop row shows the combined next arrival, not separate next-arrival summaries
  for each company. Its next-bus operator badge and changing plate colour remain; later summary
  times have no operator badges (expanded departure lists retain them). Only the expanded
  row shows each operator's own next prediction and published boarding fare. Missing data explicitly
  reads “No prediction”; another company's estimate is never substituted. Expanded departures retain
  their operator badges. Existing published-pole rows are not hidden or merged by this change.
* The major route plate follows the operator of the next **unexpired** departure. As the next
  company changes, the main colour changes too; the joint-company strip remains. With no upcoming
  timed departure (including empty, no-time and expired-only feeds), a joint stop row instead uses
  the opened stop's primary operator colour: Citybus blue, KMB red, or the corresponding operator
  colour. Its collapsed operator badge is omitted because there is no predicted bus to identify;
  expanded operator-specific information remains unchanged. Placeholder remarks and expired
  departures must not override the stop colour or restore that collapsed badge. Two companies
  predicting the same time are two departures, not one duplicate. Same-company service-type
  copies can still collapse.

### NLB timetable-only pattern provision

`data/nlb-patterns.json` records the operator's own service notes and timetable footnotes from
all linked journey pages. These use the same route-page service-pattern block as other operators,
with Chinese paired by printed footnote marker or parallel language block structure. Footnotes
(e.g. via Mui Wo Old Town, via Sha Tsui, not via Chek Lap Kok New Village) are **not** invented
journey IDs, stop sequences, live-running claims or fares. The operator's `partialService` flags
mark stops “Some departures only” / “只限部分班次” in the route list. Website stop IDs identify
route-page records, **not** native API stops. `patterns:nlb` aligns the complete website/API call
sequence, validating both published language names and coordinates before storing native IDs;
counts, names or locations that disagree fail the refresh rather than guessing. The metadata
records `stopIdNamespace: "nlb-api"`, and every build rejects optional IDs absent from that
journey's native stop list. Repeated calls with conflicting flags also fail instead of marking
unrelated visits. The audited snapshot contains 57 explicitly flagged calls across 15 journeys;
51 formerly failed the ID comparison. Timetable notes do not invent extra partial-service flags:
NLB's separate timetable/stop-flag inconsistencies remain unchanged.

A per-bus `routeVariantName` is retained and can label that departure; a timetable note alone
never labels every bus at a shared stop.

Refresh with `npm run patterns:nlb`, then `npm run data:nlb`. Full and route-only builds use the
same pattern decorator, so these notes and the corrected ordinary/special classification survive
all refresh paths. NLB fare keys continue to contain the original journey ID.

## 10. App navigation and scrolling

- Sidebar “Jump to” controls scroll to their matching sections. A compact, bilingual back-to-top
  button floats at the lower-right after the reader scrolls down, respects reduced-motion
  settings, and scrolls the current view to the top. It is hidden while search or mobile
  navigation is open, moves above the update notice when present, and uses a pointer-transparent
  full-screen layer so only the button's own hit area intercepts input.

### 10.1 Fare-adjustment popup

A one-off, bilingual modal dialog announces the fare adjustment approved by the Chief Executive
in Council on 8 December 2026 and effective Sunday 3 January 2027: KMB by an overall weighted
average of 7.3%, Citybus (urban and New Territories franchise) by 9.0%, and NLB by 8.5%, with
Long Win's application rejected and Citybus's Airport and North Lantau routes unchanged
(`apps/web/src/FareAdjustmentNotice.tsx`, lifecycle in `apps/web/src/data/fareNotice.ts`). The
popup appears on load until the rider acknowledges it or the notice expires; either ending is
permanent for that rider. Acknowledging — the acknowledge button, the close button, or Escape —
records the acknowledgement on the device under a key naming the effective day, so it does not
return on the next load and a future adjustment gets its own acknowledgement. The backdrop does
not dismiss: a stray tap does not count as having read the notice. While open, the page behind
it is locked, focus moves to the acknowledge button and is trapped inside the dialog, and focus
returns to the previously focused element on close.

Expiry is counted in Hong Kong days. The notice stays visible through a 7-day grace period after
the effective day (last visible day 10 January 2027) and is deprecated from the day after, even
for a rider who never acknowledged it. The effective day, grace length, and storage key are
single constants in `data/fareNotice.ts`; retiring or replacing the notice is a change there, not
a search through the views. When device storage is blocked, the acknowledgement cannot be kept:
the popup still dismisses for the rest of the session and returns on the next load until it
expires. The notice names no fare amount — it points the rider to the published fare shown at
their stop, which is the only fare this app ever prints (§3). The adjusted fare books reach the
app through the weekly Saturday reference-data refresh, with the one-time full refresh on
2027-01-02 UTC carrying the new fares (§7).
