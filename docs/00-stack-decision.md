# Step 0 — Language & Framework Selection

**Project:** HK Bus ETA — real-time arrivals at nearby stops for a user-selected set of routes (KMB/LWB, Citybus, GMB, later NLB/MTR), web-first, cross-platform, system light/dark, later usable as a Windows/macOS widget.

**Decision date:** 2026-11-01

---

## 0. Decisions confirmed with the user (2026-11-01)

| Question | Decision |
|---|---|
| Language & stack | **TypeScript + React 19 + Vite + Tailwind v4** ✅ |
| Widget strategy | **PWA first, browser-only as long as possible** — floating mini window via **Document Picture-in-Picture**; Tauri deferred, native OS widgets deferred |
| Hosting | **Cloudflare** (Pages for the static app + Workers for the optional relay/API) — matches the user's existing Cloudflare project setup, so it stays one dashboard |
| v1 operators | **KMB/LWB + Citybus + Green minibus (GMB)** |

Consequence for the roadmap: Step 4 becomes *"PWA + Document PiP mini window"*, and
the Tauri shell / WidgetKit / WinAppSDK work moves to an optional Step 6 — the app
must therefore be fully useful **without any native toolchain**, which is exactly
what the browser-first architecture already gives us.

---

## 1. The constraints that actually decide this

Before comparing frameworks, four hard facts about the data and the platform narrow the field enormously.

| # | Constraint | Consequence |
|---|---|---|
| C1 | Every HK ETA feed is a **JSON REST GET, no API key, ~1 min refresh granularity** (KMB `data.etabus.gov.hk/v1/transport/kmb/`, Citybus `rt.data.gov.hk/v2/transport/citybus/`, GMB `data.etagmb.gov.hk`, NLB `rt.data.gov.hk/v2/transport/nlb/`). | There is **no server-side compute problem**. No database, no auth, no scraping. A static front-end can do 100% of the work. |
| C2 | The feeds are **CORS-enabled** (browser-callable) — verified `access-control-allow-origin: *` on KMB, Citybus V2, GMB **and** the TD GeoJSON files. The TD routes-and-fares GeoJSON *does* allow CORS but is **20.6 MB (GMB) / 78.5 MB (BUS)** and ships a UTF-8 BOM. *(Corrected 2026-11-01 — the widely repeated "no CORS" claim is wrong; size is the real blocker. See `01-verified-api-notes.md`.)* | Direct browser → government API works, so **$0 hosting is realistic**. The bulky static directory data must be **pre-processed at build time** into a small local index, not fetched at runtime. That means the stack needs a good *build script* story, not a *backend server* story. |
| C3 | There is **no "nearby stops" endpoint**. "Nearby" = download all stops (~10–12k across operators) and do a client-side spatial query, then cache in IndexedDB. | Needs a fast local nearest-neighbour index (`geokdbush`/flatbush) and offline-capable storage — comfortably done in JS, awkward in most alternatives. |
| C4 | The **widget target is the killer requirement**, and it is not a web problem. macOS WidgetKit = Swift/SwiftUI only. Windows 11 Widgets Board = WinAppSDK `IWidgetProvider` + Adaptive Cards (C#/C++/WinRT), x64/ARM64 only, MSIX-packaged. **Neither can host a web app.** | Any "write once, run everywhere including widgets" promise is false. The honest architecture is: **one web UI as the single source of truth**, + **thin native shells** that render that same UI (Tauri) or read a shared JSON snapshot (WidgetKit / WinAppSDK). Choose a stack where the *UI layer is portable web tech*. |

C4 is the decisive one. It eliminates Flutter, React Native, .NET MAUI and Xamarin: they give you phone+desktop but **not** the web, and they still can't produce a WidgetKit or WinAppSDK widget — you'd be paying a second, heavier UI stack for nothing.

---

## 2. Recommendation (the short version)

> **TypeScript everywhere.**
> **UI:** React 19 + Vite + Tailwind CSS v4 + shadcn/ui (Radix primitives)
> **State/data:** TanStack Query (polling/caching) + Zustand (user config, persisted)
> **Storage:** IndexedDB via Dexie (stop index, saved routes) + `localStorage` for settings
> **Map (later):** MapLibre GL JS + OpenStreetMap raster/vector tiles (no API key, no bill)
> **Desktop shell (Step 4):** Tauri v2 (Rust core + OS webview) → frameless always-on-top mini window + tray/menu-bar popover
> **True OS widgets (Step 5, optional):** tiny native providers that read a JSON snapshot written by the Tauri app — SwiftUI/WidgetKit on macOS, C#/WinAppSDK Adaptive Cards on Windows
> **Hosting:** static (Cloudflare Pages / GitHub Pages), with an optional Cloudflare Worker relay as a CORS anti-fragility fallback

Rationale in one line: **this app is 90% UI + data-shaping and 10% platform glue, and every one of the three delivery targets (browser, desktop widget, OS widget) can consume a TypeScript/React codebase or its JSON output — nothing else can say that.**

---

## 3. Language: why TypeScript (and not the alternatives)

| Option | Verdict | Why |
|---|---|---|
| **TypeScript** ✅ | **Chosen** | The three APIs return *four different, subtly incompatible* ETA shapes (KMB `service_type`, Citybus `dir` inbound/outbound, GMB numeric `route_id`+`route_seq`+`stop_seq`, non-unique route codes). A normalized internal model is the single most valuable artifact in this project — **discriminated unions + Zod validation** make that safe. Same language runs the build-time stop-index generator (Node), the web app, the Tauri shell, and the optional Worker relay. |
| Dart (Flutter) | Rejected | Great mobile/desktop, but **no web widget story** (canvas-rendered, poor text/a11y/SEO), and still no WidgetKit/WinAppSDK output. Two UI stacks for one app. |
| Swift + Kotlin/C# | Rejected | Three or four codebases. You'd hand-write the arrival board 3×. |
| Rust only (Leptos/Dioxus/Yew) | Rejected for v1 | Compelling compile-time safety and Tauri-native, but small hiring/help ecosystem, slower iteration on UI polish, and every HK transport reference implementation you can learn from is JS. Could be a v2 rewrite of the shell only. |
| Python/Go backend + thin web front | Rejected | Adds a server you must pay for and keep warm to solve a CORS problem you may not have. Keep the relay worker as an *option*, not a foundation. |

**Non-negotiable TS hygiene:** `strict: true`, `noUncheckedIndexedAccess: true`, Zod schemas at every API boundary (the government APIs *will* return `null` ETAs, disabled-ETA flags, and strangely-typed fields), and one `packages/core` module with zero DOM dependencies so the Tauri shell, worker and future widget-snapshot writer share the exact same parsing code.

---

## 4. UI framework: why React + Vite (+ Tailwind v4)

| Option | Verdict | Notes |
|---|---|---|
| **React 19 + Vite** ✅ | **Chosen** | Largest ecosystem for exactly the pieces needed: TanStack Query (visibility-aware polling), `react-map-gl`/MapLibre, shadcn/ui, `geokdbush`. Vite builds a plain static bundle → deployable anywhere, and is what Tauri prefers. |
| Next.js | Viable, not chosen | Only worth it if you *want* a server (route handlers as the CORS relay). But you'd then be deploying a Node runtime to serve a 200 kB JSON poll — and React Server Components add friction for a realtime, offline-capable widget. Use a Vite SPA + a single Cloudflare Worker relay instead. |
| Svelte 5 / SvelteKit | Strong 2nd | Less boilerplate, smaller bundles — genuinely good for a 360×540 widget window. Loses only on ecosystem breadth (map libs, UI kits, Tauri examples). Fine substitute if you prefer it. |
| Angular | Rejected | Ceremony outweighs benefit at this size. |
| Vue/Nuxt | Fine 2nd/3rd | No decisive advantage here. |
| Web Components + vanilla | Rejected | You'd rebuild TanStack Query's cache/refetch semantics by hand. |

**Tailwind v4 note:** its CSS-first `@theme` config and native CSS variables are the cleanest way to ship a **light/dark token system** that (a) follows the OS, (b) can be force-overridden in settings, and (c) is shared with the Tauri webview.

---

## 5. How light/dark and "cross-platform" are actually delivered

Cross-platform here means **one codebase, four surfaces** — and each needs a slightly different answer for theme, storage and geolocation:

| Surface | Theme source | Storage | Location |
|---|---|---|---|
| Browser (desktop) | `prefers-color-scheme` | IndexedDB + localStorage | `navigator.geolocation` (HTTPS required) |
| Browser (mobile PWA) | same + `theme-color` meta for the status bar | same | same, plus "use my last stop" |
| Tauri (Win/macOS) | OS theme via Tauri `theme` event + CSS `prefers-color-scheme` inside the webview | same, IndexedDB inside webview | **OS location service** — macOS needs a CoreLocation entitlement, Windows needs the Location capability; both need an explicit permission prompt |
| OS widget | Native: `ColorScheme` in SwiftUI; `RequestedTheme` in WinAppSDK | reads JSON snapshot from app group / LocalAppData | inherits the host app's fix |

**Design rules that follow from this table:**
1. Theme is **token-based CSS variables + `color-scheme` property** (so native form controls, scrollbars and the address bar match), with a 3-state setting: **System / Light / Dark**, defaulting to System. Never hardcode `#fff`.
2. **Saved stops are the primary UX; GPS is an accelerant.** Geolocation can be denied, slow, or unavailable in a desktop webview — so the app must be fully usable with pinned routes. This also makes the widget trivial (it never needs GPS).
3. **Location is processed on-device only.** Nothing leaves the machine except the stop IDs you query. No analytics on coordinates, ever.

---

## 6. The widget roadmap (why Tauri, and what it can/can't be)

Two different things get called "widget". Decide both, ship in order:

**A. Desktop mini-window widget (Step 4) — Tauri v2. Recommended first.**
- Frameless (`decorations: false`), `alwaysOnTop: true`, `skipTaskbar: true`, ~360×220, drag by a `data-tauri-drag-region` strip, tray/menu-bar icon that toggles a popover positioned under the tray icon (`tauri-plugin-positioner`), `window-vibrancy` for the frosted-glass look users expect on macOS.
- Ships as **one 5–10 MB binary**, not Electron's 150 MB, because it uses the OS webview (WebView2 / WKWebView). Your React widget route is reused verbatim — just `?view=widget` to trim chrome.
- Bonus zero-install trick for browsers: **Document Picture-in-Picture** gives a floating always-on-top mini window in Chrome/Edge with no native code at all. Cheap to add, and a nice "try it now" button.

**B. True OS widgets (Step 5) — native providers, thin by design.**
- **macOS:** SwiftUI + WidgetKit extension. Widget extensions cannot run a webview and cannot do slow network work on the timeline — so the main app writes a small `arrivals.json` snapshot to a **shared App Group container** after each poll, and the widget renders that with a `TimelineProvider`. Swift effort: modest (~a day), but you need Xcode and an Apple Developer account for signing.
- **Windows:** WinAppSDK `IWidgetProvider` + **Adaptive Cards** templates, x64/ARM64 only, MSIX-packaged. C# ~ a weekend, but COM activation + manifest wiring is the fiddliest part of the whole project.
- **Escape hatch if B stalls:** a **menu-bar/tray-resident "widget"** (A, always available, no store review, no signing) covers ~95% of the real use case — glanceable ETAs without opening a window.

> Set expectations honestly: **A is a week. B is a multi-week native side-quest with signing/packaging overhead.** Neither blocks the web app.

---

## 7. Data architecture that the framework choice implies

```
build-time (Node script, runs in CI)
  TD routes-fares GeoJSON (no CORS, huge)  ──┐
  KMB / CTB / GMB / NLB stop directories   ──┴─▶  stops.index.json  (id, operator, name_tc/en, lat, lng)
                                                   + flatbush spatial index (~1–2 MB, gzip ≪ 500 kB)

runtime (browser / Tauri webview / widget snapshot)
  navigator.geolocation  ──▶ flatbush nearest-k  ──▶ candidate stops (±400 m)
  saved ServiceRef[]     ──▶ ETA endpoints       ──▶ normalized Arrival[]  ──▶ UI + snapshot.json
```

- **Normalized model is the core contract:** `ServiceRef { operator, routeCode, bound, serviceType }`, `StopRef { operator, stopId }`, `Pin { service, stop, label }`.
- **A "pin" is (route × stop × direction), not a stop.** This is the single most common UX bug in HK bus apps: the two sides of Castle Peak Road are different stops with different IDs.
- **Cache aggressively, poll gently:** stop directory cached in IndexedDB with a TTL (daily) + stale-while-revalidate; ETAs polled 30–60 s **only while visible**, pausing on `document.hidden`, with exponential backoff on failure. Respect the ~1 min upstream refresh — polling faster is pure waste and rude to a free public API.
- **`null` ETA ≠ 0 minutes.** Render "No signal / 訊號未回傳" distinctly. Model it in the type, not with `?? 0`.
- **Timestamps are absolute ISO+08:00 — compute countdowns locally.** Never store "7 minutes".
- **i18n from day 1:** zh-HK (default) / en. Keep TC-SC rendering in mind (`dest_tc`, `dest_sc`, `dest_en` all exist). Retrofitting i18n is painful; a `t()` layer now is cheap.

---

## 8. Stop / go checklist for Step 0

- [x] Language: **TypeScript** (strict, Zod at boundaries)
- [x] Web framework: **React 19 + Vite**, Tailwind v4
- [x] Data layer: **TanStack Query + IndexedDB (Dexie)**, `packages/core` shared, DOM-free
- [x] Desktop widget: **Document Picture-in-Picture**(PWA), Tauri deferred to optional Step 6
- [x] Hosting: **Cloudflare** (Pages + Workers relay)
- [x] Operators for v1: **KMB/LWB + CTB + GMB**
- [x] Map: **MapLibre GL** (optional, later)
- [x] **Step 1: monorepo scaffold** — done (npm workspaces: `apps/web`, `workers/api`, `packages/core`, `scripts/`)
- [x] **Step 1b: feed adapters + normalized model** — done, 19 tests green against live fixtures
- [x] **Step 1c: build-time stop index** — done, 11,553 stops → 1.71 MB
- [ ] Step 2: CTB directory (route enumeration) + GMB catalogue wiring + nearby board across all 3 operators
- [ ] Step 3: pin management (route × stop × direction), search, i18n zh-HK/en, error states
- [ ] Step 4: PWA (manifest + service worker) + Document PiP mini window
- [ ] Step 5: Cloudflare Pages + Worker deploy, background refresh
- [ ] Step 6 *(optional)*: Tauri shell → true WidgetKit / WinAppSDK widgets

---

## 9. Open questions before scaffolding

1. **Stack sign-off** — TS + React + Vite + Tauri as above, or do you prefer Svelte/Next.js/the Flutter route?
2. **Widget priority** — is the floating always-on-top mini window (Tauri, fast) enough, or is the *true* macOS Notification Centre / Windows Widgets Board tile a must-have? This changes Step 4/5 order.
3. **Hosting** — static + free (Cloudflare Pages/GitHub Pages), or do you want a small relay/worker for CORS resilience and background push?
4. **Your comfort level** — will you (or a collaborator) be able to build/sign a Tauri/Swift/C# app, or should the desktop layer stay in "zero native toolchain" territory (PWA + Document PiP) for as long as possible?
