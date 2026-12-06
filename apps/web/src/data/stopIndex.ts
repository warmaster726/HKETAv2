import {
  expandRouteRow,
  names,
  type FareBook,
  type GmbFlatFares,
  type GmbStopFares,
  type GmbRegion,
  type Operator,
  type RawRouteRow,
  type RouteEntry,
  type StopInfo,
} from "@hkbus/core";
import { DataLoadError, cachedJson, db, getStaticJson } from "../api.js";
import { validReferenceDataset } from "./referenceSnapshotSchema.js";

/**
 * Shape of `data/stops.index.json` (version 3), produced by
 * `scripts/build-stop-index.mts`.
 *
 * Deliberately compact — one-letter keys and name tuples instead of objects —
 * because this file is downloaded once and cached, and every byte is duplicated
 * across ~14k stops.
 */
interface RawStop {
  p?: StopInfo["pole"];
  o: Operator;
  id: string;
  n: [string, string, string];
  lat: number;
  lng: number;
}

interface GmbRouteVariant {
  routeId: number;
  routeSeq: number;
  region: GmbRegion;
  code: string;
  dest: [string, string, string];
  /** The operator's own name for this variant, when it is not the normal run. */
  desc?: [string, string, string];
}

/*
 * One catalogue row — (operator, code, direction) — is described by `RawRouteRow` in
 * `@hkbus/core`, next to the table that translates it. It used to be described here too, in
 * a second copy that had to be kept in step with a third hand-written object literal, which
 * is where `onlyStops` went missing.
 */

/** One NLB journey: its number, the direction the build derived, and its two ends. */
interface NlbJourneyRow {
  first?: string;
  last?: string;
  variant?: number;
  routeId: number;
  code: string;
  dir: "O" | "I";
  orig: [string, string, string];
  dest: [string, string, string];
  /** Full call order; repeated final IDs may also have an earlier boarding call. */
  stops?: string[];
}

interface CtbRoute {
  code: string;
  orig: [string, string, string];
  dest: [string, string, string];
}

export interface RawStopIndex {
  version: number;
  generatedAt: string;
  counts: Record<string, number>;
  stops: RawStop[];
  gmbRoutes: GmbRouteVariant[];
  /** Citybus only: which (route, direction) pairs serve each stop. */
  ctbStopRoutes: Record<string, Array<{ route: string; dir: "O" | "I" }>>;
  ctbRoutes: CtbRoute[];
  /** NLB: which journeys call at each stop id. A stop id can serve both directions. */
  nlbStopRoutes?: Record<string, number[]>;
  nlbJourneys?: NlbJourneyRow[];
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
  /**
   * NLB: stop id -> the journeys that call there.
   *
   * NLB publishes a stop id that both directions of a number call at, so this is the only way
   * to know which rows to place at a pole — and, with `nlbByRouteId`, which way each one goes.
   */
  nlbStopRoutes: Record<string, number[]>;
  /** NLB routeId -> the journey behind it (number, derived direction, both termini). */
  nlbByRouteId: Map<number, NlbJourneyRow>;

  /** `OPERATOR:stopId` -> stop, for resolving a route's stop sequence. */
  byKey: Map<string, StopInfo>;
}

const TTL = 12 * 60 * 60 * 1000;
const CACHE_KEY = `stops:index:v6:${__INDEX_TAG__}`;
const INDEX_PATH = "/data/stops.index.json";
const INDEX_VERSION = 6;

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
    pole: raw.p,
  };
}

/** Drop the cached directory (any generation) so the next load refetches it. */
export async function clearStopIndexCache(): Promise<void> {
  await Promise.all(
    [CACHE_KEY, "stops:index:v6", "stops:index:v1", "stops:index:v2", "stops:index:v3", "stops:index:v4", "stops:index:v5"].map((key) =>
      db.kv.delete(key).catch(() => undefined),
    ),
  );
}

function isUsable(raw: RawStopIndex | undefined | null): raw is RawStopIndex {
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
async function readIndex(signal: AbortSignal | undefined, fresh: boolean): Promise<RawStopIndex> {
  if (fresh) {
    await clearStopIndexCache();
    return getStaticJson<RawStopIndex>(indexUrl(String(Date.now())), signal);
  }
  return cachedJson<RawStopIndex>(
    CACHE_KEY,
    TTL,
    () => getStaticJson<RawStopIndex>(indexUrl(), signal),
    signal,
  );
}

export function expandStopIndex(raw: RawStopIndex): StopIndex {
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
    nlbStopRoutes: raw.nlbStopRoutes ?? {},
    nlbByRouteId: new Map((raw.nlbJourneys ?? []).map((r) => [r.routeId, r])),
  };
}

export async function loadStopIndex(signal?: AbortSignal): Promise<StopIndex> {
  const problem = (raw: RawStopIndex | null | undefined): string | null => {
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
      "Stop information could not be refreshed.",
      "Reload the stop information to try again. Your saved lines will stay saved.",
      INDEX_PATH, "error.directoryDamaged", {}, "error.directoryDamagedDetail",
    );
  }
  if (remaining) {
    throw new DataLoadError(
      "Stop information is out of date.",
      "Reload the app and try again.",
      INDEX_PATH, "error.directoryVersion", {actual:String(raw.version), expected:INDEX_VERSION}, "error.directoryVersionDetail",
    );
  }

  return expandStopIndex(raw);
}

/**
 * The region a minibus route is published under, for a catalogue row.
 *
 * A row from `routes.index.json` carries only the numeric ids its feed accepts, so the region
 * is looked up in the stop index, which is where the build records it. Null means the
 * catalogue could not place the route — never a guess at a region.
 */
export function gmbRegionOf(
  index: StopIndex | undefined,
  entry: { routeId?: number; routeSeq?: number },
): GmbRegion | null {
  if (!index || entry.routeId === undefined || entry.routeSeq === undefined) return null;
  return index.gmbByKey.get(`${entry.routeId}:${entry.routeSeq}`)?.region ?? null;
}

/**
 * The journeys at one NLB stop, in the shape the adapter wants.
 *
 * A number's two directions can call at the same stop id, so the resolver returns a map keyed
 * by routeId and lets the adapter match the row's destination to the journey it belongs to.
 */
export function nlbJourneysAt(index: StopIndex, stopId: string) {
  const out = new Map<number, { code: string; variant?: number; endsHere: boolean; direction: "O" | "I"; orig: ReturnType<typeof names>; dest: ReturnType<typeof names> }>();
  for (const routeId of index.nlbStopRoutes[stopId] ?? []) {
    const row = index.nlbByRouteId.get(routeId);
    if (!row) continue;
    out.set(routeId, {
      code: row.code,
      variant: row.variant,
      endsHere: row.last === stopId && !(row.stops?.length
        ? row.stops.slice(0, -1).includes(stopId)
        : row.first === stopId),
      direction: row.dir,
      orig: names(row.orig[0], row.orig[1], row.orig[2] || null),
      dest: names(row.dest[0], row.dest[1], row.dest[2] || null),
    });
  }
  return out;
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


/* ------------------------------------------------------------ route catalogue -- */

/** Keyed by build tag: a rebuilt catalogue invalidates the copy on the device. */
const ROUTES_CACHE_KEY = `routes:index:v2:${__ROUTES_TAG__}`;
const ROUTES_VERSION = 2;
const ROUTES_PATH = "/data/routes.index.json";

export interface RawRoutes {
  version: number;
  /** Per (operator, code, direction) boarding fares; see `packages/core/src/fares.ts`. */
  stopFares?: FareBook;
  /** Minibus fares: flat ones per stop, cheapest and whole-route figures. */
  gmbFares?: {
    flat?: GmbFlatFares;
    lowest?: Record<string, number>;
    full?: Record<string, number>;
    byStop?: GmbStopFares;
  };
  routes: RawRouteRow[];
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

/**
 * Minibus fares, from the same file.
 *
 * `flat` prices every stop of a route whose published table holds one number; `byStop` holds
 * validated sectional fares by TD stop id; `lowest` is the cheapest fare for the route header's
 * "from" figure; and `full` is the end-to-end fare when the route file has none. Route-level
 * values are keyed `routeId|routeSeq` — a printed number is shared between regions, the numeric
 * ids are not.
 */
export interface GmbFareBook {
  flat: GmbFlatFares;
  lowest: Record<string, number>;
  full: Record<string, number>;
  byStop: GmbStopFares;
}

let gmbFares: GmbFareBook = { flat: {}, lowest: {}, full: {}, byStop: {} };

export function stopFareBook(): FareBook {
  return fareBook;
}

export function gmbFareBook(): GmbFareBook {
  return gmbFares;
}

export interface ExpandedRouteIndex {
  routes: RouteEntry[];
  stopFares: FareBook;
  gmbFares: GmbFareBook;
}

/** Convert a validated raw route dataset without mutating the currently active app state. */
export function expandRouteIndex(raw: RawRoutes): ExpandedRouteIndex {
  return {
    routes: raw.routes.map(expandRouteRow),
    stopFares: raw.stopFares ?? {},
    gmbFares: {
      flat: raw.gmbFares?.flat ?? {},
      lowest: raw.gmbFares?.lowest ?? {},
      full: raw.gmbFares?.full ?? {},
      byStop: raw.gmbFares?.byStop ?? {},
    },
  };
}

/** Install the fare projections that correspond to the active route catalogue revision. */
export function installExpandedRouteIndex(expanded: ExpandedRouteIndex): RouteEntry[] {
  fareBook = expanded.stopFares;
  gmbFares = expanded.gmbFares;
  return expanded.routes;
}

export function installRouteIndex(raw: RawRoutes): RouteEntry[] {
  return installExpandedRouteIndex(expandRouteIndex(raw));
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

  const usable = (raw: RawRoutes | undefined | null): boolean =>
    Boolean(raw && raw.version === ROUTES_VERSION && validReferenceDataset("routes", raw));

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
      ROUTES_PATH, "error.catalogue", {}, "error.catalogueDetail",
    );
  }
  return installRouteIndex(raw);
}
