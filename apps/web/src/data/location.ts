import { useCallback, useEffect, useRef, useState } from "react";
import { acceptedFix } from "@hkbus/core";

/** Where the board is centred: a GPS fix or the built-in fallback. */
export type LocationSource = "gps" | "default";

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

/** Where earlier builds kept the last fix. Precise location is no longer stored on the device. */
const LEGACY_CACHE_KEY = "hkbus.lastFix";
const TIMEOUT_MS = 12_000;
/**
 * How far the device has to move before the board re-centres.
 *
 * The browser re-reports a stationary phone constantly, with a metre of jitter either way, and
 * every report re-clusters 14,000 stops. This is below the length of a bus stop (a Hong Kong
 * pole-to-pole gap is 20-40 m), so a rider walking to the next stop still sees it move.
 */
const MOVE_EPSILON_M = 12;

function forgetStoredFix() {
  try {
    localStorage.removeItem(LEGACY_CACHE_KEY);
  } catch {
    /* storage blocked: nothing was kept */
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
 * nearby-stop list is for. Every failure is reported in the user's own terms rather than
 * silently leaving them at Central Ferry Piers. The fix lives in memory only: where a rider
 * was is not written to the device, so a cold start waits for the first fix.
 *
 * Two things are deliberately not done. A fix is ignored when the device has not actually moved
 * (see `MOVE_EPSILON_M`) — the alternative is re-clustering the whole directory several times a
 * second for a metre of GPS jitter. And a denied permission stops the watch instead of retrying:
 * the browser remembers the refusal, so a retry cannot succeed and would only re-raise a
 * prompt the user has already answered.
 */
export function useAutoLocation(fallback: { lat: number; lng: number; label: string }) {
  const [position, setPosition] = useState<Position>({
    lat: fallback.lat,
    lng: fallback.lng,
    label: fallback.label,
    source: "default",
  });
  const [status, setStatus] = useState<LocationStatus>("locating");
  /** A message-table key, so the notice is read in the language on screen. */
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
      setError("location.noService");
      return;
    }
    // Geolocation is blocked on plain http; saying so beats an unexplained failure.
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setStatus("insecure");
      setError("location.insecure");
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
        /*
         * A fix that says nothing new (the phone on the table, reporting jitter) is not worth
         * re-clustering the directory for — and it must not become the new baseline either, or
         * a rider moving a few metres per report would never cross the threshold and the board
         * would quietly stop following them. `acceptedFix` answers both halves at once.
         */
        const accepted = acceptedFix(lastAccepted.current, next, MOVE_EPSILON_M);
        if (!accepted) {
          setStatus("ready");
          return;
        }
        lastAccepted.current = accepted;
        setPosition({ lat, lng, label: fixLabel(accuracyM), source: "gps", accuracyM });
        setStatus("ready");
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          // Nothing to retry: the refusal is remembered by the browser itself.
          stopWatching();
          setStatus("denied");
          setError(
            "location.blocked",
          );
          return;
        }
        // A fix taken earlier is still the best answer this device has: keep showing it.
        if (lastAccepted.current) return;
        if (err.code === err.TIMEOUT) {
          setStatus("timeout");
          setError("location.timeout");
        } else {
          setStatus("unavailable");
          setError("location.unavailable");
        }
      },
      { enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 30_000 },
    );
  }, [stopWatching]);

  // Straight away on first paint: a location app should open where you are.
  useEffect(() => {
    forgetStoredFix();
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
