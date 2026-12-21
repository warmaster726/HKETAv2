# Production scan — 10 November 2026, 17:24–17:27 HKT

> **Type: one-off historical browser/production scan.** These observations describe only the
> build, connection, and viewport recorded below. They are not a current deployment check or a
> maintained product rule; later code, configuration, or deployments may have changed them. Use
> the [access policy](docs/geo-restriction.md) and [logic specification](docs/logic-spec.md) for
> current expectations, then verify the live site separately when needed.

Build served: `/assets/index-DIe1IZit.js`, built 2026-11-10T09:21:40Z (i.e. the commit “Cover the destination row split with tests of its own”).
Access: the production URL answered 200 from the test environment; the Hong Kong gate is indeed gone.
Browser: Chromium, 390×844 (mobile), English, Traditional Chinese and dark theme.
Console: 0 errors, 0 warnings across every screen below.

Screenshots in the workspace: `scan-01-home.png` … `scan-09-following.png`.

## What is right

- Home, stop board, route view, expanded departures and Following all render, in both languages
  and both themes.
- 84M's three destinations are three separate rows at Chevalier Garden Bus Terminus, each with
  its own arrivals, and the violet marks name the special trips.
- An "Arrival Only" call is labelled as such, and its fare line still says "boarding here", which
  matches the boarding-fare rule rather than the drop-off.
- The Citybus terminus board shows 15 lines with the destination as the heading and "Arrival
  Only" as a secondary line.

## Presentation issues found

Ordered by how much they mislead, not by how hard they are to fix.

1. **The language control changes language without changing place names.** Switching to 繁 kept
   "Central Ferry - Bus Terminus" as the stop title and "Citybus" as the operator badge, while
   every label around them became Chinese. Operator English names are fixed brand names, but a
   stop title displayed under a Chinese interface is inconsistent with the rest of the screen.

2. **A very long destination is truncated in the row and again in the route header.** At
   Chevalier Garden the collapsed rows read "Lok Fu, Kwong Yuen…" and "Chevalier
   Garden…"; the opened panel and the route header add a "Show full name" control instead of
   wrapping. The full text exists, so this is a layout choice, not missing data — but a rider
   comparing two rows cannot tell the two long names apart at a glance.

3. **Resolved: ambiguous-pattern status copy was removed from departure rows.** Pattern choices
   remain available when native data identifies multiple journeys, and route-detail selectors still
   include an unmarked Standard option beside named alternatives.

4. **The mismatch between the collapsed time and the expanded first departure.** The 84M
   "Special trip 1" row counts down to 1 min while the expanded panel's NEXT entry at the same
   minute reads "17:27"; the closed row's secondary line shows 17:39/17:40…, so the same
   departure appears under three different descriptions on one screen.

5. **Fare and price lines compete for the same space.** "KMB · $7.5 then 17:39 ◆17:39, 18:03"
   packs operator, fare, "then" and two times into one 11 px line; with the violet pill below it
   the row is three lines tall on a phone. The same information fits in the expanded panel.

6. **"Not enough KMB data to match this departure confidently before here"** appears above the
   stop list when Following a departure from its first stop — where there is, by definition,
   nothing before it. The sentence is technically true and reads like a fault.

7. **A "Stop" button in the Following banner** sits where a rider would expect a way back to
   the departure list; its label does not say what it stops.

## Not issues (checked and correct)

- "Location is blocked for this site" is browser geolocation being denied in this environment,
  not the app's former country gate.
- The "5 min" legend with a green signal and "12:45" is the colour key for live versus
  timetable times, not a stray countdown.
- "Arrival Only" rows are separated, not reordered away; the 84M terminal row staying at the
  top is the documented boarding-call rule.

## Untested in this scan

- Saved lines, since no pin was created during the scan.
- Joint KMB/LWB–Citybus rows on a shared kerb.
- NLB and green minibus screens.
- Light theme, and any device narrower than 390 px.
