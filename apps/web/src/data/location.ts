import { useCallback, useEffect, useRef, useState } from "react";
import { shouldRecentre } from "@hkbus/core";

/** Where the board is centred: a GPS fix, a remembered one, or the built-in fallback. */
export type LocationSource = "gps" | "cached" | "default";

export type LocationStatus =
  | "locating"
  | "ready"
  | "denied"
  | "unavailable"
  | "timeout"
  | "insecure";

export interface Position {
  lat: number;
  lng: number;
  label: string;
  source: LocationSource;
  accuracyM?: number;
}

interface CachedFix {
  lat: number;
  lng: number;
  accuracyM: number;
  at: number;
}

const CACHE_KEY = "hkbus.lastFix";
/** A fix this old is still a useful starting point, but it is re-taken straight away. */
const MAX_CACHE_AGE_MS = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 12_000;
/**
 * How far the device has to move before the board re-centres.
 *
 * The browser re-reports a stationary phone constantly, with a metre of jitter either way, and
 * every report re-clusters 14,000 stops. This is below the length of a bus stop (a Hong Kong
 * pole-to-pole gap is 20-40 m), so a rider walking to the next stop still sees it move.
 */
const MOVE_EPSILON_M = 12;

function readCache(): CachedFix | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const fix = JSON.parse(raw) as CachedFix;
    if (typeof fix.lat !== "number" || typeof fix.lng !== "number") return null;
    if (Date.now() - fix.at > MAX_CACHE_AGE_MS) return null;
    return fix;
  } catch {
    return null;
  }
}

function writeCache(fix: CachedFix) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(fix));
  } catch {
    /* private mode: no cache, no problem */
  }
}

const fixLabel = (accuracyM: number) => `My location (±${Math.round(accuracyM)} m)`;

/**
 * Follow the rider, continuously, without ever making them tap anything.
 *
 * A location-aware app that opens on a default address and waits for a button is asking the
 * user to correct it — and a button that has to be pressed again at the next stop makes the
 * board a photograph rather than a board. So this *watches* the device: one fix arrives on
 * first load, and every later one re-centres the board as the rider moves, which is what the
 * nearby-stop list is for. The last fix is cached, so a cold start draws the right part of the
 * city before the GPS answers, and every failure is reported in the user's own terms rather
 * than silently leaving them at Central Ferry Piers.
 *
 * Two things are deliberately not done. A fix is ignored when the device has not actually moved
 * (see `MOVE_EPSILON_M`) — the alternative is re-clustering the whole directory several times a
 * second for a metre of GPS jitter. And a denied permission stops the watch instead of retrying:
 * the browser remembers the refusal, so a retry cannot succeed and would only re-raise a
 * prompt the user has already answered.
 */
export function useAutoLocation(fallback: { lat: number; lng: number; label: string }) {
  const cached = useRef<CachedFix | null>(null);
  if (cached.current === null) cached.current = readCache();
  const first = cached.current;

  const [position, setPosition] = useState<Position>(() =>
    first
      ? {
          lat: first.lat,
          lng: first.lng,
          label: fixLabel(first.accuracyM),
          source: "cached",
          accuracyM: first.accuracyM,
        }
      : { lat: fallback.lat, lng: fallback.lng, label: fallback.label, source: "default" },
  );
  const [status, setStatus] = useState<LocationStatus>("locating");
  const [error, setError] = useState<string | null>(null);
  const watchId = useRef<number | null>(null);
  /** The last fix the board actually moved to — the baseline for the "has it moved" test. */
  const lastAccepted = useRef<{ lat: number; lng: number; accuracyM: number } | null>(null);

  const stopWatching = useCallback(() => {
    if (watchId.current !== null) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }
  }, []);

  const track = useCallback(() => {
    if (watchId.current !== null) return;
    if (!("geolocation" in navigator)) {
      setStatus("unavailable");
      setError("This browser has no location service, so the board is centred on the default stop.");
      return;
    }
    // Geolocation is blocked on plain http; saying so beats an unexplained failure.
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setStatus("insecure");
      setError("Location needs a secure (https) connection — the board is centred on the default stop.");
      return;
    }

    setStatus((current) => (current === "ready" ? current : "locating"));
    setError(null);
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracyM = pos.coords.accuracy ?? 0;
        const next = { lat, lng, accuracyM };
        // A fix that says nothing new (the phone on the table, reporting jitter) is not worth
        // re-clustering the directory for. See `shouldRecentre`.
        const news = shouldRecentre(lastAccepted.current, next, MOVE_EPSILON_M);
        lastAccepted.current = next;
        if (!news) {
          setStatus("ready");
          return;
        }
        setPosition({ lat, lng, label: fixLabel(accuracyM), source: "gps", accuracyM });
        writeCache({ lat, lng, accuracyM, at: Date.now() });
        setStatus("ready");
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          // Nothing to retry: the refusal is remembered by the browser itself.
          stopWatching();
          setStatus("denied");
          setError(
            "Location is blocked for this site, so the board is centred on the default stop. Allow location for this site in your browser, then reload.",
          );
          return;
        }
        // A fix taken earlier is still the best answer this device has: keep showing it.
        if (lastAccepted.current) return;
        if (err.code === err.TIMEOUT) {
          setStatus("timeout");
          setError("Location timed out — indoors on a laptop this is common. It keeps trying while the tab is open.");
        } else {
          setStatus("unavailable");
          setError("Your device could not get a location right now — the board is centred on the default stop.");
        }
      },
      { enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 30_000 },
    );
  }, [stopWatching]);

  // Straight away on first paint: a location app should open where you are.
  useEffect(() => {
    track();
    return stopWatching;
  }, [track, stopWatching]);

  const pinToFallback = useCallback(() => {
    stopWatching();
    setPosition({
      lat: fallback.lat,
      lng: fallback.lng,
      label: fallback.label,
      source: "default",
    });
    setStatus("ready");
    setError(null);
  }, [fallback.lat, fallback.lng, fallback.label, stopWatching]);

  return {
    position,
    status,
    error,
    /** Nothing to show yet: no fix has ever been taken and we are still watching. */
    waitingForFix: status === "locating" && position.source === "default",
    /** Start following again — the way back from the default stop. */
    track,
    pinToFallback,
  };
}
