# Citybus mobile API — build-time role and discovery notes

**Role:** mixed document. The current build role and refresh path are maintained below; endpoint
investigation, traffic measurements, sample counts, and design proposals are historical evidence.
Do not use historical counts as current inventory. See the [documentation index](README.md) and
[Data sources and maintenance](data-sources.md) for authority and freshness.

## Current project role

The committed Citybus mobile census supplies the operator's published stop order, bilingual
journey descriptions, and per-stop fare inputs to the build. It is a build-time source: the
browser does **not** perform this PHP journey crawl when a rider opens a line. Runtime boards use
the built catalogue and the normal stop/ETA adapters. The Worker still sees asset/index requests;
prebuilding avoids extra mobile-site requests, not every Worker invocation.

To refresh, run `npm run variants:ctb -- --all`, `npm run variants:names -- --all`, and
`npm run variants:build`, then rebuild the catalogue with `npm run data:routes`. The routine
`data:refresh` chain builds from the existing mobile census cache; it does not fetch that census
itself. Current record counts must be read from the committed input/output artifacts, not from
the historical measurements below. See [data-sources.md](data-sources.md) for prerequisites and
cautions.

## Historical API discovery and sizing notes

The endpoint/session investigation below is retained for maintainers. Its sample prices,
126/148-variant plans, byte budgets and statements about the then-current pipeline are
historical measurements/proposals, not the current shipped inventory or a new performance
benchmark. Current behaviour is specified in [logic-spec.md](logic-spec.md).

`mobile.citybus.com.hk` is a server-rendered PHP app (`/nwp3/`) that loads its screens as HTML
fragments over XHR. Three of those fragments are, between them, a complete answer to the
question this repo has been grinding out of the desktop route pages one page at a time: **which
journeys does a Citybus number actually run, and which stops does each one call at.**

Probe it with `node scripts/probe-ctb-mobile.mjs 6 12 796X --stops`. It writes nothing.

## The three calls

| Call | Returns |
|---|---|
| `routesearch.php?rtype=&skey=<code>&l=0&savecookie=` | every route whose number **starts with** `<code>`, one row per direction. Each row carries its index (`lid`), the number it shows, its destination, and its operator notes ("城巴, 循環線"). |
| `getvariance.php?lid=<lid>&l=0&cur=0&rdv=&bound=` | the **variants** of that route and direction: a name, and a token. |
| `getstopinroute.php?info=<token>&l=0&cur=0` | that variant's stops **in order** — `stopclick1('<six-digit id>'` per row, with the stop name and the adult/child/elderly fare from that stop. |

The token is the interesting part:

```
1||G||6-EXS-2||赤柱監獄開出||CTB***6-EXS-2***1***44***10237***I||
    │        │        │               │            │  │      │   └ direction (I / O)
    │        │        │               │            │  │      └— ?
    │        │        │               │            │  └— number of stops
    │        │        │               │            └— variant number within the route
    │        │        │               └— the operator's internal route key
    │        │        └— the variant's name, in Chinese
    └────────┴— display cruft
```

So the operator's own data model is `(route key, variant number, direction)` — the same three
dimensions the app needs, given to us instead of inferred.

## The operator names its own patterns, in both languages

`getvariance.php` takes the same `l` parameter as the rest of the site: `l=0` Chinese, `l=1`
English, `l=2` simplified Chinese. The journey names come back translated, the keys do not:

```
7-CEF-3   l=0 繞經置富花園班次         l=1 Departure via Chi Fu Fa Yuen
7-CEF-2   l=0 清晨繞經華富班次         l=1 Early morning departure via Wah Fu
6-EXS-2   l=0 赤柱監獄開出             l=1 from Stanley Prison
962-LUM-2 l=0 經掃管笏班次             l=1 Departure via So Kwun Wat
```

That sentence is the **official description of the pattern** — the thing a rider reads on the
operator's own timetable — so the catalogue prints it verbatim instead of the note it used to
derive by comparing stop lists ("via Chi Fu Close, Block 1- 7 Chi Fu Fa Yuen and Chi Fu
Landmark, plus 1 more stop"). A derived note describes a difference and needs counting; the
operator's name describes the journey. `npm run variants:names -- --all` refreshes them: a
search plus a variant call per number, no stop lists, about 1,200 requests. Two journey names
are deliberately not printed by the app: `正常路線` / `Normal Routeing`, the operator's word for
"this is the plain run", which would contradict the violet "Alternate" pill it sits beside.

## Why this is cheap

- **No captcha.** The captcha on this site guards the ETA call only (`checkCall.php?type=eta`).
  Route, variance and stop lookups are plain GETs once a session cookie has been picked up from
  `/nwp3/`.
- **Three requests per number**, not one per advertised `(routetype, company)` page plus a
  20 kB render check: `routesearch` → `getvariance` per direction → `getstopinroute` per
  variant. A number with two directions and three variants costs six.
- **No direction guessing.** The direction is in the token. `attributeDirection()` exists
  because the desktop pages make you work it out from a heading and a stop overlap; here there
  is nothing to work out.

### One trap: the search result lives in the session

`lid` is an index into *the last search this session ran*, so requests must be sequential per
session (or one session per worker). A first census run with three concurrent workers against
one cookie reported 285 variant entries; the same 157 numbers fetched sequentially report
**445**. The concurrent number was not an approximation, it was wrong.

## What it finds

157 numbers — the 42 the fare pages advertise more than one page for, plus the 32 the catalogue
already carries a variant for — fetched sequentially: **443 requests, about three minutes**.

| | Mobile site | This catalogue |
|---|---|---|
| Number-directions | 286 | 868 Citybus rows |
| Variant entries | 445 | 48 variant rows |
| Numbers with more than one variant in a direction | 72 | 32 |
| Variants beyond the normal route | **159** | **48** |

Spot checks, all against the catalogue as it stands:

| Number | Mobile site | Catalogue today |
|---|---|---|
| 15 | 10 variants (2 directions) — night/Sunday diversions, morning short-workings, a Racecourse variant, two "adds Hong Kong Observation Wheel" runs | 2 variant rows |
| 12 | 6 variants — weekday-morning run via a different alignment, a temporary-terminus working | 1 variant row |
| 76, 788, 973, 9, 7 | 7–8 variants each | **none** — these numbers are not even in the multi-page set |

## It agrees with the data we already have

For `6` inbound the mobile site's normal route (`6-EXS-5`) is 42 stops and its
"赤柱監獄開出" variant (`6-EXS-2`) is 44, starting at `002305`. Fetched in order, its stop ids and
adult fares match `data/fare-stops.json` `6|I` **43 of 43 rows, in sequence** — the only row the
comparison could not use is the last, where the operator prints no fare.

That also turns up something worth knowing about the current pipeline: the hkbus feed's single
stop list for route 6 **is** the prison-departure variant (44 stops, first `002305`), not the
42-stop normal route. The feed carries one of the operator's variants, and which one is not
labelled — which is exactly the ambiguity `attributeDirection()` has been papering over.

## The split we landed on: bytes for the durable, requests for nothing transient

A variant can be paid for in two currencies, and the exchange rate is worth writing down:

- **materialised** — bytes in `data/routes.index.json`. Paid once per build, downloaded in the
  background, cached per device by content hash. No per-variant mobile-site request is needed;
  the index download still passes through the Worker for `/data/stops.index.json`.
- **resolved** — zero bytes up front, then one Worker invocation plus three upstream requests
  per open (route search, variant list, stop list), on a free plan that allows 100,000 requests
  a day, 50 subrequests per invocation and 10 ms of CPU. And it puts an undocumented PHP host
  into the request path.

Measured on a subset of the numbers that actually have more than one journey, one materialised variant
row costs about **29 bytes gzipped**:

```
census: 381 numbers, 946 journeys, 22,743 stop entries (583 kB, 60.6 kB gzipped)
admitted: 148 variants (96 new, 52 already carried at 80% overlap; 139 normal, 11 duplicates)
split: 126 service variants, 22 temporary diversions
cost if materialised: 38840 B raw, 4230 B gzip = 2.02% of the 209584 B gzip catalogue (budget 5%)
decision: MATERIALISE 126 SERVICE VARIANTS (+3625 B gzip, 1.73%) and hold back the 22 temporary
          diversions (+1141 B) — they expire faster than a build, and a diversion that ended is
          worse than no row
```

`node scripts/plan-ctb-variants.mjs` prints that and exits 1 if the plan breaks the budget, so a
build notices rather than a reviewer noticing later. The rule it applies, in order:

1. **Service variants are materialised.** A named variant — a night routing, a short-working, a
   Sunday alignment — is timetable, and timetable belongs in the table. 96 of the 148 are not
   in the catalogue today; carrying them takes the file from 209,584 to about 213,200 bytes
   gzip, which is one account of a file already fetched in the background.
2. **Temporary diversions are not.** 「臨時交通安排」 is news, not timetable: the device cache
   holds the catalogue until the next build, so baking in a diversion is how the app ends up
   showing a route that stopped running on Tuesday. That is the same rule as stale fares —
   when it is not current, remove it rather than show it.
3. **If the durable set alone breaks the budget, nothing ships** and the plan exits 1. The
   budget is 5% of the catalogue's gzip size; at 1.73% today there is room for roughly three
   more rounds of this before the question has to be reopened.

### Why the crawl is not a Worker job

Even in the "resolved" case the Worker would only ever fetch one variant. The census itself —
378 numbers, about 1,100 requests — cannot run there at all: 50 subrequests per invocation
against the free plan, a 10 ms CPU budget against 70 kB HTML fragments, and a `lid` that only
means anything inside the session that ran the search. It runs in the build, in CI, where none
of those limits apply and the result can be cached in `.cache/ctb-mobile/`.

### Where B still earns its place

The mobile site is one source; the desktop route pages are another, and the two disagree in
ways worth seeing. The admission rules stay as they were — a table that cannot be placed in a
direction is reported, not filed; a duplicate stop list earns no row (the 11 time-only variants
above); a number the fetcher could not read is named rather than counted as "no variants". The
existing audit (`npm run audit:ctb-patterns`) then compares what we ship against what both
sources say, which is how "52 of the 148 are already carried" became a measurement rather than
a hope.

## Fares come with the stop list

The stop list page carries the price to board at every stop, in the row's own `title`
attribute: 「1-赤柱監獄, 東頭灣道 成人 11.4 小童 5.7 長者 5.7」. There is no separate fare request —
the same `getstopinroute.php` call that gives a variant its stops gives its prices, which is why
fares belong in this document rather than in one of their own.

### It corroborates the source we use now

Comparing the 289 fare tables this app holds for these numbers against the mobile site, stop by
stop:

| | |
|---|---|
| Stops compared | 6,896 |
| Same fare | **6,651 (96.4%)** |
| Different | 245 |
| Stops the mobile site lists that our table does not | 0 |
| Headline "full fare" (`data/fares.json`) agreeing with the origin fare | **71 of 71 numbers** |

So the hkbus fare feed is not the problem. The disagreements are concentrated in variants, and
they are the interesting part.

### The one table per direction is the thing that is wrong

`fareTableKey(operator, number, direction)` stores one price per stop per direction, on the
assumption that every journey of that direction charges the same. On a short-working it does
not:

```
4|O 「星期一至六晨早班次，田灣開出」
   港澳碼頭, 干諾道中      ours 4.9  →  mobile 7.1
   中環 (林士街)           ours 4.9  →  mobile 7.1
   恒生銀行總行大廈        ours 0    →  mobile 7.1   (a fare we hide altogether)
```

The `0` is the direction table saying "drop-off only, no boarding here", which is true of the
all-day journey and false of the morning one. Across the 126 durable variants: **93 stops price
differently, 62 of them a fare the app currently hides**, spread over 18 variants. That is a
rider standing at the kerb being shown nothing where the operator charges $7.1.

### What it costs

| | Bytes | Share of `fare-stops.json` |
|---|---|---|
| 126 per-variant tables, adult only | 5,812 B gzip | 2.58% |
| …with child and elderly as well | 5,892 B gzip | 2.62% |

The three tariffs cost 80 bytes more than one, because they move together — so if the UI ever
shows child or elderly fares, the data is already there. Until then the app keeps one number
per stop, which is what it shows.

Either way it is the same exchange as the variants: 4.6 kB of stored table against a Worker
invocation and three upstream requests for every rider who opens a variant. The budget rule is
unchanged — 5% per file, both files are at 2.6%, and `plan-ctb-variants.mjs` prices the fare
side alongside the catalogue side and exits 1 if either breaks its budget.

The model change this implies is small and additive: a fare table keyed by
`(operator, number, direction, variant)`, falling back to the direction table for stops the
variant table does not list. Nothing about the current rows changes; the variant table only
answers where the shared one was wrong.

## Caveats

- **Undocumented.** These are the app's private endpoints, not a published API. Nothing promises
  the fragment markup or the token format stays as it is, so a fetch layer needs a contract test
  and the desktop scrape kept as a fallback — the same posture as every other unofficial source
  in `docs/data-sources.md`.
- **HTML, not JSON.** Parse with narrow patterns and fail loudly when they stop matching, rather
  than emitting a short list that looks like "this route has no variants".
- **Chinese-only names.** "赤柱監獄開出" is accurate and rider-facing; the app's existing English
  notes ("via … · not via …") are derived by diffing stop sets. Use the operator's name as
  provenance and keep the derived English as the label, or show both.
- **Prefix search.** `skey=6` returns 75 rows including 6A, 6X, 61R, 63, 601…, so filter on the
  number each row displays. Querying every returned `lid` costs 24× the requests for nothing.
- **Be polite.** Sequential with a 250 ms delay was stable; 3 workers against one session was
  not, and hammering a PHP app that owes us nothing is how a source disappears.
