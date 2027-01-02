import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import {
  alternateIndex,
  patternSeqIndex,
  clusterNearbyStops,
  clusterForStop,
  directionChoices,
  entryKey,
  isHolidayFareDay,
  jointOperatorsOf,
  parseRouteQuery,
  pinKey,
  routeVariants,
  searchRoutes,
  searchStops,
  serviceFareAtStop,
  stopKind,
  warmSearchIndex,
  type Arrival,
  type RouteEntry,
  type FollowedDepartureContext,
  type StopCluster,
  type StopInfo,
} from "@hkbus/core";
import { lineMarks } from "./lineLabels.js";
import { BackToTopButton } from "./BackToTopButton.js";
import { FareAdjustmentNotice } from "./FareAdjustmentNotice.js";
import { useAutoLocation } from "./data/location.js";
import { useReferenceSnapshotSync } from "./data/referenceSnapshotSync.js";
import { useTheme } from "./theme.js";
import { LogoMark, SettingsBar, TopProgress } from "./components.js";
import { Sidebar, type SidebarSection } from "./Sidebar.js";
import {
  clearStopIndexCache,
  loadRouteIndex,
  loadStopIndex,
  gmbFareBook,
  gmbRegionOf,
  stopFareBook,
} from "./data/stopIndex.js";
import { markArrivalOnly, presentArrivals, type LineGroup } from "./data/lines.js";
import { useSavedLines } from "./data/savedLines.js";
import {
  departureAnchorStopKey,
  departureForFollowing,
  departurePredictionWindow,
  departureTimeForFollowing,
} from "./data/departure.js";
import { useJointLine } from "./data/jointLineQuery.js";
import { makePin, usePins } from "./data/pins.js";
import { StopsView, type PinRow } from "./views/StopsView.js";
import { SearchBox } from "./views/StopSearch.js";
import type { DepartureAnchor } from "./views/RouteView.js";
import { positionLabel, stopLabel } from "./ui.js";
import { pickName, useLanguage, useT } from "./i18n.js";
import { useNavigationStack } from "./navigation.js";
import {
  isStale,
  publishedVersion,
  reloadOntoLatest,
  runningVersion,
  shortVersion,
} from "./version.js";
import { useSwipeBack } from "./useSwipeBack.js";
import { dismissBootSplash } from "./bootSplash.js";

// These are deeper navigation screens; keep their code out of the initial nearby-list chunk.
const StopDetailView = lazy(() =>
  import("./views/StopDetailView.js").then(({ StopDetailView: component }) => ({
    default: component,
  })),
);
const RouteView = lazy(() =>
  import("./views/RouteView.js").then(({ RouteView: component }) => ({ default: component })),
);
const TripPlannerView = lazy(() =>
  import("./views/TripPlannerView.js").then(({ TripPlannerView: component }) => ({
    default: component,
  })),
);

/** Stable empty array so `useMemo` do not re-run while the catalogue is loading. */
const EMPTY_ROUTES: RouteEntry[] = [];

/** Central Ferry Piers — a sensible default so the app is useful before GPS. */
const DEFAULT_LOCATION = {
  lat: 22.286355,
  lng: 114.159735,
  label: "location.central" as const,
};
const SEARCH_RADIUS_M = 500;
const MAX_STOPS = 8;
const SIDEBAR_PREF_KEY = "hkbus.sidebar.expanded";

function readSidebarExpanded(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_PREF_KEY) !== "false";
  } catch {
    return true;
  }
}

type View =
  | { kind: "stops" }
  | { kind: "plan" }
  | { kind: "stop"; cluster: StopCluster; followedContext?: FollowedDepartureContext }
  | { kind: "route"; entry: RouteEntry; anchor?: DepartureAnchor | null };

/** The nearby list — the one screen with nowhere further back to go. */
const ROOT: View = { kind: "stops" };

export default function App() {
  // The splash in index.html covers the blank first paint; the first committed render is the
  // moment the real screen exists behind it, so hand over here rather than on a timer. It is
  // a layout effect, not a passive one, so the fade starts before the browser paints the
  // still-visible splash again. (Idempotent: StrictMode runs it twice in development.)
  useLayoutEffect(dismissBootSplash, []);

  useReferenceSnapshotSync(true);
  const { pref, setPref } = useTheme();
  const { lang } = useLanguage();
  const t = useT();
  const buildVersion = shortVersion(runningVersion());

  // The board opens where you are and follows you: the browser starts reporting the device's
  // position on first paint, with the default stop as the instant centre while
  // it answers, and every later fix re-centres the list as the rider moves.
  const {
    position,
    status: locationStatus,
    error: locationError,
    waitingForFix,
    track,
    pinToFallback,
  } = useAutoLocation(DEFAULT_LOCATION);
  const navigation = useNavigationStack<View>(ROOT);
  const { view, push, replace, back, home, canGoBack, previous } = navigation;
  const [query, setQuery] = useState("");
  /** Whether the results panel is showing. The typed text outlives it, on purpose. */
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(readSidebarExpanded);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const sidebarTriggerRef = useRef<HTMLButtonElement>(null);
  const toggleSidebar = useCallback(() => setSidebarExpanded((expanded) => !expanded), []);
  const closeSidebar = useCallback(() => setMobileSidebarOpen(false), []);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_PREF_KEY, String(sidebarExpanded));
    } catch {
      /* storage blocked */
    }
  }, [sidebarExpanded]);

  /*
   * Is this page still the build the server is serving?
   *
   * Checked once on load and again whenever the app comes back into view — the case that
   * started this: an installed copy or a long-lived tab kept running an old bundle, so a
   * shipped change simply never appeared. `/version.json` is fetched with `cache: no-store`,
   * so the answer cannot itself be a stale copy.
   */
  const [newVersion, setNewVersion] = useState<string | null>(null);
  useEffect(() => {
    const running = runningVersion();
    let cancelled = false;
    let lastCheck = 0;
    const check = async () => {
      lastCheck = Date.now();
      const published = await publishedVersion();
      if (cancelled || !published) return;
      if (isStale(running, published)) setNewVersion(published);
    };
    void check();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastCheck < 60_000) return;
      void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  // One ticker drives every countdown so all visible numbers agree.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const indexQuery = useQuery({
    queryKey: ["stop-index"],
    queryFn: ({ signal }) => loadStopIndex(signal),
    staleTime: 12 * 60 * 60 * 1000,
    // 3.2 MB over a flaky mobile connection deserves more than one attempt.
    retry: 3,
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
    refetchOnWindowFocus: false,
  });
  const index = indexQuery.data;

  // The route catalogue is fetched in the background: search by bus number lights up a
  // moment after the stops, instead of delaying first paint by another 0.4 MB.
  const routesQuery = useQuery({
    queryKey: ["route-index"],
    queryFn: ({ signal }) => loadRouteIndex(signal),
    enabled: Boolean(index),
    staleTime: 12 * 60 * 60 * 1000,
    retry: 2,
    refetchOnWindowFocus: false,
  });
  const routeCatalogue = routesQuery.data ?? EMPTY_ROUTES;
  // Navigation stores the route selected at open time. Resolve its stable native identity against
  // each newly installed catalogue so an open route page does not pin stale fare/terminus data.
  const activeRouteEntry = useMemo(() => {
    if (view.kind !== "route") return null;
    return routeCatalogue.find((entry) => entryKey(entry) === entryKey(view.entry)) ?? view.entry;
  }, [view, routeCatalogue]);
  // Likewise refresh the selected stop's canonical cluster when a new stop directory is installed.
  const activeStopCluster = useMemo(() => {
    if (view.kind !== "stop" || !index) return null;
    const original = view.cluster.members[0] ?? view.cluster.poles[0];
    if (!original) return view.cluster;
    const current = index.byKey.get(`${original.operator}:${original.stopId}`);
    return current ? (clusterForStop(index.stops, current) ?? view.cluster) : view.cluster;
  }, [view, index]);

  const nearby = useMemo(
    () =>
      index
        ? clusterNearbyStops(index.stops, position, {
            maxMeters: SEARCH_RADIUS_M,
            maxClusters: MAX_STOPS,
          })
        : [],
    [index, position],
  );

  // The centre's name follows the interface language; the default's label is a table key, and
  // a GPS fix is described by its own accuracy rather than by a sentence frozen in English.
  const centre = useMemo(() => ({ ...position, label: positionLabel(position, t) }), [position, t]);

  const { pins, add: addPin, remove: removePin, move: movePin, has: hasPin } = usePins();

  /* ---------------------------------------------------------------- saved lines */

  const savedLines = useSavedLines(pins, index, indexQuery.isError && !index, routeCatalogue);

  /*
   * Which Citybus pattern calls at a kerb, from the catalogue.
   *
   * A saved line is one bus at one stop, and a Citybus kerb can be the only place this pattern
   * calls — a statement the catalogue carries and no departure needs to repeat. KMB needs
   * nothing here: its service type is already on the saved service.
   */
  const alternateAt = useMemo(() => alternateIndex(routeCatalogue), [routeCatalogue]);
  /** The same question for one bus, from the sequence the feed gave that bus. */
  const patternAt = useMemo(() => patternSeqIndex(routeCatalogue), [routeCatalogue]);

  const pinRows = useMemo<PinRow[]>(
    () =>
      pins.map((pin, i) => {
        const saved = savedLines[i]!;
        // What the catalogue knows about this pin's number and direction at this kerb.
        const pinLine = {
          operator: pin.service.operator,
          route:
            pin.service.kind === "gmb" ? (pin.service.routeCode ?? undefined) : pin.service.route,
          direction: "direction" in pin.service ? pin.service.direction : undefined,
        };
        const line = saved.line
          ? markArrivalOnly([saved.line], stopFareBook(), routeCatalogue)[0]!
          : null;
        // The saved board presents the same duplicate groups as the stop screen: one entry when
        // the pattern resolves, every announced entry when it does not.
        const presented = line ? presentArrivals(line.arrivals, routeCatalogue) : [];
        return {
          pinId: pin.id,
          line,
          // The labels of the saved row: the same marks the stop screen draws, built from the pin's
          // own service and kerb, so a special that has no prediction yet is still marked.
          marks: lineMarks(
            {
              service: pin.service,
              stop: { stopId: pin.stop.stopId },
              description: line?.description ?? null,
              arrivals: presented,
            },
            {
              catalogue: routeCatalogue,
              alternate: alternateAt(pinLine, pin.stop.stopId),
              patternAt,
              lang,
            },
          ),
          stopName: pickName(pin.stopName, lang) || t("saved.stopFallback"),
          // Read off the pin rather than off the arrivals: the fare belongs to the kerb, so it is
          // known as soon as the catalogue is, even while the line is still being fetched.
          fare: serviceFareAtStop(
            stopFareBook(),
            routeCatalogue,
            pin.service,
            pin.stop.stopId,
            gmbFareBook().flat,
            gmbFareBook().full,
            { holiday: isHolidayFareDay(now) },
            gmbFareBook().byStop,
          ),
          loading: saved.loading,
          error: saved.error,
        };
      }),
    [pins, savedLines, routeCatalogue, alternateAt, patternAt, lang, t, now],
  );

  const nearbySectionsLoading = indexQuery.isLoading || waitingForFix;
  const sidebarSections: SidebarSection[] = [
    "location",
    ...(position.source !== "default" ? ["rail-arrivals" as const] : []),
    ...(pinRows.length > 0 ? ["saved-lines" as const] : []),
    ...(!indexQuery.error &&
    (nearbySectionsLoading || nearby.some((cluster) => stopKind(cluster) !== "minibus"))
      ? ["bus-stops" as const]
      : []),
    ...(!indexQuery.error &&
    (nearbySectionsLoading || nearby.some((cluster) => stopKind(cluster) === "minibus"))
      ? ["minibus-stops" as const]
      : []),
  ];

  /**
   * Open the line view for a departure the rider tapped at a stop.
   *
   * Resolve the tapped row's native evidence automatically before entering the route. A
   * reconciled row can carry more than one observation, so the selected route and anchor must
   * come from the same native arrival — especially on a jointly operated line, where the KMB
   * 20:14 and Citybus 20:16 are different buses on different routes.
   */
  const traceDeparture = useCallback(
    (line: LineGroup, arrival: Arrival, ordinal: string) => {
      const following = departureForFollowing(arrival, routeCatalogue, line.destination);
      if (!following) return;
      const { entry, arrival: selected, departureInstanceId } = following;
      // Both a live ETA and a scheduled-only clock are valid temporal anchors. Do not require
      // real-time data just to open the same route-following view.
      const atMs = departureTimeForFollowing(selected);
      if (atMs === null) return;

      push({
        kind: "route",
        entry,
        anchor: {
          stopKey: departureAnchorStopKey(entry, selected),
          seq: selected.seq,
          atMs,
          ordinal,
          times: departurePredictionWindow(selected, line.arrivals),
          scheduled: selected.state === "scheduled",
          ...(departureInstanceId ? { departureInstanceId } : {}),
        },
      });
    },
    [routeCatalogue, push],
  );

  /* -------------------------------------------------------------------- search -- */

  // Preparing the search index is a one-off cost (~46k names) that would otherwise be paid
  // on the first letter typed. The directory is already in memory by the time this fires,
  // and a zero-delay timer runs it after the first paint, so nothing waits for it.
  useEffect(() => {
    if (!index) return;
    const handle = window.setTimeout(() => warmSearchIndex(index.stops, routeCatalogue), 0);
    return () => window.clearTimeout(handle);
  }, [index, routeCatalogue]);

  const trimmedQuery = query.trim();
  // Keep input updates urgent while the larger catalogue search runs at a lower priority.
  const deferredQuery = useDeferredValue(trimmedQuery);
  const searching = deferredQuery.length > 0;

  /*
   * Two candidate pools, both of them deeper than the panel is tall.
   *
   * The panel cuts the lists itself (`codeMatchList` keeps room for the numbers around the one
   * typed; the stop groups are cut after they are split), so the pools are sized for what the
   * rules might still need rather than for the number of rows a phone shows at once: asking the
   * catalogue for exactly twelve route rows let a number with four journeys leave its neighbours
   * just outside the cut, where no later rule could recover them.
   */
  const routeHits = useMemo(
    () =>
      searching
        ? searchRoutes(routeCatalogue, deferredQuery, 24, {
            // A minibus region ("NT GMB 69") is only in the directory, so the rule gets the
            // browser's answer rather than the catalogue guessing one.
            regionOf: (entry) => gmbRegionOf(index, entry),
          })
        : [],
    [searching, routeCatalogue, deferredQuery, index],
  );

  // A company word is a route filter, so the stop list ignores it rather than searching for it
  // as text: "KMB Central" must still offer the stops called Central. Nothing else about stop
  // search changes — the number and the place words are passed through as typed.
  const stopQuery = useMemo(() => parseRouteQuery(deferredQuery).literal, [deferredQuery]);
  const stopHits = useMemo(
    () => (searching && index ? searchStops(index.stops, stopQuery, position, 12) : []),
    [searching, index, stopQuery, position],
  );

  /* ---------------------------------------------------------------------- pins -- */

  /**
   * A line already knows the pole it was published at, so pinning needs no guessing —
   * which matters at a kerb where one operator runs several poles metres apart.
   */
  const pinIdFor = useCallback((line: LineGroup, cluster: StopCluster): string => {
    const pole = cluster.poles.find(
      (p) => p.operator === line.stop.operator && p.stopId === line.stop.stopId,
    );
    return pinKey(line.service, pole ?? line.stop);
  }, []);

  const togglePin = useCallback(
    async (line: LineGroup, cluster: StopCluster) => {
      const id = pinIdFor(line, cluster);
      if (hasPin(id)) {
        await removePin(id);
        return;
      }
      const pole =
        cluster.poles.find(
          (p) => p.operator === line.stop.operator && p.stopId === line.stop.stopId,
        ) ?? cluster.members.find((m) => m.operator === line.stop.operator);
      if (!pole) return;
      await addPin(makePin(line.service, pole as StopInfo, line.destination));
    },
    [addPin, removePin, hasPin, pinIdFor],
  );

  /* --------------------------------------------------------------- navigation -- */

  /** A stop anywhere becomes the same detail screen the nearby list opens. */
  const openStopAt = useCallback(
    (stop: StopInfo, followedContext?: FollowedDepartureContext) => {
      if (!index) return;
      const cluster = clusterForStop(index.stops, stop);
      push(
        cluster
          ? { kind: "stop", cluster, ...(followedContext ? { followedContext } : {}) }
          : {
              kind: "stop",
              ...(followedContext ? { followedContext } : {}),
              cluster: {
                id: `${stop.operator}:${stop.stopId}`,
                name: stop.name,
                lat: stop.lat,
                lng: stop.lng,
                distanceM: 0,
                members: [{ ...stop, distanceM: 0 }],
                poles: [{ ...stop, distanceM: 0 }],
                operators: [stop.operator],
              },
            },
      );
    },
    [index, push],
  );

  // Every published variant of the line on screen — the special departures are selectable
  // here, not only visible as a chip somewhere else.
  const routeVariantList = useMemo(() => {
    if (!activeRouteEntry) return [];
    return routeVariants(routeCatalogue, activeRouteEntry);
  }, [activeRouteEntry, routeCatalogue]);

  // Both directions of the line, for the direction switch.
  const routeDirections = useMemo(() => {
    if (!activeRouteEntry) return { O: null, I: null };
    return directionChoices(routeCatalogue, activeRouteEntry);
  }, [activeRouteEntry, routeCatalogue]);

  /*
   * The same switches, rebuilt as one line, for a jointly operated number.
   *
   * `routeVariants` and `directionChoices` above answer for one company: they group by the
   * operator's own letters and `service_type`s. On a joint number those two vocabularies do not
   * line up between the companies, which is why the page used to list one company's patterns
   * and ignore the other's. The ledger answers both questions across the companies, so a joint
   * number gets its switches from there and its own lists are not consulted at all.
   */
  const jointLine = useJointLine({
    entry: activeRouteEntry,
    index,
    routes: routeCatalogue,
    origin: position,
  });

  /**
   * Where back goes.
   *
   * The search panel is a layer over the screen, not a screen of its own, so back closes it
   * first and only then leaves the screen — otherwise a rider who opened the search would
   * be walked out of the stop they were reading.
   */
  const goBack = useCallback(() => {
    if (searchOpen) {
      setSearchOpen(false);
      return;
    }
    back();
  }, [searchOpen, back]);

  /**
   * Home: the nearby list, with the box emptied.
   *
   * Different from back, which walks the reader through every screen they passed and keeps
   * the search they typed. Tapping the title is the "start over" gesture, so it does both at
   * once — and closing the panel here is deliberate: the results belong to a search that no
   * longer exists.
   */
  const goHome = useCallback(() => {
    setQuery("");
    setSearchOpen(false);
    home();
    window.scrollTo({ top: 0 });
  }, [home]);

  /** The second feature: a trip planner, entered from the sidebar like the other pages. */
  const openPlanner = useCallback(() => {
    closeSidebar();
    if (view.kind === "plan") return;
    setQuery("");
    setSearchOpen(false);
    push({ kind: "plan" });
    window.scrollTo({ top: 0 });
  }, [closeSidebar, push, view.kind]);

  const focusSearchFromSidebar = useCallback(() => {
    closeSidebar();
    window.setTimeout(() => document.getElementById("stop-search")?.focus(), 60);
  }, [closeSidebar]);

  const jumpToSection = useCallback(
    (section: SidebarSection) => {
      setQuery("");
      setSearchOpen(false);
      home();
      window.requestAnimationFrame(() => {
        document.getElementById(`main-section-${section}`)?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
          block: "start",
        });
      });
    },
    [home],
  );

  const swipe = useSwipeBack(canGoBack || searchOpen, goBack);

  // Coming back to the list with a search still in the box puts the results back in front of
  // the reader, instead of making them retype what they can already see.
  useEffect(() => {
    if (view.kind === "stops" && trimmedQuery.length > 0) setSearchOpen(true);
  }, [view, trimmedQuery]);

  /**
   * What the back chevron should say. "Stops" on every screen was a small lie: a route
   * opened from a stop returned to the nearby list, not to the stop you were reading.
   */
  const backLabel = useMemo(() => {
    if (!canGoBack || !previous) return t("stop.back");
    if (previous.kind === "stop")
      return stopLabel(previous.cluster.name, { lang }) || t("stop.one");
    if (previous.kind === "route") return previous.entry.code.toUpperCase() || t("stop.line");
    if (previous.kind === "plan") return t("planner.title");
    return t("stop.back");
  }, [canGoBack, previous, lang, t]);

  const retryIndex = useCallback(() => {
    void indexQuery.refetch();
  }, [indexQuery]);

  const clearAndRetry = useCallback(() => {
    void (async () => {
      await clearStopIndexCache();
      await indexQuery.refetch();
    })();
  }, [indexQuery]);

  /* -------------------------------------------------------------------- render -- */

  return (
    <div className="min-h-dvh">
      <Sidebar
        expanded={sidebarExpanded}
        mobileOpen={mobileSidebarOpen}
        currentPage={view.kind === "route" ? null : view.kind === "plan" ? "plan" : "nearby"}
        sections={sidebarSections}
        triggerRef={sidebarTriggerRef}
        onToggleExpanded={toggleSidebar}
        onCloseMobile={closeSidebar}
        onOpenNearby={goHome}
        onOpenSearch={focusSearchFromSidebar}
        onOpenPlanner={openPlanner}
        onJumpToSection={jumpToSection}
      />
      <main
        className={`min-h-dvh min-w-0 transition-[margin-left] duration-200 ${
          sidebarExpanded ? "md:ml-64" : "md:ml-[4.5rem]"
        }`}
      >
        <div
          className={`mx-auto flex min-h-dvh w-full max-w-[46rem] flex-col gap-5 px-5 pb-10 pt-5 md:pt-8 ${
            swipe.settling ? "transition-transform duration-200 ease-out" : ""
          }`}
          style={swipe.offset > 0 ? { transform: `translateX(${swipe.offset}px)` } : undefined}
        >
          {/*
        The header is a wrapping row: the title keeps a readable width, and the settings —
        language and appearance, never separated — move to their own line rather than
        squeezing the name of the app into two characters at a time.
      */}
          <header className="app-topbar flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <button
              ref={sidebarTriggerRef}
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label={t("sidebar.open")}
              aria-expanded={mobileSidebarOpen}
              aria-controls={mobileSidebarOpen ? "mobile-navigation" : undefined}
              className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-sunken hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent md:hidden"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            {/* The title is the way home: tap it to drop every screen and the search text. */}
            <button
              type="button"
              onClick={goHome}
              aria-label={t("app.home")}
              className="app-brand -m-1 flex min-w-[10rem] flex-1 basis-40 items-center gap-3 rounded-2xl p-1 text-left transition-colors hover:bg-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <LogoMark size={30} />
              <div>
                <h1 className="text-[22px] font-semibold leading-tight tracking-tight">
                  {t("app.title")}
                </h1>
                <p className="mt-0.5 text-[13px] text-muted">{t("app.subtitle")}</p>
              </div>
            </button>
            {/* Language and appearance in one place: a reader who cannot read the page should not
            have to hunt for the control that fixes that. */}
            <SettingsBar theme={pref} onThemeChange={setPref} />
          </header>

          <SearchBox
            query={query}
            onQueryChange={setQuery}
            routeHits={routeHits}
            stopHits={stopHits}
            ready={Boolean(index)}
            error={indexQuery.isError ? indexQuery.error : null}
            open={searchOpen}
            onOpenChange={setSearchOpen}
            // Selecting something leaves the text where it is: the query is the reader's
            // context, and coming back to an empty box is how a search gets retyped.
            onSelectRoute={(entry) => push({ kind: "route", entry })}
            // Preserve the selected operator/poles/direction; joint partners are allowlisted
            // by the detail board rather than broadening this into a whole-place cluster.
            onSelectStop={(cluster) => push({ kind: "stop", cluster })}
            onRetry={retryIndex}
            onClearCache={clearAndRetry}
            regionOf={(entry) => gmbRegionOf(index, entry)}
            catalogue={routeCatalogue}
          />

          {indexQuery.isLoading && <TopProgress label={t("app.loading")} />}

          {view.kind === "route" && activeRouteEntry && index ? (
            <Suspense fallback={<TopProgress label={t("app.loading")} />}>
              <RouteView
                entry={activeRouteEntry}
                now={now}
                index={index}
                origin={position}
                variants={routeVariantList}
                // One page per number, not one per company: a joint route is painted, named and
                // listed as the single line the rider searched for.
                operators={jointOperatorsOf(activeRouteEntry.operator, activeRouteEntry.code)}
                directions={routeDirections}
                joint={jointLine}
                backLabel={backLabel}
                onBack={goBack}
                /*
                 * Switching direction or variant drops the traced departure: the bus the rider
                 * tapped runs one way on one service, and reusing its time on another direction
                 * would trace a bus that does not exist.
                 */
                onSwitchDirection={(next) => replace({ kind: "route", entry: next })}
                onSwitchVariant={(next) => replace({ kind: "route", entry: next })}
                onOpenStop={openStopAt}
                anchor={view.anchor ?? null}
                onClearAnchor={() =>
                  replace({ kind: "route", entry: activeRouteEntry, anchor: null })
                }
              />
            </Suspense>
          ) : view.kind === "stop" && index ? (
            <Suspense fallback={<TopProgress label={t("app.loading")} />}>
              <StopDetailView
                cluster={activeStopCluster ?? view.cluster}
                index={index}
                routes={routeCatalogue}
                now={now}
                backLabel={backLabel}
                onBack={goBack}
                hasPin={(id) => hasPin(id)}
                pinIdFor={(line) => pinIdFor(line, activeStopCluster ?? view.cluster)}
                onTogglePin={(line) => void togglePin(line, activeStopCluster ?? view.cluster)}
                onTraceDeparture={traceDeparture}
                followedContext={view.followedContext}
              />
            </Suspense>
          ) : view.kind === "plan" ? (
            index ? (
              <Suspense fallback={<TopProgress label={t("app.loading")} />}>
                <TripPlannerView
                  index={index}
                  routes={routeCatalogue}
                  position={position}
                  backLabel={backLabel}
                  onBack={goBack}
                />
              </Suspense>
            ) : (
              <TopProgress label={t("app.loading")} />
            )
          ) : (
            <StopsView
              clusters={nearby}
              loading={indexQuery.isLoading || waitingForFix}
              error={indexQuery.error}
              position={centre}
              locationStatus={locationStatus}
              onTrack={track}
              onUseDefault={pinToFallback}
              locateError={locationError}
              pinRows={pinRows}
              savedCount={pins.length}
              onMovePin={movePin}
              onRemovePin={(id) => void removePin(id)}
              onSelect={(cluster) => push({ kind: "stop", cluster })}
              onRetry={retryIndex}
              onClearCache={clearAndRetry}
              now={now}
              routes={routeCatalogue}
              onTraceDeparture={traceDeparture}
            />
          )}

          {/* Pinned to the bottom: a prompt below the footer of a long stop list is a prompt
          nobody sees. */}
          {newVersion && (
            <div className="fixed inset-x-0 bottom-3 z-40 mx-auto flex w-[min(34rem,calc(100%-1.5rem))] items-center gap-3 rounded-xl border border-accent/40 bg-accent-soft px-3 py-2 text-[12px] shadow-lg">
              <span className="min-w-0 flex-1 leading-snug">{t("app.newVersion")}</span>
              <button
                type="button"
                onClick={() => void reloadOntoLatest()}
                className="shrink-0 rounded-lg bg-accent px-2.5 py-1 text-[12px] font-semibold text-white"
              >
                {t("app.reload")}
              </button>
              <button
                type="button"
                onClick={() => setNewVersion(null)}
                aria-label={t("app.dismiss")}
                className="shrink-0 rounded-lg px-1.5 py-1 text-muted hover:text-text"
              >
                ✕
              </button>
            </div>
          )}

          {/* The fare-adjustment popup sits above everything, including the update
          banner: it is the one notice the rider must read before boarding. */}
          <FareAdjustmentNotice now={now} />

          <BackToTopButton
            hidden={mobileSidebarOpen || searchOpen}
            updateNotice={Boolean(newVersion)}
          />

          <footer className="mt-auto space-y-1.5 pt-3 text-center text-[11px] leading-relaxed text-faint">
            <p>{t("app.footer")}</p>
            <p className="text-[10px]">
              <a
                href={__SOURCE_REPO_URL__}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-muted"
              >
                {t("app.source")}
              </a>
            </p>
            {buildVersion && (
              <p className="text-[10px] text-faint">{t("app.build", { version: buildVersion })}</p>
            )}
          </footer>
        </div>
      </main>
    </div>
  );
}
