# HK Bus ETA — nearby arrivals widget

Real-time Hong Kong bus and minibus arrivals at the stops near you, for the routes
you actually care about. Browser-first, installable as a PWA, theme-aware, and
designed to become a floating desktop mini-widget.

**Status:** Step 3 complete — **stop-first** UI in English and Traditional Chinese, plus route
search, all three operators (KMB/LWB, Citybus, green minibus), every line at a stop listed,
expandable per-line departures, saved lines, live-tested adapters.

```
packages/core/             ← DOM-free model + adapters + geo (shared by every surface)
apps/web/                  ← React 19 + Vite + Tailwind v4 PWA
workers/api/               ← optional Cloudflare Worker relay (allowlisted, cached)
scripts/build-stop-index.mjs ← build-time stop directory generator
scripts/build-ctb-fares.mjs  ← Citybus fares, from the fare list that is still maintained
scripts/build-fares.mjs      ← KMB/LWB fares + Citybus service patterns and remarks
scripts/build-fare-stops.mjs ← per-stop fare tables, joined to operator stop ids
```

## Quick start

```bash
npm install
npm run dev             # http://localhost:5173 — the committed index is ready to use
npm test                # 169 adapter/geo/search/catalogue/fare/specials tests against real captured payloads
npm run typecheck
```

Only needed after a data refresh — and the whole procedure, including where each number
comes from and how to tell it is stale, is [docs/data-sources.md](docs/data-sources.md):

```bash
npm run data:check      # age of every data file; fails if one has no refresh path
npm run fares:ctb       # Citybus fare list, ~1 s (one 8 MB download, cached)
npm run fares:index     # operator fares + Citybus patterns (~2,000 pages, ~5 min, cached)
npm run fares:stops     # per-stop fare tables (~2,300 pages, ~10 min, cached)
npm run fares:gmb       # minibus fare tables (778 pages, ~10 min, cached)
npm run index:stops     # KMB + GMB, ~5 s (also rewrites data/routes.index.json)
npm run index:stops -- --gmb-only              # minibus only, keeps KMB/Citybus stops
npm run refresh:data    # + Citybus enumeration (~3,500 requests, ~30 min)
npm run data:refresh    # the four steps above, in the order they have to run
```

## What works today

- **It opens where you are, and follows you.** The position is *watched*, not sampled: one fix
  arrives on first paint and every later one re-centres the board as the rider walks, so there
  is no Update button to press at each stop. The last fix (cached for up to six hours) centres
  the board instantly while the watch answers, a fix that has not actually moved is ignored
  (below the gap between two kerbs, so a phone on a table does not re-cluster 14,000 stops), and
  every failure — permission denied, timeout, insecure origin, no location service — is named
  in plain English with the next step to take. The default (Central Ferry Piers) is only ever a
  fallback, and the header says so.
- **Stop first, then lines.** The app lists the stops near you out of a locally cached
  directory of **14,147 stops**, each row showing
  *which operators* serve it as an optional hint. Tapping a stop opens its lines.
- **Every line at every pole is listed** — no silent cap. One operator can run several
  poles a few metres apart and each carries different routes: Tsim Sha Tsui (Star Ferry)
  has eight KMB poles inside 40 m holding 11 routes between them, and querying only the
  nearest pole hid 9 of them. All poles at a kerb are queried and merged. Citybus alone has 15–17 routes
  at the Central ferry terminus; the old 8-route cap hid 7–9 of them. Lines with no
  prediction still appear, flagged, instead of vanishing.
- **Each line expands** to reveal its further departures (the feeds publish up to
  three per route), with clock times alongside the countdown.
- **Back goes where you came from.** Every screen pushes onto a stack, so back from a line
  opened at a stop returns to that stop — not to the nearby list — and back from a stop
  opened by search returns to the search you were reading. The scroll position comes back
  too. The browser's own back button and the phone's back gesture do the same thing.
- **Swipe from the left edge to go back.** The screen follows your thumb and springs back if
  you change your mind; a vertical drag is always a scroll, never a navigation.
- **Search is not thrown away.** Tapping a result closes the results panel but keeps what you
  typed, so coming back puts the same results in front of you instead of an empty box.
- **Tap a departure to follow that bus.** The line view then shows when *this* bus
  reaches each stop down the route, stop by stop, with the tapped stop marked. The
  operators publish two or three buses per stop, so the trail runs out partway — the
  list says where, in one line, instead of guessing.
- **Minibus variants say what they are.** "54" is four services — a normal run, a busy-hour run, a
  morning special and a night service — and they all end at Queen Mary Hospital. The operator's
  own description labels the ones that are not the ordinary service, so the rows are not
  identical.
- **One merged list across KMB/LWB, Citybus and green minibus**, sorted by the
  soonest actual arrival, refreshed every 30 s on visible tabs only.
- **Saved lines — (route × stop × direction)** — the unit that actually matters:
  the two sides of Castle Peak Road are different stops with different ETAs.
  Pinned lines are queried exactly, are never capped, and work with GPS denied.
- **The violet label is words, on the bus they belong to.** Both screens print the operator's
  own sentence on the departure row itself — the stop screen's list and the saved-lines panel
  alike — in one violet pill that wraps rather than truncating and takes no line of its own.
  It used to be a sparkle beside the clock with the sentence printed somewhere else, and the
  words are the whole point: "school days only" is a fact about *this* bus, so a mark meaning
  "see above" sends the reader hunting. A departure that is special without carrying a remark
  reads "Special trip", and a bus with nothing marked looks exactly like the ordinary service
  it is — which is what a route-level label could never say, because on a number where the
  07:40 is a school-day trip and the 08:10 is not, one label is wrong for one of the two.
- **A saved line opens like a line at a stop.** Tapping one expands it in place: the
  destination and stop name in full (the row has one line for each, and the fare now shares
  the second), the operators, the fare named for what it is, and the next four departures.
- **Minibus fares, stop by stop — where the operator's own table says so.** TD publishes a
  fare *table* for every green minibus route, not just a single price: sections down the
  diagonal, the fares between them in a triangular matrix. For **397 of the 1,161 variants**
  every cell holds the same number, so boarding anywhere on the route costs it — those routes
  now price every stop on the route screen, in the stop screen and on a saved line, and the
  figure is the fare at that kerb rather than a route-wide average. The other **693 are
  genuinely sectional** (69 is $14.5 from Cyberport and $7.0 from Java Road for the same
  ride), and TD names its sections after places — "Central", "Queensway", "After Aberdeen
  Tunnel" — never after stops, so no per-stop number is claimed: the header carries the full
  fare and the cheapest fare in the table ("from $3.5"), and the rows keep their silence.
  Another **58** are left unpriced because TD's two publications disagree on the number
  (N51S: table $5.6, route record $5.2) — a disagreement is a question, not a fare.
- **A special departure says what it is, in the language you are reading.** Every alternate
  journey a bus number runs is a row of its own, labelled with the operator's own name for it —
  「經鶴咀班次」/"Via Cape D'Aguilar" for CTB 9's Cape D'Aguilar departures,
  「星期日及假日班次（不經鶴咀）」/"Sundays & public holidays, not via Cape D'Aguilar" for the
  ones that run the other way. The names are the operator's, but its English is written for a
  timetable column ("Sun & PH Routeing (omit Cape D'Aguilar)"), so the shorthand is rewritten
  and the Chinese punctuation tidied at build time; the Chinese slot used to be empty, which
  made every alternate of a number read the same in 繁 mode. Minibus descriptions are put into
  one vocabulary the same way — the feed says 短程班次 seven different ways — and a journey the
  operator has not named keeps no label rather than a made-up one.
- **Chinese mode reads Chinese, whatever you type.** Searching matches a query against all three
  name fields (English, Traditional, Simplified): type `shau kei wan`, `筲箕灣` or `筲箕湾` and
  the same rows come back. What changes with the setting is only how they are
  *rendered* — in 繁 mode the result list, the stop names, the pattern remarks and the journey
  labels are all Chinese, even for a query typed in English.
- **Each saved line shows what it costs to board there** — the section fare from the
  operator's own table, not the end-to-end price, so a line joined halfway along a route
  reads the number actually charged at that kerb. A green minibus shows its route price,
  which is the only fare it has.
- **The board is the rider's order, not the clock's.** *Reorder* on the saved-lines
  card turns on dragging (by the row handle) and Move up / Move down buttons, so the
  line checked every morning can sit on top of the one saved first. The order is
  stored with the pins, so it survives a reload and works offline.
- **English or Chinese throughout** — one switch, and every screen speaks it — plus
  system-light/dark and numeric columns that never jitter.
- **Bus stops and minibus stops are completely separate** — franchised buses (KMB, LWB,
  Citybus) and green minibus are different kerbs, different names and different decisions,
  so they are never combined: separate sections in the nearby list, separate groups in the
  search dropdown, and a bus row always carries the *bus* name (a minibus name can never
  become the title of a bus stop).
- **Merging is deliberately tight.** Two rules only: identical stop names within 50 m
  (`SOY STREET MONG KOK (MK163)` and `(MK520)` are one stop) and different names within
  20 m (one physical kerb). Anything further apart stays its own row *even when the name
  matches* — KMB reuses "STAR FERRY, HARBOUR CITY" for the poles either side of the
  terminus, 79 m apart, and folding those together put one direction's routes on the other
  direction's stop. When two rows in one list do share a name, the pole code is kept in the
  title so they can be told apart.
- **Search is one field for two questions**, and the results drop down over the page
  instead of replacing it. Typing a **bus number** (`5c`, `N21`, `69`) lists matching
  routes — code matches first, then the stops that match, then routes that *go* where you
  typed. Typing a **place** (`tsim sha tsui`) puts the stops first and the routes to there
  below, so neither answer buries the other. Full keyboard support (↑ ↓ Enter Esc) and
  pointer/touch, with a scrim so the panel reads as a layer.
- **Every special variant is in the app, and audited.** KMB publishes **288 special
  departures across 182 route numbers** (`service_type` 2–9: short-workings, racecourse
  specials, overnight variants), each with its own terminus and stop sequence — 101 outbound
  alone has four (Kennedy Town, Des Voeux Road Central, Belcher's Street, and a 25-stop
  short-working that starts at Mok Cheong Street). `npm run audit:variants` compares the
  shipped catalogue against the live KMB route list and fails the build check if a single
  variant is missing; the current run reports 0 missing, 0 unreachable, 0 without a
  published stop list, and writes [docs/variant-audit.md](docs/variant-audit.md).
- **The line view has two switches, always.** Every franchised-bus route opens with an
  **Outbound / Inbound** toggle, and any route the operator splits by `service_type` adds a
  **Standard / Special** toggle beneath it (wrapping to a second row when a number has four
  variants): choosing the special variant loads *that*
  variant's stop sequence (HK1: 12 stops against the standard 17, 3D: 13 against 17). A
  direction the operator does not run is shown disabled rather than hidden, so "no inbound
  service" is visible information; the variant survives a direction change, and a special
  that exists in only one direction takes you there when you pick it.
- **Special departures are selectable, not just visible.** Searching a number lists each
  variant as its own row with a violet `SPECIAL` chip, and inside a stop a line published
  under several service types carries **All / Standard / Special** pills above its
  departures.
- **A route opens its whole stop sequence.** Picking a route shows every stop in order
  with the distance to each, and a one-tap switch to the opposite direction (KMB/Citybus
  only — the minibus feed publishes no bound, so none is claimed for it).
- **Stop search** across all 14,147 stops — local, instant, no key and no network,
  because the directory is already on the device. It ignores punctuation and spacing and
  understands acronyms: `hkust` finds `H.K.U.S.T.` *and* "Hong Kong University of Science
  and Technology"; `tsimshatsui` finds "Tsim Sha Tsui". Same-kerb operators merge into
  one row. **Same-name poles are one row too:** KMB publishes each pole of one stop under
  the same name with a different id (`SOY STREET MONG KOK (MK163)` / `(MK523)`), often 40 m+
  apart, so clustering merges same-name stops within 150 m — 15 duplicate rows across four
  sampled interchanges became 0 — while a different name 75 m away stays separate.
- **Live and scheduled, both always shown, told apart without a word:** a prediction is
  **green with a wireless-signal glyph in front of the number**; a timetable time is
  **yellow, a clock time, and never counted down**. There is no label, no legend copy and no
  word anywhere that separates them — the glyph and the colour are the whole message. (Screen
  readers still get the distinction in the accessible name.)
- **Jointly operated lines say so — per bus.** Cross-harbour numbers are run by KMB and
  Citybus together, and each company publishes its own row; the app merges them into **one
  row with both names** (`KMB + CTB`) and a two-colour stripe on the route badge. Because
  the two companies run alternating buses, the row carries a compact badge for **the
  company running the next bus**, and every departure in the expanded list names its own
  operator (Sunway Gardens: KMB 14:21, Citybus 14:22, 14:30, 14:38 — exactly the two feeds'
  rows). Where Citybus labels a bus as KMB's (`KMB Cycle` remark), the KMB badge follows
  the bus rather than the feed. 77 routes are
  known to be joint from the operators' own catalogues, so the label is right even at a pole
  where only one company picks up — including **S1**, the Tung Chung–airport shuttle, which
  both companies run and which the pair-rule had been unable to see.
- **A one-way Citybus run is one bound.** Citybus's route list gives one row per number, so
  the catalogue used to manufacture the reverse direction by swapping the termini — right for
  the 293 numbers that run both ways, wrong for the 105 that do not. A circular (12A, 388, S1)
  and a one-way working (1P, 23X, 101R) publish a single bound and the feed's `inbound`
  route-stop answers with an empty list, which is the evidence the build now uses: no stop
  list, no row. Search and the route screen offer only the bounds the operator publishes.
- **Special departures are marked in the operator's own words.** Short-workings and added
  departures (KMB `service_type` 2), the final bus of the night and any "only operates on…"
  service carry a violet pill on their own row — see above — reading what the operator says
  ("Final bus", "school days only") or "Special trip" where it says nothing. A departure
  that is merely the same bus published under a variant code is *not* marked: 5C at Star Ferry
  lists every bus twice with identical times, and marking that would mark the only bus there
  is.
- **Honest states:** `live` / `scheduled` / `no-signal` / `suspended` are four
  distinct things and are never rendered as "0 min".
- **System / Light / Dark** theme via CSS tokens — follows the OS live, with a
  manual override that survives reloads and does not flash on first paint.
- **English and 繁體中文, and both switches in one place.** Every word the interface says lives
  in one table (`packages/core/src/i18n.ts`), and the language control sits beside the
  appearance control in the header — grouped, never in two different places — because a reader
  who cannot read the page should not have to hunt for the control that fixes that. The choice
  is remembered (`hkbus.lang`), sets `<html lang>` to `zh-Hant-HK` or `en-HK` so line breaking
  and font fallback follow it, and a browser that asks for `zh-Hant`/`zh-TW`/`zh-HK`/`zh-MO`
  opens in Chinese. Stop, terminus and operator names come from the feeds' own `tc` column
  (`pickName`) — never a translation, and never an invented one; where a feed publishes no
  Chinese name the English one is shown rather than a blank row. The operators' own words stay
  theirs: a service remark, a pattern note and a minibus service name are printed in the
  language the operator publishes, and the operators' names, directions (去程/回程), distances
  (米/公里) and every button are ours to say in both.

## Logo

A bus front on a squircle tile — five shapes, no lettering, legible at 16 px. The mark and
its rules live in [brand/logo.html](brand/logo.html); the app uses
`apps/web/public/logo.svg` as the favicon and `LogoMark` (drawn from theme tokens) in the
header, with PNG icons for apple-touch and the web app manifest.

## Design decisions worth knowing

| Decision | Why |
|---|---|
| Hong Kong only, and honest about it | Region is decided from the visitor's IP country at the edge, not from device settings or GPS, and the page says which country it saw. Country-level IP data is 92–99% accurate, city-level is ~25% accurate in Hong Kong, so nothing finer is used. Fail closed on unknown (`XX`), Tor (`T1`) and missing. The rule refuses VPNs and roaming SIMs belonging to people standing in Hong Kong — that is the accepted cost, written on the page they see. See `docs/geo-restriction.md`. |
| A fare the operator does not publish is not a fare | KMB answers `AirFare 0` at a stop nobody boards at — the bus-bus interchange kerbs inside Shing Mun Tunnels, the stop where a run ends — and Citybus prints drop-off-only rows the same way. Those stops show no fare, and the route screen prints a `—` labelled "No fare when boarding here" rather than leaving a hole that reads like a bug. The first version dropped the row instead of recording it, and the lookup then fell through to the full fare: the app quoted $14.30 at a tunnel interchange. Figure: 1,307 KMB stops across 1,226 tables, plus Citybus's drop-off tails. |
| The Worker is required — for Citybus | KMB/GMB/NLB send `access-control-allow-origin: *` and are called directly. **Citybus sends no CORS header on success**, so the browser cannot read it without a relay. A Vite middleware provides the same relay in dev. |
| Stop directory built at build time | There is no "nearby stops" API. TD's files are 20–78 MB and the BUS file's ids **don't match** the operator ETA ids, so a generated index is the only workable path. |
| Normalized `ServiceRef` discriminated union | "1A" is not one service — KMB/LWB/CTB/GMB all reuse route numbers, and KMB has `service_type`, GMB has `(routeId, routeSeq)`. The type system enforces this. |
| Theme = CSS variables only | Zero `dark:` variants in components; new components are theme-correct by default, and the same tokens can be handed to a native widget later. |
| Scheduled times shown, never disguised | The feeds mix GPS-derived predictions with timetable-derived times (KMB 原定班次, GMB 未開出). Hiding them made a stop look emptier than it is, so they are always listed — as `state: "scheduled"`, in yellow, with a clock time and no countdown. |
| Time state is a glyph and a colour, not a word | Green + signal glyph = a live prediction; yellow = the timetable. Both were labelled before, which put "Scheduled" on half the rows and read as an excuse. One legend row now *demonstrates* the pair (`⚡ 5 min` / `12:45`) instead of describing it, and `etaDescription()` keeps the words for assistive tech, where colour cannot carry anything. |
| A departure's company comes from the bus, not the row | A joint row is built from two feeds; each arrival already carries its own operator, and Citybus's "KMB Cycle" remark says when the bus is the partner's. The badge is therefore derived per departure (`runnerOf`), never copied down from the row — which is how the expanded list can show KMB 14:21 above three Citybus times at the same stop. |
| Joint routes merge, but only on evidence | KMB and Citybus publish cross-harbour numbers separately, so they looked like two different buses at the same minute. Rows merge only when the number matches and the termini are the same place — compared through the operators' own spellings (`SHAM SHUI PO (PAK TIN ESTATE)` = `Pak Tin Estate`), never by distance. Fuzzy containment is trusted only for the 77 routes the catalogues agree on; elsewhere it must match word for word, so route 8 to "Central" and route 8 to "Central (Exchange Square)" stay apart. That table is generated, not typed: `node_modules/.bin/tsx scripts/joint-routes.mts` reads both catalogues and writes `packages/core/src/data/jointRoutes.ts` — and it found S1 only after the word "circular" stopped counting as a place: LWB writes its airport end as "AIRPORT (CIRCULAR)" (S1 turns round there) while Citybus writes "AIRPORT (PASSENGER TERMINAL 1 / ASIAWORLD-EXPO)", so the two names described no common terminus and a route both companies run was missing from the table. Dropping the word also brought in 110, which the two catalogues agree on for the same reason (KMB's "TSIM SHA TSUI (CIRCULAR)" and Citybus's "Tsim Sha Tsui (Mody Road)" are one cross-harbour service at $12.2 on both sides); a circular still never matches a different place, and a test pins both halves. |
| A joint route's bound is not part of its identity | The two companies number directions independently — KMB's outbound 102 runs to Mei Foo, Citybus's runs to Shau Kei Wan — so keying on the bound split exactly the pairs worth joining. The terminus already encodes the direction. |
| The line view's switches are controls, not links | They were a text button ("Switch to outbound") and conditional chips, which read as decoration. Both are now segmented toggles with `aria-pressed`, present on every bus route — a control you can only find on 51 of 2,970 routes is a control nobody finds. |
| The catalogue keeps every service type | The build used to fold rows that matched on operator + code + direction + terminus, which is how 226 of the 288 special departures disappeared before they ever reached the app — 5C's short-working among them. They are not duplicates: each has its own terminus and stop list, and the search and route screens can now tell them apart, so the fold only collapses a genuine repeat (the minibus feed's same-name `routeSeq` variants). |
| The route catalogue has its own cache tag | Both data files were served under a hash of the *stop* directory, so rebuilding the catalogue changed nothing in the URL and a device kept a 12-hour-old copy — precisely the stale-data failure the tag exists to prevent. `routes.index.json` now hashes itself (`__ROUTES_TAG__`), so a catalogue rebuild is a new URL without re-downloading 3 MB of stops. |
| A variant is a switch on the line, not a second line | KMB publishes some numbers twice, once per `service_type`, with genuinely different stop sequences (HK1 runs 12 stops as a special departure and 17 as the ordinary service). They are the same number to a rider, so they live behind one Standard/Special switch on the route screen — while the search list still shows each variant, because that is where you *choose* one. |
| "Special" means the bus is special, not the code | KMB republishes some short-working routes under `service_type` 2 with identical times, so a naive flag badges a bus that is simply the service. A departure is marked only when no normal departure runs at the same minute. |
| `null` ETA ≠ 0 minutes | Modelled as `ArrivalState`, so "訊號未回傳" can't silently render as "arriving". |
| Saved pins are primary, GPS secondary | Geolocation gets denied, and a desktop widget can't rely on it at all. |
| Watch the position, don't sample it | A location app that opens on a default address and waits to be corrected is asking the rider to do its job — and one that has to be re-asked at every stop is a photograph of a board. The permission prompt appears immediately, a cached fix covers the wait, a fix that has not moved is dropped, and the fallback announces itself. |
| Search results are a dropdown, not a page | The screen you were reading stays behind the panel, so a search can be abandoned without losing your stop; keyboard and pointer selection share one code path. |
| Two data files, not one | The stop directory (3 MB) is needed for first paint; the route catalogue (0.5 MB, 2,970 entries) is only needed to search by number, so it loads in the background and is cached under its own build tag. |
| Loading shows shape, not a spinner | Every list renders skeleton rows that match the real row height, and a kerb's per-pole requests appear as they answer (`12 of 20 stops`) instead of one blank wait. |
| A stop is a *set of poles*, not one id | Each pole is a separate stop id with its own route list. "Nearby stops" groups the poles of one stop into a single row for display, but queries every one of them — otherwise whole routes silently disappear at busy interchanges. |
| Bus and minibus never share a row | They are different services at different kerbs; combining them meant a bus stop could be titled with a minibus name and could list minibus arrivals. `stopKind()` gates every merge. |
| Merging is name-or-kerb, never "nearby" | A stop's poles share its name (within 50 m) or stand on the same kerb (within 20 m). Loosening that to "within 40 m" merged Citybus's Shantung Street stop into Soy Street and put its routes on the wrong stop. |
| Citybus sweeping gets you blocked | ~3,400 requests at concurrency 8 earned this sandbox a CloudFront 403. The builder now paces requests, caches every response on disk, and treats 403 as fatal rather than "stop not found". |
| Nothing at a stop is capped | Citybus has no "all routes at this stop" endpoint, so its routes are fetched per (stop, route) — but batched by the Worker (`/api/stop-eta`, concurrency 6) rather than from the browser. Capping, as an earlier version did at 8 routes, silently deleted real lines. |
| The stop index is committed to git | It is a 3 MB monthly artifact; committing it means CI builds in seconds instead of hammering 3,500 government endpoints per deploy. |
| A minibus terminus is the operator's word, not the department's | TD's minibus file glues three things into one string: the terminus, the variant description and sometimes a fare notice — `Queen Mary Hospital (Circular) Busy HourPlease inquire with the operator about the payment arrangement…`. **160 of the ~2,300 catalogue name strings** were therefore not places, and the app printed them as destinations ("54 to Queen Mary Hospital (Circular) Busy Hour"). The operator's own route record splits them properly — `dest_en` is the terminus, `description_en` is the variant — so the build now reads `route/{region}/{code}` (**573 requests, cached on disk**) and takes both. **1,091 of 1,161 variants** now carry the operator's terminus; the 76 the operator did not answer for keep TD's name rather than losing one. |
| A shared minibus number needs its variant named | With clean names, four of route **54**'s services ended at the same place — "Queen Mary Hospital (Circular)" — and became indistinguishable rows. Every minibus entry therefore states its service in one neutral tag: the operator's own word for a variant (`Busy Hour`, `Morning Special Departures`, `Special night Route`; **511 of 1,167 variants** have one), or **"Normal"** for the ordinary run. Printing the variant name in the same red as a special-departure badge made the two unreadable together, so red is reserved for what the *feed* marks special. The stop list also keeps two route ids apart when they share a number, a direction and a terminus. |
| A page checks whether it is still the build being served | Cloudflare serves the shell `no-cache` and every bundle name is content-hashed, so a reload always lands on the new build — but an installed copy, or a tab left open overnight, keeps running the JavaScript it started with, which looks exactly like "the update didn't work". The build now emits **`/version.json`** naming the entry bundle, served `no-store`; the page compares it with the `<script>` it is executing on load and again on `visibilitychange`/`focus` (throttled to a minute) and offers a pinned **Reload** bar when they differ. Reload clears Cache Storage first — IndexedDB is left alone because its rows are keyed by a hash of the data itself. The footer prints **Build `<hash>`** so "did it land?" is answerable without devtools. |
| The title is the way home | Tapping "HK Bus ETA" throws the whole screen stack away, unwinds the mirrored browser history (so a later back press leaves the app instead of replaying screens), scrolls to the top and **empties the search box** — the results belong to a search that no longer exists. Back stays the gentle option: it walks one screen at a time and keeps the query. |
| A variant is called a special trip, not "Special 3" | The violet pill used to read "Special" or "Special 3", which told a rider nothing, and it sat on the title line where at 390 px it pushed "Kai Tak Cruise Terminal" down to "Kai Tak Cruis…". It is now "Special trip" in sentence case, on the metadata line, and it does **not** repeat the destination — the row's own title already ends at the variant's terminus. Two variants that genuinely share a terminus keep their `service_type` number ("Special trip 2" / "Special trip 3") so a picker never offers two identical pills (`variantLabel`, `packages/core/src/variants.ts`). |
| Citybus variants are destinations, because that is all it publishes | Citybus has no `service_type` anywhere: 410 route numbers × 2 directions, and its route-stop endpoint returns one sequence per direction. The only variant signal in its feed is the destination each departure is actually going to — route **589** runs to Kowloon Bay and to Sai Sha Residences from the same stop — so a Citybus row is now keyed by route, direction **and** destination. Before that, both trips were folded into one row carrying whichever destination arrived first. |
| A Citybus variant is rebuilt where the operator publishes one | KMB splits a number in the feed: `service_type` is a route row with its own stop sequence and its own arrivals. Citybus splits nothing — one code is one route, `route-stop` has one list per direction, and its ETA rows carry no variant field — so the closest thing it has is a **second stop table** on its route page. The build now turns each one into a second catalogue row with its sequence baked in: **44 rows across 36 number-directions**, e.g. 15 outbound runs 31 calls from the Central Ferry piers while the alternate runs 27 from Exchange Square to Mount Kellett Road. The line screen's switch then changes the stops exactly as KMB's does, and the row is labelled "Alternate route" rather than claiming a reason the data does not give. Arrivals stay shared: with no variant in the feed both rows show the same buses, and the react-query key had to grow a `variant` segment or the second row was served the first row's cached stops. |
| A Citybus row's key is its route and direction, never where it is going | The stop view matched the feed's rows against a stop's route list using the row key, and since round 15 that key also carries the destination (Citybus publishes no service types, so a short-working is only distinguishable by where it ends). Nothing matched, and nothing looks exactly like "this line has no prediction": **every Citybus line at every stop read "No prediction"** while the feed was answering normally — 17 of 17 lines at Central Ferry - Star Ferry with two buses due in five minutes. Both sides now use `serviceKey`, and `byRouteDirection` is tested against a destination-split row. |
| A fare is a table, not a number | 1A is $8.2 at Sau Mau Ping, $7.9 from Kwun Tong and $5.8 two stops before Star Ferry; 112 is $9.3 at North Point and $5.7 west of the harbour. Both operators publish the whole table, so `scripts/build-fare-stops.mjs` reads it and joins it to the ids the app uses — KMB by name and position against `route-stop` (**1,601 of 1,605 variants align**, the four others disagree on length and are left unpriced), Citybus on the six-digit stop ids its fare list publishes (**614 directions**, each table assigned to a direction when four fifths of its stops match that direction's published list). The result is **1,910 tables covering 44,817 stops**, of which **19,420 cost less than the end-to-end fare**; the line view prints the fare on every stop, the stop view prints the one you pay at that kerb, and the header says "Full fare $8.2 · from $5.8". |
| Only the discounts are written down | The tables add 372 kB raw / 92 kB gzipped to the catalogue if every stop is listed, because 57% of them simply repeat the end-to-end fare. Storing just the stops that cost less — `{full, cheap}` — keeps **13,896 of 34,563 KMB stop entries** and leaves the table file at 1,116 kB raw / 220 kB gzipped, with the whole catalogue at 3,630 entries, **1,170 kB raw / 201 kB gzipped**. A stop a table does not mention pays the full fare; a route with no table shows nothing, which is the honest answer for Citybus's post-2023 numbers. |
| A fare is only current if the publisher still says so | The fares were audited against every live source on 2026-11-02. KMB/LWB and Citybus passed: a full `node scripts/build-fares.mjs --refresh` re-read all **1,605 KMB/LWB variants** and **280 Citybus numbers**, and `build-fare-stops.mjs` rebuilt **1,601 + 338** per-stop tables, with **0 changed**, 0 added and 0 removed — every figure in `data/fares.json` and `data/fare-stops.json` was already the one the operator publishes today. The minibuses did not pass: the copy of TD's `JSON_GMB.json` in `.cache/td/` was hours old but a **publication behind**, and 126 route variants had since been re-priced lower (`89B $9.6 → $8.8`, `89A $6.7 → $6.1`, `39M $10.3 → $9.8`, `40 $13.1 → $12.3`), 12 variants had been withdrawn (24S, 313S, 117P, 40A, 508X …) and 6 added. Re-reading the file and rebuilding the catalogue replaced all 126 fares, dropped the 12 dead rows and left **1,159 of 1,161** variants priced. A cache is not evidence of freshness: the rebuild now stamps `tdBuiltAt` into `data/stops.index.json`, and the rule for a stale figure is the same as for a missing one — **remove it rather than show it**. |
| Citybus's service patterns come from its own route page | The Citybus feed splits a number by nothing: 1P exists, but not the fact that one pattern runs Wong Nai Chung Road → Central on weekday mornings while the evening run starts from Central and ends in Happy Valley. Its route search renders one row per pattern with a remark, so the build reads those and matches each to a direction by terminus — **280 numbers, 447 patterns, 99 remarks**, of which **46 catalogue rows** carry one ("Monday to Friday only, Morning Peak only") and the route screen shows it under the direction switch. The match is direction-strict: allowing the two ends to swap labelled the inbound 1P run with the outbound run's hours, and a test now pins that. Remarks that only name the brand ("Cityflyer") are dropped — they say when nothing. The note also rides on the search row, because 1P appearing twice in a list is a choice a rider cannot make from a terminus alone. |
| Long Win rides on the KMB feed, and the feed calls it KMB | LWB's airport routes are served by `data.etabus.gov.hk/v1/transport/kmb/*` and the pay road says `co: "KMB"` for every one of them — A31, A41, E33, R33, S1, B1 included. Their variants are catalogued like any other: of **40** LWB route numbers in the feed, **17** publish more than one `service_type` and **40** special rows belong to them, all reachable through the same Standard/Special switch. Nothing labels them "LWB", because nothing in the data does; inventing an operator would be a guess. |
| Fares come from the operator, not from the feed | No franchised-bus feed carries a fare — not KMB's, not Citybus's — so `scripts/build-fares.mjs` reads the operators' own pages. KMB's route-search endpoint returns `AirFare` **per stop** (what boarding *there* costs), which prices **1,605 of 1,605 KMB/LWB rows** (1A $8.2, A41 $23.4). Across all 1,605 variants the origin's `AirFare` is also the maximum of the whole stop list, so the end-to-end fare is the fare at the first stop, and the figure is labelled "Full fare" because boarding short costs less ($5.8 rather than $8.2 two stops from Star Ferry on 1A). TD's minibus file supplies `fullFare` for **1,159 of 1,161** variants. |
| The Citybus fare page is a retired site, and it shows | The one operator with no live fare publication of its own is Citybus: `citybus.com.hk/routes/routesearch.aspx` still answers, but it is a snapshot from before the site was retired. It prices route 101 at **$9.8** while KMB — which runs that same cross-harbour bus with Citybus, so the two franchisees must charge one fare — publishes **$12.9**. Its route list also stops before the 2023 network, which is why 130 of the catalogue's 410 numbers had no price at all. Fares now come from `data/ctb-fares.json` (`scripts/build-ctb-fares.mjs`), which reads the maintained route-and-fare list at `data.hkbus.app` — adult fares on the operator's own six-digit stop ids, one array parallel to the stop list — and is held to KMB where the two can be compared: on **1,477 KMB route/direction pairs its per-stop fares agree with KMB's `getstops` `AirFare` on 32,792 of 33,100 stops (99.1%)**. That prices **378 numbers (up from 280)** and **961 of 1,011 Citybus rows** (the rows are the published bounds, see below), and the operator's own pages keep the job they are still good for: the pattern remark ("Monday to Friday only, Morning Peak only"). A test now asserts the invariant that catches a stale Citybus figure — every jointly operated cross-harbour number charges what KMB charges, 30 of 30. |
| Only what the operator still says is printed | Prices changed by 40% between the retired page and today (1: $3.4 → $4.8, 6: $7.9 → $11.4, 112: $9.3 → $12.2), so the old figures were not merely old, they were wrong at every stop. The rebuild replaces the whole table rather than patching it: 614 Citybus direction tables carry **52,531 priced stops**, and the per-stop staircase survived the change of source (112 is $12.2 end to end and **$7.7 once the bus is south of the harbour**, which is the section fare a rider at North Point actually pays). A stop the current list does not price keeps a zero, which the catalogue reads as "nothing to show" — the retired page's number is never used to fill the hole. |
| Two patterns with one destination are told apart by their kerbs | Citybus's feed has no variant field, so the catalogue carries the operator's other stop tables as rows of its own — and two of those tables often share **both** termini: 6 runs Central to Stanley either way, once around Stanley Gap Road and once skipping it. The destination cannot distinguish them, so the switcher offered two pills both reading "Alternate route" and the rider had no way to ask for the other one. Three things now use the stops instead. Every extra pattern carries `onlyStops` — the kerbs that **only it** calls at, compared against every pattern of the number rather than just the ordinary service, because 6's two outbound patterns add the same seven stops and differ in what they leave out. Every extra pattern also carries a one-clause description of where it parts company — "via Wilson Trail · not via Chung Hom Kok Fire Station", in English, 繁體 and 简体, named from the stop directory — printed under the header as *This pattern: …*. And pills are numbered (`Alternate 1`, `Alternate 2`) so no line ever offers two identical ones. Then the pattern is identified from observation, not inference: tapping a departure at a kerb only one pattern calls at opens the route on that pattern. Verified live — 14 outbound at Stanley Village, Stanley Village Road (a kerb only its second pattern serves) opens as *Alternate route, This pattern: via Stanley Village*, while the same number opened from search stays on the ordinary service, because nothing was observed to say otherwise. Where two patterns both call at a kerb, nothing is claimed. |
| A catalogue row is a bound the operator publishes | Citybus publishes one route-list row per number, so the build made the reverse direction by swapping the termini. For the 293 numbers that run both ways that is right; for the **105 that publish one bound** it invented a route: `route-stop/CTB/12A/inbound` returns an empty list, yet the catalogue held an "Inbound" 12A, so search offered a direction whose screen opened with nothing on it and nothing said so. The evidence was already in the build — every route-stop row carries the bound it belongs to (`dir`), and the reverse index built from them is the operator's own statement of which bounds exist. `publishedCtbDirs` now reads it, so a number gets one row per published bound: circulars and one-way workings (12A, 388, S1, 1P, 23X, 101R) lose the made-up direction, and four numbers that publish **only** inbound (15B, H2, X9, 38S) lose the made-up outbound. Nine codes with no stop list at all (H0, NT3, ONPA, X55, 43R, 976S, 9C, B7X, TCD4) are left out for the same reason: a row that can never open is not a route. 127 phantom rows gone, none added, and a test holds the shipped catalogue against the shipped stop index so the mistake cannot come back quietly. |
| Two languages, one table, and both switches together | The interface is bilingual because the data always was: every stop, terminus and operator remark arrives with `en`, `tc` and `sc`, and a screen showing the Chinese name with English buttons is neither language. The words live in **one table in core** (`packages/core/src/i18n.ts`, **181 keys**), not in a file per language, so a missing half is visible in the diff; `test/i18n.test.ts` walks every key for an empty column, a hole (`{name}`) one language has and the other does not, a string that is still English, and a Simplified character in the Traditional column. The app keeps only what needs a browser — the stored preference (`hkbus.lang`), `document.title`, `<html lang>` (`zh-Hant-HK` / `en-HK`, which is what picks the font that actually has the glyphs) and the React context. Traditional is explicit: `zh-Hant`/`zh-TW`/`zh-HK`/`zh-MO` open in Chinese, `zh-CN`/`zh-SG` fall to English rather than showing a script the reader did not ask for. Names come from the feeds, through `pickName` — `tc`, then `sc`, then English, never a translation and never an invention, because a machine-translated stop name is a stop the rider cannot find on the pole. What is *ours* is translated (operators 九巴/龍運/城巴/小巴, 去程/回程, 米/公里, `Due` → 即將到站, `{n} min` → `{n} 分鐘`, every button and accessible name); what is *theirs* is printed as published (a service remark, a Citybus pattern note, a minibus service name). The language switch sits beside the appearance switch in one header row, never in two places, and the row wraps to its own line at 390 px rather than squeezing the app name into two characters per line. |
| A violet label is printed once, and in full | The pill is the closed row's whole answer to "why is this one different", and on a 390 px phone it has about a hundred pixels: "Special Departure via Kowloon Bay Business Area" arrived as "+ Sp". The open panel used to keep the cut pill *and* print the sentence as one run-on violet paragraph — and every departure inside the list repeated it inline, where it ran through the operator badge and into the clock. Now the row's pill (and the truncated inline remark) disappears while the row is open, the panel leads with the **destination in full** on its own line at the panel's width, and the labels follow as a **row of messages** — one per remark, each wrapping rather than truncating, with "Special trip" kept for a departure that is special without carrying any remark. Departures inside the list carry **the words themselves** now, in a pill that wraps and never truncates, on the departure's own row and without a line of its own — a sparkle there meant "see above", and the sentence is the label. The same treatment runs on the saved-lines board, and the panel's line-level message list keeps only what is about the *line* (a Citybus pattern note), because every departure now says its own sentence once. Verified at 390 px on a live stop and a live saved line. |
| Tapping a row opens the text it had to cut | A stop row holds a destination, two operators and a fare in a column about 125 px wide, because the prediction column is sized for "No prediction"; the row truncates the name and clamps the caption to two lines so it stays a list item. That is the right shape closed — but a name that ends in "…" is not a name. The open panel now prints the full destination, the operators, **the fare at this kerb**, the operator's own service name and **every** remark on the line, wrapped at the panel's width instead of the column's. The route screen does the same for its heading: the name is one line until you ask, "Show full name" appears **only when the text is actually clipped** (measured with `scrollWidth` against `clientWidth`, because the character count says nothing about a font), and open it takes as many lines as it needs. Nothing overflows the phone in either state — checked at 390 px, where the fed-back bug was a special-service pill 219 px wide printing over the prediction beside it. |
| A special departure is a bus, not a string | Three different things were called "special". A **variant** is the operator publishing one number under several `service_type`s; a **remark about the trip** ("Special Departure", "only operates on Mondays to Fridays") marks a bus that runs a different pattern; and a **remark about the stop** — "The final bus has departed from this stop" — marks no bus at all. The third was being badged purple on every ordinary row of a quiet stop, which is worse than printing nothing, so `remarkKind` separates them (`packages/core/src/specials.ts`): a tensed status line is not a service note, while "Final Bus" and "Last Bus" still are. Duplicate detection was also matched to the second: KMB re-publishes one vehicle under a second service type **8 seconds apart** (2F answered 21:35:00 on type 1 and 21:35:08 on type 2 for the same bus), and sometimes re-publishes it with a different state, so neither the clock nor the state can be compared literally. Two lists are the same buses when they pair up in time order with a **constant offset** — within a minute of each other and agreeing to within 15 s. On a live snapshot of 433 routes, 8,540 special variants with predictions, the old exact rule folded **8** and this one folds **126**: the other 6,657 are the next buses along the route, hundreds of seconds out, and a looser rule asking only "is each within 90 s of something" would have hidden 430 of them. |
| "Running now" is a route-level question | A stop can only answer for its own kerb, and only for the next twenty minutes, so the app could never say whether a special variant is out today — only whether one happened to be arriving here. The route screen now asks the operator directly: KMB answers a whole route in one call per `service_type`, so `fetchRunningVariants` makes one call per published variant and `runningServiceTypes` reports the types with a bus, printing *"Running now: the standard service and one special variant."* under the switch. Verified live on 2F, whose outbound run has both service types on the road. Nothing is claimed when no variant answered — "no data" and "no special today" are different statements — and the line is KMB/LWB only, because Citybus and the minibuses carry no variant dimension to ask about. |
| "Special" that is really the ordinary service is folded in | KMB lists a number under several `service_type`s, and sometimes the special type carries the same buses. 5C at Tsim Sha Tsui Star Ferry published 20:00 / 20:15 / 20:30 under both type 1 and 2, so one bus appeared twice and one copy was badged "Special". A live snapshot of all 288 special KMB variants found **60** that publish identical departures at every shared stop (`docs/kmb-duplicates.md`). Those are folded into the ordinary row. The test is exact — one extra or missing time keeps the variant, badge and all — and two empty lists are not evidence, so variants with no prediction keep their row. The route screen still offers the operator's own Standard/Special switch. |
| A route's stop list keeps every call, including the one back to the start | Two kinds of call were being deleted. A **circular route lost its last call**: 5R publishes 18 calls with the first and last at Kai Tak Cruise Terminal, and the app drew 17 — the return leg is a stop you can get off at. And a stop the local directory had never seen was dropped entirely, leaving the numbering jumping 1, 2, 4, 5: minibus 54 "Central Ferry Piers → Queen Mary Hospital (Circular)" publishes **24** calls and the app drew **22**. Only stops repeated *consecutively* are collapsed now (the same kerb listed twice), and an unknown stop is drawn with the name the operator sent, with no distance claim attached (`assembleRouteRows`, `packages/core/src/routeStops.ts`). |
| A minibus direction is worked out from its stops, not its label | The minibus feed names the *route*, not the bound: `route_seq` 1 and 2 carry identical termini, so the build marked both "O" and de-duplication folded each return trip into its outbound trip — **370 published return directions could not be opened anywhere in the app**, and the route screen never offered a Direction switch for minibuses. `route_seq` is the direction (1 one way, 2 back), and the stop sequence proves it: the return trip starts where the outbound one ends. The build now compares the two ends of each variant (≤800 m, because a terminus has two kerbs), marks the return trip "I", swaps its termini and keeps it — the catalogue went from 770 minibus rows to every published variant (1,161 today). `scripts/audit-minibus.mts` checks the result against the operator's own catalogue and writes `docs/minibus-audit.md`. |
| A shared minibus number is not a family | `69` is both a Cyberport–Quarry Bay route and a Laguna City–Kowloon City one, run by different operators. They are separate rows, so the line view scopes itself to its own `routeId` (no three identical "Standard" pills) and the direction switch pairs on `routeId` — otherwise flipping direction could jump to an unrelated route that happens to share the number. |
| Search is prepared once, not per stop | A keystroke used to cost **395 ms** on desktop: three name fields re-normalised (NFKD plus three regex passes) and acronyms rebuilt for all 14,147 stops, a distance measured from every one of them, and sixty candidates each sweeping the whole directory to find their neighbours. Names are now normalised once and cached by directory identity, a per-stop letter bitmask rejects a stop with one integer test, distances are filled in only for the score groups the list actually reaches, and clustering only looks inside the grid cells that could contain a kerb within 200 m. **395 ms → 13 ms per keystroke**, with the rows returned byte-for-byte identical (checked against a deliberately naive reference over 41 stop queries and 24 route queries by `scripts/check-search-parity.mts`). |
| Back returns to the screen you came from, not to the homepage | Every back button used to go to the nearby list, which was a lie on a screen that had been opened from a stop, and it discarded a search that had been typed to get there. Screens now form a stack (`apps/web/src/navigation.ts`), mirrored into `window.history` so the phone's back gesture and the hardware key agree with the on-screen button. The label says where it goes — the stop name, the route number, or "Stops" — because a chevron above a word that names a different destination is worse than no word at all. |
| One back press pops one screen | A phone can deliver the same back twice: the system edge gesture arrives as `popstate` while this app's own swipe is mid-drag. Pops are de-duplicated inside a 350 ms window, and if a webview accepts `history.back()` without ever dispatching the event, the stack pops itself after 250 ms rather than leaving the button dead. |
| Swiping back is edge-only, and never vertical | The gesture starts within 28 px of the left edge, commits at 80 px of travel (or a 0.5 px/ms flick), and is abandoned the moment a drag turns vertical — scrolling a stop list must never become navigation. The screen tracks the finger so the drag is reversible, which is the only cue that a gesture is safe to try. |
| A search outlives the tap | The query is the reader's context. Selecting a result used to blank the field, so every look at a stop cost a retype; tapping outside cleared it too. Now selection only closes the panel, tapping outside only closes the panel, and returning to the list reopens the results for the text still sitting in the box. Escape closes first and clears second. |
| One departure can be followed down its route | Tapping a departure in a stop list opens the line view showing when *that bus* reaches each stop, not the route's generic stop list. No feed publishes a vehicle id, so the bus is identified by consistency: it cannot reach stop 12 before stop 11, so a forward pass takes the earliest prediction at each stop that is not before the previous stop, and a backward pass the latest that is not after the next one (`packages/core/src/timeline.ts`, bounded by a 90-minute horizon). Unmatched stops say so instead of being interpolated. KMB answers the whole route in **one** call (`route-eta/{route}/{service_type}` — 142 rows for 102/1, both directions, three buses per stop); Citybus has no route-level feed, so it costs one relayed request per stop, and GMB one per stop too. |
| The tap names the stop; the feed's `seq` does not | Anchoring the trace on the `seq` that came with the arrival put Citybus 7's bus one stop early: the ETA feed says the Central Ferry terminus is seq 1, the route-stop list says 2, and on a joint route the two companies number their own directions in opposite ways. The tapped stop's `operator:stopId` is the identifier both sides agree on, so it decides where the bus is and the feed's number is only a fallback. |
| Following a bus stops where the predictions stop | Each operator lists only the next two or three buses per stop, which is roughly twenty-five minutes of insight: measured on live feeds, KMB 102 traced **16 of 31 stops (29 minutes ahead) in 2 requests**, KMB 968 **11 of 20 (23 minutes)**, Citybus 11 **18 of 31 (38 minutes) in 32 requests** (`node_modules/.bin/tsx scripts/measure-trace.mts`). Past that point the list says so in one line — *"Citybus lists no time for this bus at the stops after here"* — rather than filling the screen with dashes or inventing a time. |
| A journey label is the operator's, and it is in both languages | Citybus names every journey it runs, but names it in a timetable column: seven CTB 9 rows shipped as "Alternate 1/2/3" over "Sun & PH Routeing (omit Cape D'Aguilar)" with an empty Chinese slot, so in 繁 mode they were indistinguishable, and the row the feed's stop list actually *is* (「經鶴咀及大浪灣班次」) had no label at all because the operator's copy of it had been dropped as a duplicate. The label is now the operator's own name for that journey, in both languages, with the shorthand rewritten ("Sundays & public holidays, not via Cape D'Aguilar") and the Chinese punctuation fixed; the build matches labels to journeys by stop **sequence**, not by English text, so a rewritten label still belongs to the row that runs it. A journey the operator does not name carries no label, and 82 page-scraped patterns the operator's current list no longer contains were retired rather than shown as unnamed rows. |
| When Citybus prints no 正常路線, its first running is the normal | Citybus names one journey per direction 正常路線 for 607 of 655 directions and none for the other 48. 9 is the case riders notice: four conditional runnings (經鶴咀班次, 經鶴咀及大浪灣班次, two Sunday-and-holiday routeings that skip 鶴咀) with no ordinary run behind them, and a government stop list that is the *union* of all four — 20 kerbs including 鶴咀 and 大浪灣, which no Sunday bus calls at. That row was labelled "Normal departure", which is a service the operator does not run and, on a Sunday, a kerb nothing stops at. The operator's own order settles it: the first running it prints is the normal, and the row takes that running's stops and name (9 outbound opens on 經鶴咀班次, 19 kerbs). `npm run audit:routes` fails if any such row is not the operator's first running, by name, in both languages. |
| A kerb only the alternates reach says so, even when several do | The stop screen marks a Citybus kerb violet when only an alternate calls there, which used to mean "exactly one alternate" — so any kerb two alternates shared printed nothing at all, as if the ordinary bus served it. 51 kerbs are like that (9's 大浪灣, reached by both Big Wave Bay runnings and by neither of the others; 14's 赤柱監獄). Every alternate row now carries `altStops`, the kerbs it calls at that the ordinary run's list does not, and the row reads 「替代走線 1、3」, opening to 「此站不經正常班次」 with each alternate's own sentence. A kerb the ordinary bus does call at still says nothing: a violet label that might be the ordinary service is worse than no label. |
| The index URL carries a content hash | One stable filename plus `max-age=86400` let an old v2 file outlive a v3 build. The build inlines a sha256 of the file into `?v=`, so new data is a new URL, the Worker can mark it `immutable`, and a stale copy can never be served again. |
| A minibus fare is per stop only when the table is flat | The app had always shown a minibus route's price as one number, because TD's `JSON_GMB.json` carries exactly one (`fullFare` per variant) — and its fare *table*, on the route page at `h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php?route_id=…`, was never read. It settles the question the app could not answer: when every origin-to-destination cell holds one number, the fare does not depend on where the rider boards, so every stop of the route costs it, and the number is provable rather than inferred (**397 of 1,161 variants**). When the table holds several numbers the fare depends on the journey, and the sections are places, not stops — "After Aberdeen Tunnel" is not a kerb — so anchoring them to the stop list would be a guess dressed as data. Those **693** keep the honest blank, with the full fare and the table's cheapest in the header ("Full fare $14.5 · from $3.5"); the route's `fare` is never copied down onto stops it does not describe. A flat route is only written when the two TD publications agree (**58 disagree**, one of them because the page announces a promotional $5.90 while the route record carries $5.90 against a standard $6.50 table), and a disagreement is left unpriced rather than resolved by preferring one department page over the other. Cost: 28 kB in the catalogue, no extra request — the fare map rides in `routes.index.json` beside the franchised fare book. |

### How smooth is typing, really?

Measured in a 390×844 viewport, typing `tsim sha tsui` one key at a time, against the
production bundle:

| | long tasks > 50 ms | slowest keystroke | median keystroke |
|---|---|---|---|
| before (`54ea192`) | 11 | 396 ms | 379 ms |
| after | 0 | 35 ms | 28 ms |

Re-measure with `node_modules/.bin/tsx scripts/bench-search.mts` (per-keystroke cost) and
`node_modules/.bin/tsx scripts/check-search-parity.mts` (results unchanged).

### What the minibus data looks like

`node_modules/.bin/tsx scripts/audit-minibus.mts` compares what we ship with the operator's
own catalogue (`/route/{region}/{code}`) and writes `docs/minibus-audit.md`. Current state:

| | |
|---|---|
| Minibus stops | 4,760 (all 8-digit ids, all inside Hong Kong, no duplicates) |
| Route variants `(routeId, routeSeq)` | 1,161 — every one published by the operator |
| Two-way routes with both directions openable | 385 of 385 |
| Directions published but missing from the app | 0 |
| Termini identical to the operator / ours adds a service descriptor | 1,770 / 540 field pairs |
| Termini that genuinely disagree | 18 fields, mostly the operator's own typos ("Princess Margaret Hosptil") |

Still open, and reported rather than hidden: three of our route ids are not in the operator's
current list (68, 76A, 811B). An arrival on the new id of 76A resolves to no number until
TD's dump catches up. The live-arrival check in that audit is skipped when the sandbox has
been rate-limited by CloudFront, which the script says out loud.

## Deployment

One Worker serves **both** the SPA and the Citybus relay, on the same origin — so
there is no cross-origin request and no relay URL to configure.

| Cloudflare setting | Value |
|---|---|
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` (empty) |
| Config | `wrangler.jsonc` (name `hketa`, assets from `apps/web/dist`, `run_worker_first: true`) |

| Route | Serves |
|---|---|
| `/__relay?url=…` | allowlisted, edge-cached proxy (Citybus sends no CORS header) |
| `/api/stop-eta?stop=&routes=` | one Citybus stop, every route, batched server-side |
| everything else | static assets with SPA fallback |

### Hong Kong only

The app is limited to visitors whose network location is Hong Kong, and the whole site
goes through the Worker so that the page itself can be refused (status **451**), not just
the data. `regionDecision()` in `packages/core/src/region.ts` makes the call from
`request.cf.country` — computed by Cloudflare from the connecting IP (IPinfo's data), never
read from a header a client could set — and it **fails closed**: no country, `XX` (unknown)
and `T1` (Tor) are all refused.

What that costs, stated plainly: a Hong Kong rider on a **VPN, a roaming SIM or a work
proxy** is refused along with everyone else, because their traffic leaves from somewhere
else. The refusal page says so, names the country the request arrived from, and lists those
three causes, which is the most a network-location rule can honestly do. A blocked visitor
also gets a `data-*`-free HTML page with no scripts, so nothing about them is loaded or
stored.

Data paths (`/__relay`, `/api/*`, `/data/*`) refuse in JSON so a loaded page degrades into
an error rather than a broken render; everything else refuses in HTML. The blocked page
carries the deployed build's file name, which is the only way to see *what* is live from
outside Hong Kong.

The level lives in one place — `run_worker_first` in `wrangler.jsonc`. `true` gates the page
as well as the data (current); a path list gates only what it names, which keeps static
assets free and unlimited but leaves the page open. The decision never changes: whatever
reaches the Worker is gated.

Both routes are defined once, in `packages/core/src/relay.ts`: the allowlist, the timeout,
the `/api/stop-eta` query rules and the fan-out pool. The Worker imports it and adds only
what an edge runtime offers — the cache and `ctx.waitUntil`; the Vite dev middleware in
`apps/web/vite.config.ts` imports the same module and adds only a Node transport. Before
that, each side carried its own copy of all of it, and the allowlist existed in three
places that had to be edited together or not at all.

CI runs tests/typecheck on every push; `.github/workflows/deploy.yml` is a manual
alternative for deploying from GitHub Actions instead. Typecheck also sets
`noUnusedLocals`/`noUnusedParameters`, because a stale import is how a removed feature
stays half-alive.

## Roadmap

1. ~~Stack + scaffold + adapters~~ ✅
2. ~~Citybus directory + GMB catalogue + multi-operator nearby board + pins~~ ✅
3. ~~Route search (find a line without being near it)~~ ✅ — ~~reorder saved lines~~ ✅.
4. PWA (manifest + service worker, offline shell) + **Document Picture-in-Picture**
   floating mini window.
5. Deploy to Cloudflare Pages + Worker; optional background push.
6. *(Optional)* Tauri shell for a true always-on-top window, then native
   WidgetKit / WinAppSDK providers reading a JSON snapshot.

## Data attribution

Real-time data from [DATA.GOV.HK](https://data.gov.hk) (KMB/LWB, Citybus, GMB
operators via the Transport Department). Unofficial client — arrivals are
indicative; always check the operator's own display.

## Screenshots

Screenshots of every state live in the repo root: `shot-loading-skeleton.png` (directory
loading), `shot-stop-dropdown.png` / `shot-dropdown-dark.png` (search results), and
`shot-route-detail.png` (a route's stop sequence).
