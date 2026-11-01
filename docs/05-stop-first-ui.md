# 05 — Stop-first UI, English copy, and the type scale

Replaces the earlier "route board" screen. Three changes shipped together in Step 2.5.

## 1. The screen model

```
Nearby stops  ──tap──▶  Stop detail  ──tap a line──▶  later departures
   (stop rows,             (one row per line,            (inline, no navigation)
    operator badges)        expandable)
```

**Why stop-first.** A rider standing at a kerb does not know the route numbers; they
know where they are. The previous build led with a route/line board, which inverted the
mental model and hid anything not already pinned. Now the stop is the entry point and
the line is the detail.

| Screen | Contains | Deliberately absent |
|---|---|---|
| Nearby stops | stop name (EN), distance in metres, operator badges | ETAs — a stop row answers *"is this my stop?"*, not *"when is my bus?"* |
| Stop detail | stop name, operators, distance, last-updated time, live/scheduled filter, **one row per line** | operator *filter* — you are already at the stop; filtering would only hide lines |
| Line row (collapsed) | route badge (operator-coloured), destination, operator, next departure + clock | — |
| Line row (expanded) | every published departure, ordinal + countdown + clock, `(timetable)` tag on scheduled rows | — |

**Operator information is optional/indicative** on the stop row: coloured badges, no
counts, no filtering. It answers "will the minibus I want stop here?" at a glance.

## 2. Nothing is capped

The audit that motivated this step:

| Stop | Routes served | With a prediction | Old 8-route cap hid |
|---|---|---|---|
| `CTB:001145` Central Ferry — Bus Terminus | 15 | 11 | 7 |
| `CTB:001171` Central (Ferry Piers) | 17 | 5 | 9 |

Two independent truncations were in play: a per-stop Citybus cap of 8 routes, and a
global 30-row slice. Both are gone.

- **KMB / GMB** publish all routes at a stop in one response — nothing to cap.
- **Citybus** does not. The reverse index `ctbStopRoutes` (built into index v3) lists
  every `(route, direction)` at a stop, and the Worker batches all of them in one
  `GET /api/stop-eta?stop=…&routes=…` call (concurrency 6, max 60, edge cache 20 s).
- Lines that are listed but have **no** prediction still get a row: destination from
  the `ctbRoutes` catalogue, ETA shown as `No prediction`. A missing prediction is a
  state, not an absence.

## 3. Typography

No webfont. The stack is `-apple-system → Segoe UI Variable → Roboto → system-ui`,
which is zero bytes, offline-safe (this is a PWA), and the typeface each OS is tuned
for; a 30–80 kB download would make the app look *less* native on every platform.
CJK fallbacks stay at the end of the stack because a stop with no English name still
needs glyphs.

- Type scale as tokens: `micro` 11 / `caption` 12 / `body` 14 / `lead` 15 / `title` 19 /
  `display` 23 px, each with its own line-height.
- Headings get negative tracking (`-0.012em`, `h1` `-0.02em`) and `text-wrap: balance`;
  body copy uses `text-wrap: pretty`.
- **All numbers are tabular** (`.num`, `font-variant-numeric: tabular-nums`, slashed
  zero) so a countdown ticking 9 → 10 does not shift the layout.
- Route badges are monospaced so `7` and `780` line up in the column, and the badge
  width is fixed at 4 rem.
- Fully uppercase operator names are title-cased at render time
  (`displayName()`), because KMB publishes `TAI PO CENTRAL` and shouting terminus
  names is the single biggest source of visual noise in the previous build.

## 4. Copy rules

- UI is **English only**; no Chinese labels anywhere in `apps/web`.
- A timetable time is never a countdown. `state: "scheduled"` renders as
  `Expected 23:05 (timetable)` and is hidden entirely when *Live predictions only* is
  on (the default, remembered in `localStorage`).
- The footer states, once, that times are the operators' own predictions and that
  this is an unofficial client.
