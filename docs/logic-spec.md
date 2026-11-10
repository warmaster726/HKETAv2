# The logic, written down

This is the current rule book, including the shared journey/call-evidence revision.
It documents behaviour, not a proposal to restore earlier grouping or strict-only following.
See [../README.md](../README.md) for the current feature/inventory summary and
[data-sources.md](data-sources.md) for refresh procedures.

Ownership is split deliberately: `packages/domain` holds pure shared identity, fare, time and
row-building rules; `packages/core` owns adapters, search and prediction/stop matching;
`scripts` owns source ingestion and generated evidence; `apps/web` handles query/session state
and presentation. A rule has one owner, with tests alongside the responsible layer.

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
3. **A minibus fare is read from its own table, and only where the table says one number.**
   A green minibus is priced by a table of fare *sections* — places, not stops — so the only
   per-kerb statement the operator has actually made is the one where every cell of that table
   holds the same number: then the fare does not depend on where the rider boards, and every
   stop of the route costs it. Those routes get the fare column, the "board here" mark and the
   same treatment as a franchised bus's section fare. (`gmbFares.classifyGmbFares`,
   `fares.serviceBoardingFare`)

   3a. **A sectional route gets no per-kerb price.** Where the table lists more than one
   number, the fare depends on the journey and the page never says which stop a section starts
   at — its sections are "Java Road", "After Aberdeen Tunnel". Matching them against the
   operator's ordered stop list was measured: of forty sectional routes sampled, seven had
   every section match a stop in order. Nine in ten would be priced by guesswork, so the stop
   row prints nothing and the route header carries what *is* known — the whole route's fare and
   the cheapest fare in the table ("Full fare $14.5 · from $3.5"). Nothing is averaged and
   nothing is interpolated.

   3b. **Where the two TD publications differ, the dearer number is the fare.** The operator's
   page and TD's route record are written by different teams and for 58 routes they disagree
   (404M's short working: $5.3 on the page, $6.4 in the record). Neither is wrong on its face,
   so the fare shipped is the higher of the two: a rider quoted the cheaper of two official
   prices can be charged more at the kerb, and one quoted the dearer cannot. (`gmbFullFareOf`)

   3c. **A special departure with no published fare is priced from the page alone.** TD's route
   file leaves both directions of the 15A special departures unpriced; the operator's page
   prints a table. One publication is enough when it is the only one, so those rows carry a
   fare instead of a blank — and no route is left without a figure unless the page has no fare
   block at all, which is the case for 13 variants.

## 4. Jointly operated routes

Joint numbers such as 102, 104, 106, 112, 118 and 171 are run by KMB and Citybus together. To a rider that is **one** line: a 104 is a 104 whoever's bus it is.
Two rows both reading "104" at the same minute is the bug this rule exists to prevent.
(`joint.pairsJointly`, `joint.jointGroups`, `joint.isJointGroup`)

1. **Jointness is measured from the stops, not from the names.** Two companies publishing a
   number is not evidence of anything: KMB's 6 runs Lai Chi Kok–Star Ferry and Citybus's 6 runs
   Central–Stanley Market, and 71 numbers collide like that. Terminus names are not evidence
   either, in either direction: they are spelled differently on both sides of every one of the
   18 numbers a name-matched table missed (985's island end is "WAN CHAI" to KMB and "Causeway
   Bay" to Citybus; 111's KMB end is "PING SHEK / CHOI HUNG STATION" against "Ping Shek
   Estate"), while a name that *does* agree is what a collision can also produce. What a rider
   would use is the test: the buses stop in the same places. A run of 3 stops at the same
   locations (±120 m) in the same order, or every stop of the shorter list, makes a number
   joint; measured over all 148 codes both companies publish, genuine joint routes share 4–48
   stops and collisions share 0. (`scripts/joint-routes.mts` writes `data/jointRoutes.ts`.)
1a. **The same measurement yields which bound is which.** The companies letter their directions
   independently — KMB's outbound 101 is Citybus's inbound, and 110 is worse: one KMB circular
   journey against two Citybus directions — so the generated table also records, per number,
   which KMB bound is which Citybus bound (`JOINT_BOUNDS`, read through
   `joint.jointPartnerBound`). That is what pairs two rows in a list without comparing a
   terminus name: `search.pairsJointly` takes the correspondence where the table has one and
   falls back to the terminus where it does not.
1b. **The stop screen asks the same question, and it used to compare the letters.** Fifty-odd
   of the joint numbers are lettered the other way round, so at every kerb the two companies
   share, one line was two rows — the KMB row, then the Citybus row, both reading 101 — and a
   rider had to work out that they were the same bus. `buildLines` now takes the correspondence
   through the table it is already given (`JointTable.bound`, supplied from
   `joint.jointPartnerBound`), and compares the letters only where the table has not measured
   one. Both sides must agree before the letters are overruled: on a many-to-one number (110)
   asking from one side alone would fold Citybus's two directions — one bus going each way —
   into a single row.
1d. **The measured pairing is the answer, not a hint.** The ledger pairs one journey with one
   twin, so a row it has already paired is spoken for: the terminus-and-bound guess may not take
   that partner for a different row. R8 is what the guess costs. LWB publishes three patterns
   where Citybus publishes two — a direct Disneyland–interchange run, and two that call at
   Inspiration Lake — and all three share a terminus, so the guess handed Citybus's ordinary row
   to LWB's *direct* run and left LWB's other pattern, the journey Citybus actually operates
   (five stops against five), printed as a KMB-only entry for a number both companies run. The
   single-company row that survives after the rule is the real one: the direct run, which Citybus
   does not publish at all, as the feeds confirm — no Citybus journey calls at Inspiration Lake
   and no LWB service type 1 calls there either.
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
   lists say so, and measuring them is offline work, so the measurement is written down — the
   ledger's pairs, generated by `scripts/joint-audit.mts --tables` into
   `packages/core/src/data/jointJourneys.ts` and read through `joint.jointSameJourney`. A special
   pairs by that table and by nothing else, which is also why the search list and the line page
   now answer alike rather than offering the rider a KMB row and a Citybus row for one bus. A
   special the partner does not run stays its own row, and the table carries no pair the ledger
   called `differs`: two journeys whose stop lists disagree are two journeys.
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
5. **The joint-route table is generated data, and it goes stale.** It is measured from the two
   feeds' stop lists and committed (`packages/core/src/data/jointRoutes.ts`), because neither API
   states jointness and the browser cannot hold every route's stop list. It names 95 numbers;
   the generator prints what each run adds and drops, so a network reorganisation shows up as a
   diff instead of as a silently split line. The same run writes the journey pairs
   (`packages/core/src/data/jointJourneys.ts`, `--tables`): which of one number's published
   journeys are the same bus. Regenerate both together — they are the same measurement, and the
   line page and the search list must not disagree about it.

## 4a. Reconciled predictions are not vehicle identities

A native **journey**, a native **call** (pole + occurrence), and an **ETA observation** are
separate identities. `Departure.alternatives` retains every observation represented by a
combined presentation item. The representative exists for compatibility and ordering; it
is not evidence that the bus is ordinary or follows the lowest-numbered pattern.

1. `dropCopies` compares complete timed KMB/LWB and NLB lists within one operator, route, bound,
   exact native pole, destination and arrival-only role. Lengths must agree, all paired
   offsets must be within 60 seconds, and their spread within 15 seconds. Untimed rows remain.
   Different NLB `routeVariantName` workings are never folded together.
2. Patterns with multiple positions at the same pole are not reconciled by that whole-list
   test. First and final calls, and repeated intermediate visits, remain distinct.
3. A reconciled item retains its possible native advertisements in `alternatives` and is
   marked ambiguous when they name different journeys. Equal times never prove a vehicle.
4. `onePerTime` keys exact times within line/bound, pole, destination, call sequence, ETA rank
   and arrival-only role. It retains evidence when it folds exact presentation copies.
   Different operators, poles, calls, destinations, bounds or ranks remain separate.
5. The stop and saved lists use the same rule. No-time rows never collide. The three-minute
   Due grace, scoped feed planning, grouping and polling/recovery rules are unchanged.

## 5. Journey resolution and departure labels

`core.resolveDeparture` is the shared owner of candidate journey and call resolution. Labels,
arrival-only annotation and selecting a departure for following consume that result. It returns
`resolved`, `ambiguous`, or `unknown`, the applicable catalogue entries and a final-call consensus.
It separately returns `patternClass` (`baseline`, `non-baseline`, `mixed`, `unknown`),
`evidence` (`native-id`, `native-call`, `candidate-union`, `compatibility`, `unknown`), and
candidate support per original observation. Static non-baseline classification is owned by
`isNonBaselinePattern`; `isSpecialVariant` is its compatibility export, not another classifier.

### 5.1 Native evidence and non-standard presentation

- KMB/LWB use native route + bound + service type. The service-type value identifies an
  advertisement; **every non-baseline type is violet**, including an ordinary return journey
  under a non-baseline native ID. This does not assert physical vehicle identity or an official
  special-service designation. O/I need not describe passenger direction.
- Citybus uses route + bound + published stop position. All occurrences of a repeated stop ID
  are addressable; an `indexOf` first-occurrence lookup is not sufficient. A position shared
  by multiple patterns remains ambiguous. Missing order cannot disprove a pattern.
- A Citybus destination can narrow candidates with genuinely different known native endpoints.
  It cannot break a tie between circular patterns ending at the same pole merely because one
  catalogue description names the turnaround and another names the origin.
- NLB queries the native `stop.php?action=estimatedArrivals&routeId=...&stopId=...&language=en`
  endpoint for each published journey at the pole, with at most six requests in flight. The
  request's routeId supplies journey/direction identity; no destination or timetable guess is
  needed. A native empty array means no predictions for that journey. `routeVariantName`
  additionally distinguishes per-departure workings inside a routeId. The legacy batch parser
  remains compatibility-only and explicitly labels its evidence as such; production boards,
  saved feeds and Following no longer obtain route identities from it.
- GMB uses `routeId` + `routeSeq`, with `stop_seq` identifying the call. Printed number,
  destination or route-sequence value alone does not mean alternate/special. Enabled-empty,
  disabled, live and scheduled states remain distinct.

Every observation behind a reconciled prediction contributes its candidates. Contradictory
position evidence is unknown, not permission to fall back to an ordinary pattern. A property
is asserted only when the applicable evidence supports it across the candidate set. Exact
journey and final-call status are independent: several indistinguishable journeys may all end here.

### 5.2 What the rider sees

| evidence | presentation |
| --- | --- |
| explicit journey remark (`Special Departure`, `Departs from …`, etc.) | operator's words on that departure |
| status/operator/schedule-only remark | never itself a special-departure notice; a separate native non-standard pattern may still be violet |
| uniquely resolved Citybus alternate | that published pattern's words |
| KMB/LWB non-baseline native type | violet special/variant label, counted among non-baseline catalogue siblings; applies to the return type too |
| several possible native patterns | neutral **Journey pattern unconfirmed**; ETA remains visible |
| named non-normal GMB run | operator's name in violet, including busy-hour, overnight and supplementary patterns |
| NLB `routeVariantName` | per-departure wording, never lent to neighbouring buses |

KMB journey numbering is an ordinal among the applicable displayed catalogue peers, not a
printed native service-type code or a special-service assertion. All native journeys stay
selectable. Joint-page catalogue alternatives can still be marked from the ledger's known
journey differences; that does not identify any particular ETA as that journey.

Labels belong to individual departures. Collapsed rows use the next visible departure's
labels; expanded rows label each time separately. The time highlight uses the same labels,
not a second service-type verdict. The language layer supplies English and Traditional Chinese.
Two identical labels print once. Row-only attributes remain available when no time is predicted.

### 5.3 Copy reconciliation preserves uncertainty

The display-copy test in §4a is not a pattern classifier. It must not erase the non-preferred
journey, mark the survivor “ordinary”, merge different destinations, or discard a repeated call.
An ambiguous item keeps only labels supported by each possible observation, plus its neutral
uncertainty label. An explicit remark is not suppressed merely because an unrelated prediction
is within one minute. No keyword expansion, clock-only pattern assignment, or per-route/stop
exceptions are used by this revision.

Saved entries can find a combined row through any of its retained native candidates, with the
saved destination respected. This does not slice an uncertain copied feed into falsely exact
pattern-specific buses. Saved-board deadlines/retries/recovery and persisted pin identities do
not change. The saved presentation uses the same call resolver, marks a proven final next call
“Arrival Only”, and does not describe its price as a boarding fare; expanded saved lists label
each final arrival separately. The route stop list also labels its published last occurrence
as arrival-only, independently of a pole-level fare (which may describe an earlier visit).
Native NLB requests now fan out per published journey; saved pin identities, recovery deadlines
and retry lifecycle are preserved. Partial failures retain healthy predictions and trigger
saved-feed partial recovery rather than being presented as successful empty feeds.

### 5.4 Common provisions across operators

Missing metadata means unknown, never standard, special, suspended, or arrival-only by default.
Route identity, final-call status, live/scheduled status, fare and company provenance are separate
questions. Same-number GMB services and same-time joint-company predictions remain separate.
“Busy Hour”, “Overnight service” and similar published non-normal pattern names are violet.
The remark classifier does not erase the independent pattern distinction. Timetable availability or an ETA at a unique upstream stop does not identify a
particular bus at a shared stop without additional evidence.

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

Following resolves the tapped arrival using the same candidate/call evidence as its labels.
A known ambiguous journey is not silently opened as the baseline; its ETA stays visible with
“Journey pattern unconfirmed”. The expanded departure offers compatible native patterns for
explicit selection, with every non-baseline choice violet. This works for KMB/LWB copied
advertisements, shared Citybus patterns and NLB native journey candidates. Choosing one opens
that exact catalogue journey with its supporting observation's native pole, call and time;
following explicitly states that the selected pattern is possible, not confirmed. Unsupported
choices and contradictory numbered calls cannot fall back to the first catalogue row. Once a native journey is known,
following remains best-effort rather than strict-only. A missing catalogue row keeps
those identifiers in the fallback; it must not select another journey with the same number.
Citybus uses the same unique call-position resolution as its departure labels. Stop-list cache keys
include `routeId`, sequence, service type, variant and any baked stop list. Timeline cache keys
also identify the complete rendered call list, never just the printed route number.

Predictions are keyed by operator, native stop ID **and call sequence**. Repeated visits are
separate calls, queried once per pole where appropriate. KMB's route-level sequence is retained;
other feeds must identify the visit before a pole's prediction is assigned to repeated calls.
If they cannot (including NLB native responses at a pole repeated in the selected journey), leave those calls unpredicted instead
of copying one pole's times to both laps. A repeated tapped stop requires an exact published
sequence. A contradictory published sequence is not overridden by a sole-pole match; an
unnumbered feed may still supply best-effort evidence at a sole native call.

The line view uses **best-effort matching**, selected by the user, to show useful previous and
upcoming call information. The heading retains the original selection, while the selected
call's current prediction may update. Capture only the tapped native journey/call's prediction
window **and the same call sequence**, never another visit to that pole, the other company's joint arrivals or another service type. A refresh at the
same call requires reciprocal unique nearest timestamps and a runner-up margin of at least
15 seconds or the drift itself. Drift is limited to 45% of the neighbouring headway and at
most three minutes; an isolated prediction allows at most one minute. Large, competing or
crossing changes stay unmatched rather than silently rolling onto the next departure.

Across calls, align full prediction windows monotonically in both directions. Prefer maximum
observed overlap, accepting only a mandatory unique counterpart among those alignments;
this is a **best-effort inference, not vehicle identity proof**. Previously matched call times
can disambiguate subsequent snapshots through the same bounded continuity rule. Cross-call
matching or gap backfill must not bypass a failed original-call continuity check. Missing or
uncertain calls remain gaps without ending the entire direction; later compatible calls may
still match. A gap with published candidates on both sides can be filled only by a unique
published timestamp between those bounds. All displayed times come from the operator: no
interpolated or average-speed ETAs and no per-route exceptions.

The line view shows matched times without approximation symbols or a best-effort explanation
paragraph, as requested. Keep the per-time tooltip and accessible prediction status. Remember
predictions already observed for earlier calls, labelling them **earlier predictions, not actual arrivals**.
Do not invent historical times for calls the app never matched. After the tapped call passes,
continue from a recently matched upcoming call rather than switch to a later bus back at the
original stop. A missing current anchor must not erase independently supported matches or
remembered earlier predictions. Ambiguous repeated visits still require native call evidence.

Timeline answers older than one minute or in a failed-query state do not supply current ETAs.
Clock ticks do not renew evidence age. Remembered non-anchor future matches can seed continuity
for at most three minutes; earlier predictions are retained for at most the existing 90-minute horizon.
Reset this memory when the native journey, tapped call or selected departure changes. Fares,
stop grouping, joint-feed scope and stop-row plate behaviour remain unchanged. The stricter
trace primitive remains available, but is not the line view's selected best-effort mode.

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
  therefore takes the pill's verdict and spends words on it separately: the operator's own
  description where one was published, the pill's own label where none was. A standard journey
  wears no violet, in either place;
* the **search results** — under the destination, so two patterns of one number are tellable
  apart before the rider opens either;
* the **variant pills** — the pill for a special pattern is violet, and the ordinary one is not.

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
changing next-operator plate colour. Published routes with no prediction remain listed. This
scope rule does not introduce new line-row hiding or direction/destination deduplication.

## 6. Building the rows a stop screen shows

One builder for every path — KMB/LWB, Citybus, minibus, the saved board and the merged kerb.
The old app had four, so a rule fixed in one left the other three wrong. (`lines.buildLines`)

Applied in this order:

1. presentation copies are reconciled without losing their native evidence (§4a);
2. one flat row per line **and destination** for KMB/LWB, Citybus and NLB; native GMB IDs stay distinct;
3. same-destination service types may share a row without becoming the same known journey (§5.3);
4. a joint line is one row with both companies on it (§4);
5. a line published at the kerb with no prediction **still gets a row** — "this bus stops here
   and we have no prediction" is different from the line being absent;
6. rows sort by the next bus, then by number — never by the order the feed happened to send;
7. arrival-only calls remain listed, with “Arrival Only” after the destination
   (`lines.markArrivalOnly`); the Traditional Chinese label is 「只供落客」.

Step 7 uses **published native stop order, independently of fare information**. A journey's
final arrival-only call stays visible on the opened stop board and is labelled **Arrival Only**,
whether its fare is positive, missing, zero, or not yet loaded. This applies to KMB/LWB, Citybus,
GMB and NLB; it does not infer a terminus from its name, physical proximity, a direction label alone, or the last priced
stop. A native stop ID that also occurs earlier in the same circular/repeated-stop journey
retains its real boarding service rather than losing the whole row.

The catalogue carries compact final-call evidence (`end` → `RouteEntry.endCall`: final native
stop ID, whether that ID occurs earlier, and an optional published final sequence) for KMB/LWB and GMB. KMB uses the published ordered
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

A call is labelled only when **every remaining applicable pattern** proves it is final.
Patterns known not to serve that pole/position or published destination do not count. An
indistinguishable through or unknown pattern leaves the call unlabelled rather than inventing
its identity. Position evidence also distinguishes the last occurrence from an earlier
boarding occurrence for KMB/LWB, Citybus and GMB. KMB/GMB compact metadata carries the final
sequence where its source can be verified. Legacy or unmatched source rows keep that count
unknown rather than receiving a guessed count. Without position evidence an earlier boarding
visit remains protected. Unknown stop order/price does not imply arrival-only, but unknown fare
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
“Arrival Only”, including calls before the final stop. Whole-pole fare evidence cannot override
an earlier repeated-terminal visit or an unresolved final/through ambiguity. Missing fare alone does not label a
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

* **route/direction identity comes from the native routeId request.** Every response is
  associated only with the exact published journey and pole requested. Blank predictions never
  transfer to the opposing bound. The compatibility batch adapter still preserves all plausible
  candidates rather than choosing an actual pattern from a destination string.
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
* **route tracking uses native NLB route IDs, never the minibus API or batch representative.**
  Each stop is queried for the selected routeId, including its final arrival-only call.
  The selected native working name (or explicitly blank/basic working) is part of the timeline
  cache key, session identity, initial window and per-stop filter. “Via Hospital” must not
  borrow “Via Prison” predictions just because their routeId is the same.
* **bounded native fan-out.** Boards query published (routeId, stopId) pairs with concurrency
  six. A failed route does not erase healthy routes. Saved partial failures use the existing
  recovery lifecycle. The native endpoint sends CORS permission in the checked responses.
* **fares are per journey, not merged by bound.** The fare key includes `routeId`. Both the
  weekday and holiday prices are retained at every priced stop, including holiday-only routes.
  One price is selected by the date in **Asia/Hong_Kong**: Sunday or an official general holiday
  uses `fareHoliday`; an ordinary Saturday uses `fare`. The official 1823 calendar currently
  covers 2025–2027 (`scripts/build-holidays.mjs` refreshes it). No price on the selected day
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
  available through `scripts/refresh-nlb.mjs`, using the same builder as the complete index.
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

---

## Changing a rule

1. Change the relevant paragraph above, in the words a rider would use.
2. Change the owning rule in domain, core, the builder or the app, without duplicating it.
3. Add or adjust the regression test at that layer. Build-time identity tests belong in
   `scripts/test`; query/presentation tests belong in the web test suite.
4. `npm test` (scripts + core + domain + app), `npm run typecheck`, `npm run data:check`,
   `node scripts/audit-routes-listing.mjs`, `npm run build`.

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

## 10. Repeatable application review

The `review:app` package script is the offline release gate: full tests (including captured
official-response excerpts and catalogue-wide checks), typecheck, data validation, route-listing
audit and production build. CI runs that same gate on main pushes and pull requests, and can
be started manually from GitHub Actions. Passing it verifies the supplied evidence and rules,
not live vehicle identity or a successful production deployment.

Human review should use stop → expanded departures → saved row → selected-departure route,
checking the same native call and source timestamp across those surfaces. Cover KMB 80/84M/5R,
LWB A31/S1, CTB 969/12A/103/107, NLB 11 and GMB 54/69/621. Repeat with no ETA, scheduled times,
ambiguous patterns, repeated calls and joint feeds; inspect English/Traditional Chinese and a
narrow phone width. Check the inclusive three-minute Due boundary and that a failed saved
feed recovers without changing its native stop/route. Record expected vs actual, route,
destination, exact pole/call, observation time, screenshot and original payload where possible.
Do not treat absent live specials as a passed special-service test.


### Violet and following acceptance rule

Violet denotes **every non-standard published departure/pattern**, not only a service officially
named “special”. In particular, the KMB/LWB baseline is native type 1 and all other published
types are violet, even if one is an ordinary return direction. Citybus alternate stop lists,
NLB alternate/special journeys, named non-normal GMB runs and explicit special-departure remarks
retain their violet labels and controls. An unselected non-standard choice also remains violet.

Copied predictions retain all native candidates. A mixed baseline/non-baseline observation is
not presented as a confirmed non-standard bus; its selectable non-standard possibility is violet.
Where all resolved candidates are non-standard, their common attribute or a generic violet
“Non-standard pattern” mark may coexist with the neutral uncertainty label. A possible pattern
choice is validated against the original observations, never inferred from a printed number,
current time, nearby pole or the arbitrary display representative. Selecting a candidate uses
its own ETA observation and prediction window; repeated calls remain separate.

There are no per-route or per-stop runtime exceptions or classification override files. The
regression matrix includes arbitrary synthetic native IDs, whole-catalogue classification checks
and captured examples from KMB, LWB, Citybus, NLB and GMB. Examples are not the rule.

### Following refresh stability and copied schedules

Following shows an animated status while its stop list or prediction query loads and while
predictions refresh. Empty ETA cells pulse only while loading; usable matched times remain
visible on refresh. Reduced-motion users get static indicators, and assistive technology gets
status and busy semantics. Loading alone does not display the unavailable-data warning.

Native stop IDs and published call sequences, not display indexes, own timeline timestamps.
A numbered following anchor must match both pole and call even when that pole appears once.
Ordinary non-following stop lookup keeps its existing compatibility fallback. Following
memory resets if the native call list changes, so equal row numbers at different poles cannot
inherit each other's previously matched times.

Once a following session has matched a call, failure of that call's bounded temporal
continuity check cannot be bypassed by matching another bus from a neighbouring window or by
gap backfill. A recent previously matched prediction stays at its original call with the
"earlier prediction" label, not as a fresh ETA or an actual arrival. Future remembered values
expire after three minutes without new evidence; clock ticks and retries do not renew them.
Existing past-prediction horizon and three-minute Due grace are unchanged.

Copied KMB/LWB schedule lists are compared against every distinct surviving schedule, not
only type 1/the lowest type. Thus two alternate patterns sharing a copied list are displayed
once even if the baseline has a different list. All native observations remain attached.
Reconciliation remains scoped to the same pole, bound, destination and boarding role, with
repeated-call guards. Equal timestamps alone cannot identify a physical bus or actual pattern.
Native call/destination evidence determines a pattern where it uniquely supports one;
otherwise one reconciled departure retains explicit possible-pattern choices and uncertainty.
No clock-only pattern inference or route-specific timetable assumptions are introduced.

### Detection review: invalidate derived classifications when evidence changes

Both whole-window copied-schedule reconciliation and exact display-copy folding invalidate
any previously cached departure resolution on the combined item. The original native
observations and their pole/call evidence remain intact and immutable. Consumers resolve
the combined evidence again: a formerly unique baseline or alternate must not survive as
"confirmed" after another compatible native pattern is attached. This applies equally to
labels, possible-pattern buttons and the Following selection validator, including incomplete
prediction windows that do not pass the whole-window copy test.

Explicit special/alternate GMB catalogue metadata remains violet even when no description
is available; a translated generic pattern label is the fallback. Native route/sequence IDs
alone are still not special-service classifications. Named non-normal runs retain the
operator's wording. The detection regression sweep checks every shipped catalogue entry
with published call metadata for native-candidate retention and conservative violet consensus.


### Native-identifier-first detection rewrite

Operator pattern identity is not physical vehicle identity. The lack of a persistent bus ID
must not prevent confirming a pattern that the native response/request actually identifies.
KMB/LWB retain route + bound + service_type; GMB retains route_id + route_seq + stop_seq;
NLB retains the queried routeId + stopId and native working name; Citybus resolves route +
bound + native stop/call evidence because its documented ETA has no dedicated variant ID.
ETA rank (`eta_seq`), arbitrary display ordering and equal timestamps do not identify patterns.

Invalid numbered calls and cross-operator poles cannot confirm a catalogue journey. Reconciled
advertisements retain per-observation candidate support and can be mixed even while each
native advertisement has its own ID. Selection validates against that support, not a fresh
representative-only lookup. All non-baseline patterns remain violet, including ordinary return
journeys under non-baseline KMB IDs. Official “special service” wording is not implied by color.

NLB native wall-clock timestamps are interpreted explicitly as Asia/Hong_Kong (`+08:00`),
not the viewer's local timezone. A missing/malformed native response is a failure, not an empty
array; boilerplate messages are never departure labels. Repeated poles without a unique call
remain gaps. Native working names retain the operator's wording; escaped Unicode is decoded
before exact normalized comparison. Published optional calls remain labelled, not guessed from
clock time. Captured native route IDs 14/17/18 are regression examples, never runtime rules.

### Cross-destination advertisement overlap: preserve rows, do not guess the bus

Destination rows remain separate for every operator. A native advertisement can resolve to
its published catalogue journey without proving that it is an independent physical bus or
the actual journey operating. Citybus's successful unique pole + published call-order and
exclusive-stop attribution remains unchanged; a sequence match for each of two different
advertisements is not the same unique-fit evidence.

The board now links **possible** cross-destination advertisements only when all of these hold:
- Same native line/bound and exact physical pole, but different native patterns and destinations.
  GMB's route ID/sequence namespace is retained; unrelated same-number services cannot link.
- Each native pattern's numbered call is valid in published order. All catalogue candidates
  agree on both immediately neighbouring native stops, including distinct start/final sentinels.
  Starting, through and final roles and repeated visits are not interchangeable.
- Each call-specific window has at least two distinct, finite predictions and distinct native
  ranks. The complete ordered time/state window and non-empty source update timestamp match.
  Native ranks need not have the same numbers across advertisements: they do not identify a
  journey, and a repeated call may continue the numbering of an earlier visit.

This is evidence of possible advertisement overlap, **not** evidence of one vehicle. No
cross-destination prediction is deleted, shifted, or assigned to the first/lowest pattern.
Every original native observation stays attached to its own destination/call row and supports
an explicit possible-pattern choice. Derived resolution is invalidated and rebuilt from the
candidate union; the display says “Possible shared ETA” and
“Journey pattern unconfirmed”. Mixed baseline/non-baseline possibilities remain neutral;
all-non-baseline possibilities retain violet. Each non-baseline choice is violet regardless
of whether the operator calls it an official special service.

Opened and Saved boards apply this comparison to the full own-pole feed before selecting a
saved destination; Following uses the chosen observation's original native pattern and call,
with an explicit unconfirmed-pattern status. Nothing borrows a partner/adjacent/opposite feed.
Existing same-destination copied-window folding and three-minute Due grace are unchanged.

KMB/LWB catalogue generation now retains full published native call order alongside endpoint
metadata, using the already-shipped ordered IDs independently of fare values, with the existing
native fetch fallback on refresh. This delivery enriches 1,603 catalogue rows whose ordered
IDs agree with the published endpoint metadata. Unavailable order stays unknown, not invented.

Regression examples (not runtime route exceptions):
- 84M at Chevalier Garden: type 1/call 1 versus type 2/call 1, and type 2/final call 42
  versus type 3/final call 18. Each pair shares its local directed call and complete predictions;
  neither pair identifies the actual operating pattern. All three destination rows remain.
- 84M at Lok Fu: circular through-call 19 versus ordinary starting call 1 has different local
  call roles/order. Matching times do not pass the overlap rule; keep their native evidence
  separate rather than asserting a copied schedule or independent vehicles.
- Citybus 969 unique call fits and 12A final call 12 still identify their published patterns;
  12A shared starting call 1 stays ambiguous. Citybus 103 consecutive poles remain isolated.

## 11. Experimental KMB/LWB presentation fold (branch only)

`experiment/fold-shared-eta` restores the earlier, simpler display idea for KMB and LWB only,
without rolling back the detection rules on `main`. It is a presentation experiment; the
reasoning below is what keeps it from becoming a guess.

The fold is on for builds of this branch and off when the build sets
`VITE_HKETA_EXPERIMENT=0`. `main` does not contain the module at all, so the released
application is unaffected and continues to show every destination row with its unconfirmed
possible-pattern choices. An experimental build shows an "Experimental build" badge in the app
header, so a screenshot of the folded rows cannot be mistaken for the released behaviour.

An advertisement is folded only when all of these already hold:
- the resolver linked it as a possible overlap (`advertisementOverlap`), which requires the
  complete, ordered, same-context evidence described in §10;
- both rows are KMB-family (KMB or LWB) and carry a predicted time;
- the destination names are identical, so a circular/return pair with a different terminus is
  never collapsed;
- the published time is identical — one departure, one clock, never a merged window;
- the row being folded is not the ordinary (lowest native service type) pattern.

The surviving row keeps the neutral `Shared ETA · one departure` / `共用預報 · 同一班次` mark, so
the collapsed display still discloses that two advertisements produced the time. It does not
claim a vehicle or an actual pattern. Times with no same-destination partner are never removed.

Other operators are outside the experiment: Citybus, NLB and GMB rows are returned unchanged,
including their own copied advertisements, so the successful Citybus pattern evidence and the
NLB/GMB rules are not reinterpreted. The earlier `6b13cf1` recovery redesign, the three-minute
Due grace and the refresh behaviour are untouched.
