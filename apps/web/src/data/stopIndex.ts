import {
  names,
  selectNearbyStops,
  type FareBook,
  type GmbRegion,
  type Operator,
  type RouteEntry,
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
  /** The operator's own name for this variant, when it is not the normal run. */
  desc?: [string, string, string];
}

/** One catalogue row: (operator, code, direction), as stored in routes.index.json. */
interface RawRoute {
  o: Operator;
  code: string;
  dir: "O" | "I";
  orig: [string, string, string];
  dest: [string, string, string];
  /** KMB service_type. */
  st?: number;
  /** GMB numeric ids. */
  rid?: number;
  rseq?: number;
  /** GMB only: the operator's description of a non-normal variant. */
  desc?: [string, string, string];
  /** The published full fare in HKD, when there is one. */
  fare?: number;
  /** Citybus only: which published stop list this row is, when a number runs more than one. */
  v?: number;
  /** Citybus only: the baked stop sequence for a variant, in call order. */
  stops?: string[];
  /** Citybus: the kerbs only this pattern of the number calls at. */
  onlyStops?: string[];
  /** Citybus only: the operator's description of each pattern run in this direction. */
  patterns?: Array<{ note: string; fare?: number }>;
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

  /** `OPERATOR:stopId` -> stop, for resolving a route's stop sequence. */
  byKey: Map<string, StopInfo>;
}

const TTL = 12 * 60 * 60 * 1000;
const CACHE_KEY = "stops:index:v4";
const INDEX_PATH = "/data/stops.index.json";
const INDEX_VERSION = 4;

/**
 * The index keeps a stable filename, so its URL carries a hash of its contents.
 *
 * Without this, a browser (or a Cloudflare edge node) that fetched the file before an
 * index rebuild keeps serving the old bytes for up to 24 h — the app then rejects a v2
 * payload inside a v3 build and the screen dies. Because the tag changes with the data,
 * the Worker can mark the response `immutable` safely.
 */
function indexUrl(bust?: string): string {
  return `${INDEX_PATH}?v=${bust ?? __INDEX_TAG__}`;
}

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
    ["stops:index:v1", "stops:index:v2", "stops:index:v3", "stops:index:v4"].map((key) =>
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

/**
 * Read the directory, either from the cache or from the network.
 *
 * `fresh` skips BOTH caches: it drops the IndexedDB copy and appends a timestamp so an
 * HTTP cache entry keyed on an older `?v=` cannot answer.
 */
async function readIndex(signal: AbortSignal | undefined, fresh: boolean): Promise<RawIndex> {
  if (fresh) {
    await clearStopIndexCache();
    return getStaticJson<RawIndex>(indexUrl(String(Date.now())), signal);
  }
  return cachedJson<RawIndex>(
    CACHE_KEY,
    TTL,
    () => getStaticJson<RawIndex>(indexUrl(), signal),
    signal,
  );
}

export async function loadStopIndex(signal?: AbortSignal): Promise<StopIndex> {
  const problem = (raw: RawIndex | null | undefined): string | null => {
    if (!isUsable(raw)) return "unusable";
    if (raw.version !== INDEX_VERSION) return `version ${raw.version}`;
    return null;
  };

  let raw = await readIndex(signal, false);

  // A stale or half-written copy can survive in IndexedDB, and an HTTP cache can hold
  // an older payload. One forced, cache-busting refetch fixes both without the user
  // having to do anything.
  if (problem(raw)) raw = await readIndex(signal, true);

  const remaining = problem(raw);
  if (remaining === "unusable") {
    throw new DataLoadError(
      "The stop directory is damaged and could not be replaced.",
      "Storage may be full or blocked. Try 'Clear cached data'; if that fails, close other tabs of this app and reload.",
      INDEX_PATH,
    );
  }
  if (remaining) {
    throw new DataLoadError(
      `The stop directory is ${remaining}, but this build needs version ${INDEX_VERSION}.`,
      `A fresh copy was fetched from ${INDEX_PATH} and is still ${remaining}, so the file deployed at that URL is older than the app. Rebuild it (npm run refresh:data) and redeploy.`,
      INDEX_PATH,
    );
  }

  const stops = raw.stops.map(expand);

  return {
    generatedAt: raw.generatedAt,
    counts: raw.counts,
    stops,
    byKey: new Map(stops.map((stop) => [`${stop.operator}:${stop.stopId}`, stop])),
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
      description: v.desc ? names(v.desc[0], v.desc[1], v.desc[2] || null) : null,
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


/* ------------------------------------------------------------ route catalogue -- */

/** Keyed by build tag: a rebuilt catalogue invalidates the copy on the device. */
const ROUTES_CACHE_KEY = `routes:index:v2:${__ROUTES_TAG__}`;
const ROUTES_VERSION = 1;
const ROUTES_PATH = "/data/routes.index.json";

interface RawRoutes {
  version: number;
  /** Per (operator, code, direction) boarding fares; see `packages/core/src/fares.ts`. */
  stopFares?: FareBook;
  routes: RawRoute[];
}

/**
 * The fare book, once the catalogue has been read.
 *
 * The line view and the stop view both need it, and both already hold the operator, the
 * number, the direction and the stop id — but they sit on different screens, so it is kept
 * here rather than threaded through every call site. Empty until the catalogue loads, which
 * means "no fare to show yet", never "free".
 */
let fareBook: FareBook = {};

export function stopFareBook(): FareBook {
  return fareBook;
}

/**
 * The route catalogue, loaded separately from the stop directory.
 *
 * It is only needed once someone searches by bus number, so the app fetches it in the
 * background after the stops render — first paint pays for the 3 MB directory only, and
 * a rider who never searches by route never waits for it.
 */
export async function loadRouteIndex(signal?: AbortSignal): Promise<RouteEntry[]> {
  const url = () => `${ROUTES_PATH}?v=${__ROUTES_TAG__}`;

  const expand = (raw: RawRoutes): RouteEntry[] => {
    fareBook = raw.stopFares ?? {};
    return raw.routes.map((r) => ({
      operator: r.o,
      code: r.code,
      direction: r.dir,
      origin: names(r.orig[0], r.orig[1], r.orig[2] || null),
      destination: names(r.dest[0], r.dest[1], r.dest[2] || null),
      serviceType: r.st,
      routeId: r.rid,
      routeSeq: r.rseq,
      ...(r.desc ? { description: names(r.desc[0], r.desc[1], r.desc[2] || null) } : {}),
      ...(typeof r.fare === "number" ? { fare: r.fare } : {}),
      ...(r.patterns && r.patterns.length > 0 ? { patterns: r.patterns } : {}),
      ...(r.v ? { variant: r.v } : {}),
      ...(r.stops && r.stops.length > 0 ? { stops: r.stops } : {}),
      // The kerbs that make this pattern distinct. Without carrying it the app can show a
      // pattern but never recognise one, which is how "Alternate route" stayed unselectable.
      ...(r.onlyStops && r.onlyStops.length > 0 ? { onlyStops: r.onlyStops } : {}),
    }));
  };

  const usable = (raw: RawRoutes | undefined | null): boolean =>
    Boolean(raw && raw.version === ROUTES_VERSION && Array.isArray(raw.routes) && raw.routes.length > 0);

  const read = (fresh: boolean) =>
    fresh
      ? getStaticJson<RawRoutes>(`${ROUTES_PATH}?v=${Date.now()}`, signal)
      : cachedJson<RawRoutes>(ROUTES_CACHE_KEY, TTL, () => getStaticJson<RawRoutes>(url(), signal), signal);

  let raw: RawRoutes | undefined | null = await read(false);
  if (!usable(raw)) {
    await db.kv.delete(ROUTES_CACHE_KEY).catch(() => undefined);
    raw = await read(true);
  }
  if (!usable(raw)) {
    throw new DataLoadError(
      "The route catalogue could not be loaded.",
      "Searching by bus number is unavailable; searching by stop still works.",
      ROUTES_PATH,
    );
  }
  return expand(raw);
}
