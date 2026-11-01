import {
  names,
  selectNearbyStops,
  type GmbRegion,
  type Operator,
  type StopInfo,
} from "@hkbus/core";
import { DataLoadError, cachedJson, db, getStaticJson } from "../api.js";

/**
 * Shape of `data/stops.index.json` (version 3), produced by
 * `scripts/build-stop-index.mjs`.
 *
 * Deliberately compact — one-letter keys and name tuples instead of objects —
 * because this file is downloaded once and cached, and every byte is duplicated
 * across ~14k stops.
 */
interface RawStop {
  o: Operator;
  id: string;
  n: [string, string, string];
  lat: number;
  lng: number;
}

export interface GmbRouteVariant {
  routeId: number;
  routeSeq: number;
  region: GmbRegion;
  code: string;
  dest: [string, string, string];
}

export interface CtbRoute {
  code: string;
  orig: [string, string, string];
  dest: [string, string, string];
}

interface RawIndex {
  version: number;
  generatedAt: string;
  counts: Record<string, number>;
  stops: RawStop[];
  gmbRoutes: GmbRouteVariant[];
  /** Citybus only: which (route, direction) pairs serve each stop. */
  ctbStopRoutes: Record<string, Array<{ route: string; dir: "O" | "I" }>>;
  ctbRoutes: CtbRoute[];
}

export interface StopIndex {
  generatedAt: string;
  counts: Record<string, number>;
  stops: StopInfo[];
  gmbRoutes: GmbRouteVariant[];
  ctbStopRoutes: Record<string, Array<{ route: string; dir: "O" | "I" }>>;
  /** `${routeId}:${routeSeq}` -> variant, for resolving GMB ETA rows. */
  gmbByKey: Map<string, GmbRouteVariant>;
  /** Citybus route code -> terminus names, so lines show even with no prediction. */
  ctbByRoute: Map<string, CtbRoute>;
}

const TTL = 12 * 60 * 60 * 1000;
const CACHE_KEY = "stops:index:v3";

function expand(raw: RawStop): StopInfo {
  return {
    operator: raw.o,
    stopId: raw.id,
    name: names(raw.n[0], raw.n[1], raw.n[2] || null),
    lat: raw.lat,
    lng: raw.lng,
  };
}

/** Drop the cached directory (any generation) so the next load refetches it. */
export async function clearStopIndexCache(): Promise<void> {
  await Promise.all(
    ["stops:index:v1", "stops:index:v2", "stops:index:v3"].map((key) =>
      db.kv.delete(key).catch(() => undefined),
    ),
  );
}

function isUsable(raw: RawIndex | undefined | null): raw is RawIndex {
  return Boolean(
    raw &&
      Array.isArray(raw.stops) &&
      raw.stops.length > 0 &&
      raw.stops.every((s) => s && typeof s.id === "string" && typeof s.lat === "number"),
  );
}

export async function loadStopIndex(signal?: AbortSignal): Promise<StopIndex> {
  const load = () =>
    cachedJson<RawIndex>(
      CACHE_KEY,
      TTL,
      () => getStaticJson<RawIndex>("/data/stops.index.json", signal),
      signal,
    );

  let raw = await load();

  // An index written by an older build — or a half-written one from a tab that was
  // closed mid-save — can survive in IndexedDB. Clear it and try once more rather
  // than failing the whole screen.
  if (!isUsable(raw)) {
    await clearStopIndexCache();
    raw = await load();
  }

  if (!isUsable(raw)) {
    throw new DataLoadError(
      "The cached stop directory is unusable and could not be replaced.",
      "Storage may be full or blocked. Try 'Clear cached data'; if that fails, close other tabs of this app and reload.",
      "/data/stops.index.json",
    );
  }

  if (raw.version !== 3) {
    await clearStopIndexCache();
    raw = await load();
    if (raw.version !== 3) {
      throw new DataLoadError(
        `The stop directory is version ${raw.version}, but this build needs version 3.`,
        "The deployed data/stops.index.json is older than the app. Rebuild the index (npm run refresh:data) and redeploy.",
        "/data/stops.index.json",
      );
    }
  }

  return {
    generatedAt: raw.generatedAt,
    counts: raw.counts,
    stops: raw.stops.map(expand),
    gmbRoutes: raw.gmbRoutes ?? [],
    ctbStopRoutes: raw.ctbStopRoutes ?? {},
    gmbByKey: new Map((raw.gmbRoutes ?? []).map((r) => [`${r.routeId}:${r.routeSeq}`, r])),
    ctbByRoute: new Map((raw.ctbRoutes ?? []).map((r) => [r.code, r])),
  };
}

/** Resolver handed to `parseGmbStopEta`, which only knows numeric route ids. */
export function gmbResolver(index: StopIndex) {
  return (routeId: number, routeSeq: number) => {
    const v = index.gmbByKey.get(`${routeId}:${routeSeq}`);
    if (!v) return undefined;
    return {
      routeCode: v.code,
      region: v.region,
      destination: names(v.dest[0], v.dest[1], v.dest[2] || null),
    };
  };
}

/** Kept for callers that only need the flat nearest list. */
export function selectQueryStops(
  index: StopIndex,
  point: { lat: number; lng: number },
  opts: { maxMeters?: number; maxStops?: number } = {},
) {
  return selectNearbyStops(index.stops, point, opts);
}
