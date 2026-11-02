import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  clusterNearbyStops,
  directionChoices,
  pinKey,
  routeVariants,
  searchRoutes,
  searchStops,
  serviceKey,
  warmSearchIndex,
  type Arrival,
  type RouteEntry,
  type StopCluster,
  type StopInfo,
} from "@hkbus/core";
import { useAutoLocation } from "./data/location.js";
import { useTheme } from "./theme.js";
import { LogoMark, ThemeSwitch, TopProgress } from "./components.js";
import { clearStopIndexCache, loadRouteIndex, loadStopIndex } from "./data/stopIndex.js";
import { fetchClusterLines, fetchLineAtStop, type LineGroup } from "./data/lines.js";
import { makePin, usePins } from "./data/pins.js";
import { StopsView, type PinRow } from "./views/StopsView.js";
import { StopDetailView } from "./views/StopDetailView.js";
import { RouteView, type DepartureAnchor } from "./views/RouteView.js";
import { SearchBox } from "./views/StopSearch.js";
import { stopLabel } from "./ui.js";
import { useNavigationStack } from "./navigation.js";
import { useSwipeBack } from "./useSwipeBack.js";

/** Stable empty array so `useMemo` do not re-run while the catalogue is loading. */
const EMPTY_ROUTES: RouteEntry[] = [];

/** Central Ferry Piers — a sensible default so the app is useful before GPS. */
const DEFAULT_LOCATION = { lat: 22.286355, lng: 114.159735, label: "Central Ferry Piers" };
const SEARCH_RADIUS_M = 500;
const MAX_STOPS = 8;
const POLL_MS = 30_000;

type View =
  | { kind: "stops" }
  | { kind: "stop"; cluster: StopCluster }
  | { kind: "route"; entry: RouteEntry; anchor?: DepartureAnchor | null };

/** The nearby list — the one screen with nowhere further back to go. */
const ROOT: View = { kind: "stops" };

export default function App() {
  const { pref, setPref } = useTheme();

  // The board opens where you are: the browser is asked for a fix on first paint, with the
  // last known one (or a default) as the instant centre while it answers.
  const {
    position,
    status: locationStatus,
    error: locationError,
    waitingForFix,
    locate,
    pinToFallback,
  } = useAutoLocation(DEFAULT_LOCATION);
  const navigation = useNavigationStack<View>(ROOT);
  const { view, push, replace, back, canGoBack, previous } = navigation;
  const [query, setQuery] = useState("");
  /** Whether the results panel is showing. The typed text outlives it, on purpose. */
  const [searchOpen, setSearchOpen] = useState(false);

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

  const { pins, add: addPin, remove: removePin, has: hasPin } = usePins();

  /* ---------------------------------------------------------------- saved lines */

  const pinQueries = useQueries({
    queries: pins.map((pin) => ({
      queryKey: ["pin-line", pin.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchLineAtStop(pin.stop, index!, signal),
      enabled: Boolean(index),
      refetchInterval: POLL_MS,
      staleTime: 15_000,
    })),
  });

  const pinRows: PinRow[] = pins.map((pin, i) => {
    const lines = pinQueries[i]?.data ?? [];
    return {
      pinId: pin.id,
      line: lines.find((l) => serviceKey(l.service) === serviceKey(pin.service)) ?? null,
      stopName: pin.stopName.en || pin.stopName.tc || "Saved stop",
      loading: pinQueries[i]?.isLoading ?? false,
    };
  });

  /**
   * Open the line view for a departure the rider tapped at a stop.
   *
   * The tapped row already knows which operator runs that bus, which direction it is going
   * and which service variant it belongs to, so the catalogue entry is looked up rather than
   * guessed — on a jointly operated route the KMB 20:14 and the Citybus 20:16 are different
   * buses on different routes, and following the wrong one would send the rider to the wrong
   * side of the harbour.
   */
  const traceDeparture = useCallback(
    (line: LineGroup, arrival: Arrival, ordinal: string) => {
      if (!arrival.etaIso) return;
      const atMs = Date.parse(arrival.etaIso);
      if (!Number.isFinite(atMs)) return;

      const service = arrival.service;
      const operator = service.operator;
      const code = service.kind === "gmb" ? (service.routeCode ?? "") : service.route;
      const direction = "direction" in service ? service.direction : null;

      const fromCatalogue =
        routeCatalogue.find(
          (entry) =>
            entry.operator === operator &&
            entry.code.toUpperCase() === code.toUpperCase() &&
            (direction === null || entry.direction === direction) &&
            (service.kind === "gmb"
              ? entry.routeId === service.routeId
              : entry.serviceType === (service.kind === "kmb" ? service.serviceType : entry.serviceType)),
        ) ?? null;

      const entry: RouteEntry =
        fromCatalogue ??
        {
          operator,
          code,
          direction: (direction ?? "O") as "O" | "I",
          origin: line.destination ?? { en: "", tc: "", sc: null },
          destination: arrival.destination,
          ...(service.kind === "kmb" ? { serviceType: service.serviceType } : {}),
          ...(service.kind === "gmb" ? { routeId: service.routeId, routeSeq: service.routeSeq } : {}),
        };

      push({
        kind: "route",
        entry,
        anchor: {
          stopKey: `${arrival.stop.operator}:${arrival.stop.stopId}`,
          seq: arrival.seq,
          atMs,
          ordinal,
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
  const searching = trimmedQuery.length > 0;

  const routeHits = useMemo(
    () => (searching ? searchRoutes(routeCatalogue, trimmedQuery, 12) : []),
    [searching, routeCatalogue, trimmedQuery],
  );
  const stopHits = useMemo(
    () => (searching && index ? searchStops(index.stops, trimmedQuery, position, 8) : []),
    [searching, index, trimmedQuery, position],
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
    (stop: StopInfo) => {
      if (!index) return;
      const [cluster] = clusterNearbyStops(index.stops, stop, { maxMeters: 200, maxClusters: 1 });
      push(
        cluster
          ? { kind: "stop", cluster }
          : {
              kind: "stop",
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
    if (view.kind !== "route") return [];
    return routeVariants(routeCatalogue, view.entry);
  }, [view, routeCatalogue]);

  // Both directions of the line, for the direction switch.
  const routeDirections = useMemo(() => {
    if (view.kind !== "route") return { O: null, I: null };
    return directionChoices(routeCatalogue, view.entry);
  }, [view, routeCatalogue]);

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
    if (!canGoBack || !previous) return "Stops";
    if (previous.kind === "stop") return stopLabel(previous.cluster.name) || "Stop";
    if (previous.kind === "route") return previous.entry.code.toUpperCase() || "Line";
    return "Stops";
  }, [canGoBack, previous]);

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
    <div
      className={`mx-auto flex min-h-dvh w-full max-w-[34rem] flex-col gap-4 px-4 pb-8 pt-6 ${
        swipe.settling ? "transition-transform duration-200 ease-out" : ""
      }`}
      style={swipe.offset > 0 ? { transform: `translateX(${swipe.offset}px)` } : undefined}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <LogoMark size={30} />
          <div>
            <h1 className="text-[22px] font-semibold leading-tight tracking-tight">HK Bus ETA</h1>
            <p className="mt-0.5 text-[13px] text-muted">Real-time arrivals at nearby stops</p>
          </div>
        </div>
        <ThemeSwitch value={pref} onChange={setPref} />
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
        onSelectStop={(cluster) => push({ kind: "stop", cluster })}
        onRetry={retryIndex}
        onClearCache={clearAndRetry}
      />

      {indexQuery.isLoading && (
        <TopProgress label="Loading the stop directory (3.2 MB) — cached for 12 hours after this" />
      )}

      {view.kind === "route" && index ? (
        <RouteView
          entry={view.entry}
          index={index}
          origin={position}
          variants={routeVariantList}
          directions={routeDirections}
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
          onClearAnchor={() => replace({ kind: "route", entry: view.entry, anchor: null })}
        />
      ) : view.kind === "stop" && index ? (
        <StopDetailView
          cluster={view.cluster}
          index={index}
          now={now}
          backLabel={backLabel}
          onBack={goBack}
          hasPin={(id) => hasPin(id)}
          pinIdFor={(line) => pinIdFor(line, view.cluster)}
          onTogglePin={(line) => void togglePin(line, view.cluster)}
          onTraceDeparture={traceDeparture}
        />
      ) : (
        <StopsView
          clusters={nearby}
          loading={indexQuery.isLoading || waitingForFix}
          error={indexQuery.error}
          position={position}
          locationStatus={locationStatus}
          onLocate={locate}
          onUseDefault={pinToFallback}
          locateError={locationError}
          waitingForFix={waitingForFix}
          pinRows={pinRows}
          savedCount={pins.length}
          onRemovePin={(id) => void removePin(id)}
          onSelect={(cluster) => push({ kind: "stop", cluster })}
          onRetry={retryIndex}
          onClearCache={clearAndRetry}
          now={now}
        />
      )}

      <footer className="mt-auto space-y-1.5 pt-3 text-center text-[11px] leading-relaxed text-faint">
        <p>
          Data from DATA.GOV.HK (KMB, LWB, Citybus, Green Minibus). Unofficial client — arrivals
          are indicative; always check the operator&apos;s own display.
        </p>
      </footer>
    </div>
  );
}
