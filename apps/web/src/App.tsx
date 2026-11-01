import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  clusterNearbyStops,
  pinKey,
  serviceKey,
  type StopCluster,
  type StopInfo,
  type SelectedStop,
  searchStops,
} from "@hkbus/core";
import { useTheme } from "./theme.js";
import { ThemeSwitch } from "./components.js";
import { clearStopIndexCache, loadStopIndex } from "./data/stopIndex.js";
import { fetchClusterLines, fetchLineAtStop, type LineGroup } from "./data/lines.js";
import { makePin, usePins } from "./data/pins.js";
import { StopsView, type PinRow } from "./views/StopsView.js";
import { StopDetailView } from "./views/StopDetailView.js";
import { SearchResults, StopSearchBar } from "./views/StopSearch.js";


/** Central Ferry Piers — a sensible default so the app is useful before GPS. */
const DEFAULT_LOCATION = { lat: 22.286355, lng: 114.159735, label: "Central Ferry Piers" };
const SEARCH_RADIUS_M = 500;
const MAX_STOPS = 8;
const POLL_MS = 30_000;

export default function App() {
  const { pref, setPref } = useTheme();

  const [position, setPosition] = useState({ ...DEFAULT_LOCATION, source: "default" as "default" | "gps" });
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StopCluster | null>(null);
  const [query, setQuery] = useState("");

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

  const clusters = useMemo(
    () =>
      index
        ? clusterNearbyStops(index.stops, position, { maxMeters: SEARCH_RADIUS_M, maxClusters: MAX_STOPS })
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

  /* ------------------------------------------------------------------ search -- */

  const trimmedQuery = query.trim();
  const searching = trimmedQuery.length > 0;
  const hits = useMemo(
    () => (searching && index ? searchStops(index.stops, trimmedQuery, position) : []),
    [searching, index, trimmedQuery, position],
  );

  const retryIndex = useCallback(() => {
    void indexQuery.refetch();
  }, [indexQuery]);

  const clearAndRetry = useCallback(() => {
    void (async () => {
      await clearStopIndexCache();
      await indexQuery.refetch();
    })();
  }, [indexQuery]);

  const openSearchHit = useCallback((cluster: StopCluster) => {
    setSelected(cluster);
    setQuery("");
  }, []);

  /* --------------------------------------------------------------------- pins -- */

  /** Which operator's stop id a line belongs to, within this physical stop. */
  const memberFor = useCallback(
    (line: LineGroup, cluster: StopCluster): SelectedStop | null => {
      const exact = cluster.members.find((m) => m.operator === line.operator);
      if (exact) return exact;
      const kmbFamily = cluster.members.find(
        (m) => (m.operator === "KMB" || m.operator === "LWB") && (line.operator === "KMB" || line.operator === "LWB"),
      );
      return kmbFamily ?? cluster.members[0] ?? null;
    },
    [],
  );

  const pinIdFor = useCallback(
    (line: LineGroup, cluster: StopCluster): string => {
      const member = memberFor(line, cluster);
      if (!member) return serviceKey(line.service);
      return pinKey(line.service, member);
    },
    [memberFor],
  );

  const togglePin = useCallback(
    async (line: LineGroup, cluster: StopCluster) => {
      const id = pinIdFor(line, cluster);
      if (hasPin(id)) {
        await removePin(id);
        return;
      }
      const member = memberFor(line, cluster);
      if (!member) return;
      await addPin(makePin(line.service, member as StopInfo, line.destination));
    },
    [addPin, removePin, hasPin, memberFor, pinIdFor],
  );

  /* ----------------------------------------------------------------- location -- */

  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setLocateError("Location is not available on this device.");
      return;
    }
    setLocating(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: `My location (±${Math.round(pos.coords.accuracy)} m)`,
          source: "gps",
        });
        setSelected(null);
        setLocating(false);
      },
      (err) => {
        setLocateError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission denied — showing the default location."
            : "Could not get your location.",
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  }, []);

  /* ------------------------------------------------------------------- render -- */

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[34rem] flex-col gap-4 px-4 pb-8 pt-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight">HK Bus ETA</h1>
          <p className="mt-0.5 text-[13px] text-muted">Real-time arrivals at nearby stops</p>
        </div>
        <ThemeSwitch value={pref} onChange={setPref} />
      </header>

      <StopSearchBar
        value={query}
        onChange={setQuery}
        resultCount={hits.length}
        ready={Boolean(index)}
      />

      {searching ? (
        <SearchResults
          query={trimmedQuery}
          hits={hits}
          ready={Boolean(index)}
          error={indexQuery.isError}
          onSelect={openSearchHit}
          onRetry={retryIndex}
          onClearCache={clearAndRetry}
        />
      ) : selected && index ? (
        <StopDetailView
          cluster={selected}
          index={index}
          now={now}
          onBack={() => setSelected(null)}
          hasPin={(id) => hasPin(id)}
          pinIdFor={(line) => pinIdFor(line, selected)}
          onTogglePin={(line) => void togglePin(line, selected)}
        />
      ) : (
        <StopsView
          clusters={clusters}
          loading={indexQuery.isLoading}
          error={indexQuery.error}
          position={position}
          onLocate={locate}
          locating={locating}
          locateError={locateError}
          pinRows={pinRows}
          savedCount={pins.length}
          onRemovePin={(id) => void removePin(id)}
          onSelect={setSelected}
          onRetry={retryIndex}
          onClearCache={clearAndRetry}
          now={now}
        />
      )}

      <footer className="mt-auto space-y-1.5 pt-3 text-center text-[11px] leading-relaxed text-faint">
        <p>
          Live predictions and scheduled (timetable) times are both shown — scheduled
          ones are in amber and never counted down, so the two can never be confused.
        </p>
        <p>
          Data from DATA.GOV.HK (KMB, LWB, Citybus, Green Minibus). Unofficial client — arrivals
          are indicative; always check the operator&apos;s own display.
        </p>
      </footer>
    </div>
  );
}
