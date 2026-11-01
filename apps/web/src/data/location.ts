import { useCallback, useEffect, useRef, useState } from "react";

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
 * Ask the browser where we are, immediately, without making the user tap anything.
 *
 * A location-aware app that opens on a default address and waits to be asked is asking the
 * user to correct it. So the permission prompt appears on first load, the last fix is
 * reused as an instant centre while the new one is being taken, and every failure mode is
 * reported in the user's own terms rather than silently leaving them at Central Ferry Piers.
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
  const inFlight = useRef<AbortController | null>(null);

  const locate = useCallback(() => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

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

    setStatus("locating");
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (controller.signal.aborted) return;
        const accuracyM = pos.coords.accuracy ?? 0;
        setPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: fixLabel(accuracyM),
          source: "gps",
          accuracyM,
        });
        writeCache({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM,
          at: Date.now(),
        });
        setStatus("ready");
      },
      (err) => {
        if (controller.signal.aborted) return;
        if (err.code === err.PERMISSION_DENIED) {
          setStatus("denied");
          setError(
            "Location is blocked for this site, so the board is centred on the default stop. Allow location for this site in your browser, then try again.",
          );
        } else if (err.code === err.TIMEOUT) {
          setStatus("timeout");
          setError("Location timed out — indoors on a laptop this is common. Try again near a window.");
        } else {
          setStatus("unavailable");
          setError("Your device could not get a location right now — the board is centred on the default stop.");
        }
      },
      { enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 60_000 },
    );
  }, []);

  // Straight away on first paint: a location app should open where you are.
  useEffect(() => {
    locate();
    return () => inFlight.current?.abort();
  }, [locate]);

  const pinToFallback = useCallback(() => {
    inFlight.current?.abort();
    setPosition({
      lat: fallback.lat,
      lng: fallback.lng,
      label: fallback.label,
      source: "default",
    });
    setStatus("ready");
    setError(null);
  }, [fallback.lat, fallback.lng, fallback.label]);

  return {
    position,
    status,
    error,
    /** Nothing to show yet: no fix has ever been taken and we are still asking. */
    waitingForFix: status === "locating" && position.source === "default",
    locate,
    pinToFallback,
  };
}
