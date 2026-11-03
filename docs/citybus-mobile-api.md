# The mobile site publishes the variants we have been reconstructing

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

## Two ways to use it

**A. Adopt it as the variant source.** One pass per number gives every variant with a name, a
direction, and an ordered stop list; the build then writes one row per `(code, direction,
variant)` instead of inferring extras from page-to-page differences. Fares and stop order come
from the same page, so the two sources agree by construction rather than by audit.

**B. Keep the desktop scrape and use this as the oracle.** Cheaper to justify, since nothing
rider-facing changes: run both, and the mobile site says what is real, which direction it
belongs to, and which of our rows are phantoms. The 19 stop tables the pattern audit still
reports as missing are exactly the question this answers.

Either way the audit (`npm run audit:ctb-patterns`) stays the gate: measure before, measure
after, and do not loosen a threshold quietly.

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
