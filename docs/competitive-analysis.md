# HKETA competitive analysis — Hong Kong transit apps

> **Type: dated, time-sensitive product analysis.** This page is not a product specification or
> committed roadmap. Competitor features and cited availability can change; recheck the linked
> official sources and current [README](../README.md) before using it for a present-day claim.
> See the [documentation index](README.md) for how to interpret other snapshots.

**Prepared:** 2026-11-01  
**Product baseline:** repository at the commit “ui: remove manual stop pattern choices” and its README/logic specification.\
**Scope:** representative public-transport products, not an exhaustive market census or a hands-on ETA accuracy benchmark.

## Executive view

HKETA is best positioned as a **stop-first, multi-operator bus arrival board with careful route identity and departure following**. It is not yet a door-to-door, all-mode journey planner. Its differentiation is less about having bus ETAs that competitors lack—HKeMobility, Citybus, HKBUS and HK Bus ETA also aggregate multiple operators—and more about making a complex stop board and a particular bus's route understandable without silently confusing operators, directions, variants or repeated calls.

The largest product gap is **origin-to-destination planning across modes**. The largest go-to-market risk is **reach**: the project is browser-first and installable as a web app, but its deployed service is restricted to Hong Kong network locations. Native widgets, watches, offline shell, background push and alight reminders are also absent. These gaps matter because several alternatives already package those conveniences.

## Product baseline

The repository describes HKETA as a browser-first board for KMB/LWB, Citybus, NLB and green minibuses. It supports nearby and searchable stops, saved lines, published fares, English and Traditional Chinese, and following a selected departure through published calls. It carefully distinguishes live predictions from scheduled times and avoids inventing fares or treating a followed prediction chain as GPS vehicle tracking. See the [README](../README.md) and [logic specification](logic-spec.md).

The README also states that the manifest/install icons exist, but offline service-worker support, a floating Picture-in-Picture window and native desktop widgets are not shipped. It documents the Hong Kong network-location restriction for the deployed app. These are product facts, not judgments about whether those policies are intentional.

## Competitive set

| Product | Where it is strongest | What that means for HKETA |
|---|---|---|
| **HKeMobility (Transport Department)** | Broad official utility: public-transport, driving and walking search; schedules, fares and ETAs; live traffic and parking; bookmarks and traffic alerts. TD also says the GMB ETA system covers all GMB routes. [1](https://www.td.gov.hk/en/public_services/hong_kong_emobility/index.html) [2](https://www.td.gov.hk/en/transport_in_hong_kong/its/intelligent_transport_systems_strategy_review_and_/rtais/index.html) | It wins on official breadth and transport context. HKETA can win on the narrower “what is coming at this stop, and which route is this bus actually following?” task, with more deliberate bus-pattern and stop-call handling. GMB coverage alone is not a defensible differentiator. |
| **HKBUS — Hong Kong Bus (iOS)** | Direct bus-ETA competitor covering KMB, LWB, Citybus, NLB, green minibuses and MTR Bus. Its listing also advertises direct/one-transfer bus planning, fare and walking comparisons, maps, favorites/groups and widgets. [2](https://apps.apple.com/hk/app/hkbus-hong-kong-bus/id1480194097?l=en-GB) | This is the closest head-to-head product. Its route maps, transfer planning and widgets are meaningful gaps for HKETA. HKETA's opportunity is a fast web-based stop board and careful feed reconciliation—not simply “we combine operators too.” |
| **HK Bus ETA (Android, LoohpJames)** | Covers bus families including KMB, Citybus, NLB, MTR Bus and GMB; also lists MTR lines, Light Rail and some ferries, plus home-screen widgets and Wear OS support. [1](https://play.google.com/store/apps/details?id=com.loohp.hkbuseta&hl=en) | It reaches further beyond buses and is stronger on glanceable/watch use. HKETA can differentiate through stop-first browsing, its route-following flow and its careful treatment of live versus scheduled service. The similar product name also creates a search/discovery risk; clearer branding and store/search metadata would help. |
| **Citybus official app** | Its published guide lists ETAs for Citybus and several other operators, nearby-stop/map search, destination and point-to-point search, fastest/cheapest/less-walking options, fare concessions, service notices and alight reminders. It says bus distance/delay context is available specifically for Citybus vehicles. [1](https://www.citybus.com.hk/en/uploadedfiles/app_guide/en.html) | The operator app is broader than a simple Citybus-only tracker. It is especially strong on Citybus-specific vehicle context, alerts and trip utilities. HKETA's advantage is a neutral, cross-family board and consistent route identity rather than operator-specific extras. The feature guide is an official published description, not a current hands-on verification. |
| **App1933 (KMB/LWB)** | Official KMB/LWB ETAs and journey time, service/traffic news, bookmarks, route sharing, landmark search, nearest-stop navigation, fare/stop sorting and an alight reminder. [1](https://play.google.com/store/apps/details?id=com.kmb.app1933&hl=en) | It has operator-native service information and KMB/LWB-specific utilities. HKETA wins when a rider does not know the operator in advance or needs one board spanning several bus families. |
| **Citymapper** | A broader journey-planning benchmark: its published Hong Kong coverage includes MTR, Light Rail, buses, ferries and trams; its app listing describes multimodal options, real-time times, step-by-step journey guidance, alight alerts, sharing, offline trip support and wearables. [2](https://play.google.com/store/apps/details?id=com.citymapper.app.release&hl=en_SG) [1](https://citymapper.com/news/710/welcome-hong-kong) | It is stronger at choosing and navigating an end-to-end journey. HKETA's narrower opportunity is detailed bus-stop arrival and native route/call accuracy. Published features can vary by city and line; this analysis does not test Citymapper route quality live. |
| **Google Maps / Google Transit** | Familiar map-based discovery and trip planning. Google says agency stop, route, schedule and fare data can be integrated into Maps; live arrivals, service alerts and vehicle positions depend on agencies submitting real-time feeds. [5](https://support.google.com/transitpartners/answer/1111471?hl=en) | It has a large discovery advantage and a much broader map context. HKETA can provide a more focused bus-specific view and should not claim better live coverage everywhere without a route-by-route benchmark. |

## HKETA's advantages

1. **A real stop-first workflow.** Nearby results and opened boards are organized around canonical stop groups, with requests scoped to the chosen stop rather than an unbounded “all nearby services” view. A rider can start from where they are standing instead of first knowing the operator or route number.
2. **Cross-operator identity discipline.** KMB/LWB, Citybus, NLB and GMB are normalized into one interface, while route number is not mistaken for route identity. Verified joint services are merged only when the published boarding-call relationship supports it. This is a substantive reliability advantage in Hong Kong's overlapping route-number and joint-operation environment.
3. **Better explanation of what an ETA represents.** Live, scheduled, no-signal and stale states remain distinct. The app avoids turning a timetable time into a live countdown, avoids guessed fares, and preserves repeated visits to the same stop as separate calls.
4. **Following a particular departure, not just opening a generic route.** The selected departure anchors a best-effort prediction trace through published stops. Pattern resolution uses native evidence and schedule evidence when it can; the interface does not pretend that this is GPS tracking or that an ambiguous bus has a known pattern.
5. **Local and low-friction presentation.** The web app has English and Traditional Chinese, theme support and an installable manifest without requiring an app-store download. That is useful for a first-time or occasional rider, although it does not replace native widgets or offline support.

These strengths are mostly about **fidelity and focus**, not unique data access: the Government, operators and established bus apps also publish or display broad ETA coverage.

## What is missing, in priority order

### 1. Door-to-door, multimodal planning — biggest functional gap

There is no general origin/destination planner comparing bus, MTR, Light Rail, tram, ferry and walking combinations, no direct/transfer recommendation, and no fastest/cheapest/least-walking trade-off. HKeMobility, Citymapper and Google Maps are built around this question; HKBUS and Citybus also advertise bus-oriented trip planning. A rider who knows the destination but not the route still has to leave HKETA for another app.

**Practical scope:** start with a bus-only direct/one-transfer planner using reliable stop links, fare and walking-distance estimates; later add multimodal deep-links or integrations rather than trying to reproduce every rail/ferry network at once.

### 2. Distribution and access — biggest adoption risk

A PWA is convenient once discovered, but app-store presence, automatic background updates, home-screen widgets and watch surfaces are absent. The documented Hong Kong-only network restriction also creates friction for overseas visitors, roaming users, VPNs and some work networks. Decide deliberately whether this access policy is essential; if it is, offer a clear public explanation and a safe demo/preview path. The product name should also be clearly distinguished from the existing “HK Bus ETA” listing. [1](https://play.google.com/store/apps/details?id=com.loohp.hkbuseta&hl=en)

### 3. In-journey guidance and alerts

HKETA's route-following view is prediction matching, not a turn-by-turn travel companion. There is no documented alight reminder, background arrival alert, route-disruption push, or trip sharing. Citybus, App1933 and Citymapper all advertise some combination of reminders, service notices, step guidance or shareable ETAs. A first useful version would be a foreground alight reminder and opt-in saved-route service notices; native/background reliability would need platform-specific work.

### 4. Map and vehicle context

The current app emphasizes stops and route/call lists rather than a map-first overview. It does not surface a Citybus-style distance-to-stop or vehicle movement status, and its route page is not a full visual route map. Maps can improve stop confidence for visitors and unfamiliar routes, but vehicle-position claims must stay tied to what each operator actually supplies.

### 5. Fare and access detail

HKETA shows published boarding fares, but does not plan around Octopus interchange concessions, sell tickets, or compare a bus option against rail fares for a complete trip. It documents English and Traditional Chinese, but not a dedicated Elderly/large-text mode or barrier-free route planner. These are secondary to planner/distribution gaps but matter for visitors and accessibility.

## Recommended positioning and roadmap

**Positioning:** “The Hong Kong bus arrival board that gets the stop, operator, pattern and departure right.” Do not lead with “all-in-one transport planner” until trip planning, access and platform features catch up.

1. **Near term — earn trust and reach:** make the Hong Kong-only availability constraint explicit; clarify ETA provenance/freshness on the screen; improve install/discovery and distinguish the HKETA brand from similarly named apps.
2. **Next — daily utility:** add opt-in reminders/service notices and a compact home-screen surface. Decide whether the PWA can meet the required background/widget reliability or whether a native shell is needed.
3. **Then — decision support:** add a bus-only direct/one-transfer planner with walk distance, fare and time trade-offs; add route/stop maps where the data is trustworthy.
4. **Only later — broader modes:** integrate MTR/ferry/tram planning if there is a clear data and maintenance strategy, or deep-link to a full multimodal planner instead of maintaining a second copy of all those networks.

## Method and caveats

Competitor feature descriptions above come from public official pages/store listings, not a same-device usability test. Feature availability and live ETA coverage can vary by route, operator, platform and version. No comparative arrival-time accuracy claim is made; proving one would require a controlled sample across the same stops, dates and vehicles. The HKETA feature inventory is based on the repository README and source at the product baseline noted above.
