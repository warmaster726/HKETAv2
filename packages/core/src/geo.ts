import { optimalPoleGroups } from "./poleGroups.js";
import { routeDirectionEvidence } from "./poleDirection.js";
import type { StopInfo } from "./types.js";

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A position fix, as far as anything here cares about it. */
export interface Fix {
  lat: number;
  lng: number;
  accuracyM: number;
}

/**
 * Is this new fix worth re-centring the board for?
 *
 * A watched position reports constantly: a phone on a table sends a fix every second or two,
 * each a metre or two either side of the last one, and every one of them would re-cluster
 * fourteen thousand stops. So a fix only counts when it says something new — the device has
 * actually moved, or the accuracy has improved enough to change the "± 18 m" the card prints.
 *
 * `moveM` defaults below the gap between two stops on the same street (a Hong Kong kerb pair is
 * 20-40 m apart), so walking to the next stop still redraws the board; standing at one does not.
 */
export function shouldRecentre(last: Fix | null, next: Fix, moveM = 12): boolean {
  if (!last) return true;
  if (haversineMeters(last, next) >= moveM) return true;
  return next.accuracyM > 0 && next.accuracyM < last.accuracyM * 0.75;
}

/**
 * The fix to remember as the place the board was last moved to, or null when this one is
 * jitter and should be ignored.
 *
 * `last` here is the *baseline*, not the previous report: the one the list was last re-centred
 * on. The difference is the whole point of a threshold. Measured against the previous report,
 * a rider walking 3 m between fixes never crosses a 12 m threshold and the board silently stops
 * following them after the first step — which is what this app used to do. Measured over a
 * distance already covered, the fifth step crosses it.
 */
export function acceptedFix(last: Fix | null, next: Fix, moveM = 12): Fix | null {
  return shouldRecentre(last, next, moveM) ? next : null;
}

export interface NearbyStop extends StopInfo {
  distanceM: number;
}

/**
 * Nearest-k stops within a radius.
 *
 * A linear scan over ~12k stops costs ~1-2 ms, which is fine for on-demand
 * geolocation updates. If we later want "search as you drag the map", swap this
 * for a flatbush index built once at load time — the signature stays the same.
 */
export function nearestStops(
  stops: readonly StopInfo[],
  point: { lat: number; lng: number },
  opts: { limit?: number; maxMeters?: number } = {},
): NearbyStop[] {
  const { limit = 5, maxMeters = 400 } = opts;
  const scored: NearbyStop[] = [];
  for (const stop of stops) {
    const distanceM = haversineMeters(point, stop);
    if (distanceM <= maxMeters) scored.push({ ...stop, distanceM });
  }
  scored.sort((a, b) => a.distanceM - b.distanceM);
  return scored.slice(0, limit);
}

/**
 * Deduplicate stops that are physically the same kerb but published by two
 * operators (KMB + CTB often share a pole). Keeps the closest of each cluster so
 * the board doesn't show "Central Ferry" three times.
 * @deprecated Proximity is not physical-pole evidence; never use this for selectable stops.
 */
export function dedupeStopsByProximity(stops: readonly NearbyStop[], withinM = 25): NearbyStop[] {
  const kept: NearbyStop[] = [];
  for (const stop of stops) {
    if (!kept.some((k) => haversineMeters(k, stop) <= withinM)) kept.push(stop);
  }
  return kept;
}

export interface SelectedStop extends StopInfo {
  distanceM: number;
}

/**
 * Choose the stops worth querying around a point.
 *
 * Two operators commonly share one kerb, and querying both is CORRECT (their ETAs
 * come from different APIs) — but we don't want three near-identical stops from the
 * SAME operator, so only the closest one per operator within `sameOperatorM` is
 * kept. Do not use `dedupeStopsByProximity` for this: it hides one operator's stop
 * behind the other's.
 * @deprecated Low-level legacy selector; UI stop scope must use clusterNearbyStops/clusterForStop.
 */
export function selectNearbyStops(
  stops: readonly StopInfo[],
  point: { lat: number; lng: number },
  opts: { maxMeters?: number; maxStops?: number; sameOperatorM?: number } = {},
): SelectedStop[] {
  const { maxMeters = 500, maxStops = 6, sameOperatorM = 30 } = opts;

  const candidates: SelectedStop[] = [];
  for (const stop of stops) {
    const distanceM = haversineMeters(point, stop);
    if (distanceM <= maxMeters) candidates.push({ ...stop, distanceM });
  }
  candidates.sort((a, b) => a.distanceM - b.distanceM);

  const accepted: SelectedStop[] = [];
  for (const candidate of candidates) {
    if (accepted.length >= maxStops) break;
    const duplicate = accepted.some(
      (a) => a.operator === candidate.operator && haversineMeters(a, candidate) <= sameOperatorM,
    );
    if (!duplicate) accepted.push(candidate);
  }
  return accepted;
}

/**
 * The name of a stop with its pole code removed.
 *
 * Operators name every pole separately ("NELSON STREET MONG KOK (MK515)",
 * "STAR FERRY, HARBOUR CITY (YT914)"), so two poles of the same stop look like two
 * different places to a plain string comparison. Stripping a trailing parenthetical or
 * dash-code leaves the name a passenger would actually say.
 */
export function stopNameBase(name: { en: string; tc: string; sc?: string | null }): string {
  return poleCodeOf(name).name
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toUpperCase();
}

/**
 * Split a stop name from the operator's pole code.
 *
 * KMB ends its names with a code — "(MK515)", "(KT512a)", "- YT914" — and the same stop
 * appears under several codes, so the code has to come off before two names can be
 * compared. Codes are a short letter prefix and two to four digits, optionally followed by
 * a lowercase variant letter; anything else in brackets is part of the name ("CENTRAL
 * (CENTRAL FERRY PIERS)", "TAI LAM TUNNEL BBI") and is left alone.
 */
export function poleCodeOf(name: { en: string; tc: string; sc?: string | null }): {
  name: string;
  code: string | null;
} {
  const raw = (name.en || name.tc || "").trim();
  const bracketed = raw.match(/^(.*?)\s*[\(（]\s*([A-Z]{1,3}\d{2,4}[a-z]?)\s*[\)）]\s*$/);
  if (bracketed) return { name: bracketed[1]!.trim(), code: bracketed[2]! };

  const dashed = raw.match(/^(.*?)\s*[-–—]\s*([A-Z]{1,3}\d{2,4}[a-z]?)\s*$/);
  if (dashed) return { name: dashed[1]!.trim(), code: dashed[2]! };

  return { name: raw, code: null };
}

/** A physical stop, which two or three operators may publish separately. */
export interface StopCluster {
  id: string;
  /** Nearest member decides the primary name and distance. */
  name: StopInfo["name"];
  lat: number;
  lng: number;
  distanceM: number;
  /** One entry per operator serving this kerb — used for display and pinning. */
  members: SelectedStop[];
  /** Every qualifying pole in this scoped group, not just its display member. */
  poles: SelectedStop[];
  operators: StopInfo["operator"][];
}

/**
 * Bus or minibus.
 *
 * Franchised buses (KMB, LWB, Citybus) and green minibuses are different worlds: they stop
 * at different kerbs, are published under different names, and a rider choosing between
 * them is making a different decision. They are never combined into one row.
 */
export type StopKind = "bus" | "minibus";

export function stopKind(
  value: { operator?: StopInfo["operator"]; operators?: StopInfo["operator"][] },
): StopKind {
  const operators = value.operators ?? (value.operator ? [value.operator] : []);
  return operators.length > 0 && operators.every((op) => op === "GMB") ? "minibus" : "bus";
}

/** Defaults, exported so callers and tests agree on one set of numbers. */
export const CLUSTER_DEFAULTS = {
  /** Maximum distance per chain link; proximity alone is never merge evidence. */
  withinM: 40,
  /** Compatible names still require direction evidence and 40 m links. */
  sameNameM: 40,
};


/* ------------------------------------------------------------------ spatial grid -- */

/**
 * A lat/lng bucket index over the stop directory.
 *
 * "Which stops are within 200 m of here" is asked once per search candidate, and answering
 * it by measuring every one of the 14k stops costs more than the search itself. A grid of
 * ~400 m cells turns it into a handful of array lookups: at most nine cells hold every stop
 * that could possibly be in range.
 *
 * Built once per stop array (the directory is immutable while loaded) and cached by identity.
 */
interface StopGrid {
  cellDeg: number;
  buckets: Map<string, StopInfo[]>;
}

const GRID_CELL_DEG = 0.004; // ≈ 445 m north–south at Hong Kong's latitude
const grids = new WeakMap<readonly StopInfo[], StopGrid>();

function cellKey(lat: number, lng: number, cellDeg: number): string {
  return `${Math.floor(lat / cellDeg)}:${Math.floor(lng / cellDeg)}`;
}

export function buildStopGrid(stops: readonly StopInfo[], cellDeg = GRID_CELL_DEG): StopGrid {
  const buckets = new Map<string, StopInfo[]>();
  for (const stop of stops) {
    const key = cellKey(stop.lat, stop.lng, cellDeg);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(stop);
    else buckets.set(key, [stop]);
  }
  return { cellDeg, buckets };
}

/** The grid for this directory, built on first use and reused after that. */
export function gridOf(stops: readonly StopInfo[]): StopGrid {
  const cached = grids.get(stops);
  if (cached) return cached;
  const grid = buildStopGrid(stops);
  grids.set(stops, grid);
  return grid;
}

/**
 * Every stop in the cells that could hold something within `meters` of `point`.
 *
 * Deliberately a superset — callers still measure exact distances. The point is to never
 * measure 14,000 of them to find the twelve that are close.
 */
export function stopsWithin(
  grid: StopGrid,
  point: { lat: number; lng: number },
  meters: number,
): StopInfo[] {
  const dLat = meters / 111_320;
  const cosLat = Math.max(0.2, Math.cos((point.lat * Math.PI) / 180));
  const dLng = meters / (111_320 * cosLat);

  const minLat = Math.floor((point.lat - dLat) / grid.cellDeg);
  const maxLat = Math.floor((point.lat + dLat) / grid.cellDeg);
  const minLng = Math.floor((point.lng - dLng) / grid.cellDeg);
  const maxLng = Math.floor((point.lng + dLng) / grid.cellDeg);

  const out: StopInfo[] = [];
  for (let latCell = minLat; latCell <= maxLat; latCell += 1) {
    for (let lngCell = minLng; lngCell <= maxLng; lngCell += 1) {
      const bucket = grid.buckets.get(`${latCell}:${lngCell}`);
      if (bucket) out.push(...bucket);
    }
  }
  return out;
}

/**
 * Canonical, connected-chain stop groups, shared by nearby, search and navigation.
 * Operators remain separate without explicit physical-pole evidence. Same-operator groups
 * need compatible names and positive direction evidence, except confirmed terminal platforms.
 * Each group needs a connected chain of links within 40 m. All pairs still need compatible
 * non-distance evidence; the overall span has no separate distance cap.
 */
export function clusterNearbyStops(
  stops: readonly StopInfo[],
  point: { lat: number; lng: number },
  opts: {
    maxMeters?: number;
    withinM?: number;
    maxClusters?: number;
    maxPoles?: number;
    /** Optional tighter link radius; neither setting may exceed the hard 40 m limit. */
    sameNameM?: number;
    /**
     * A pre-narrowed set of stops to consider (see `stopsWithin`). Optional: without it the
     * whole directory is measured, which is right for the nearby list but far too expensive
     * to repeat once per search candidate.
     */
    pool?: readonly StopInfo[];
  } = {},
): StopCluster[] {
  const { maxMeters = 500, maxClusters = 8, maxPoles = 12 } = opts;
  const radius = Math.min(CLUSTER_DEFAULTS.withinM, opts.withinM ?? CLUSTER_DEFAULTS.withinM, opts.sameNameM ?? CLUSTER_DEFAULTS.sameNameM);
  const canonical = canonicalPoleGroups(stops, radius, maxPoles);
  const groups = opts.pool
    ? [...new Set(opts.pool.map(stop => canonical.byKey.get(`${stop.operator}:${stop.stopId}`)).filter((group): group is StopInfo[] => Boolean(group)))]
    : canonical.groups;
  return groups.map(group => projectCluster(group, point))
    .filter(cluster => cluster.distanceM <= maxMeters)
    .sort((a,b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id))
    .slice(0,maxClusters);
}

interface CanonicalPoleGroups { groups: StopInfo[][]; byKey: Map<string, StopInfo[]> }
const poleGroupsCache = new WeakMap<readonly StopInfo[], Map<string, CanonicalPoleGroups>>();

/** Fill missing headings from a uniquely directed, aligned local pole layout.
 * This is one pass over ORIGINAL evidence, never propagation through inferred headings.
 * Clones retain provenance; neither the source directory nor its published bearings change.
 */
function withAlignedNeighbourHeadings(stops: readonly StopInfo[], radius: number): readonly StopInfo[] {
  const grid=gridOf(stops);
  const key=(stop:StopInfo)=>`${stop.operator}:${stop.stopId}`;
  const bearing=(a:StopInfo,b:StopInfo):number=>{
    const delta=toRad(b.lng-a.lng),one=toRad(a.lat),two=toRad(b.lat);
    return (Math.atan2(Math.sin(delta)*Math.cos(two),Math.cos(one)*Math.sin(two)-Math.sin(one)*Math.cos(two)*Math.cos(delta))*180/Math.PI+360)%360;
  };
  const mean=(angles:readonly number[]):number=>(Math.atan2(
    angles.reduce((sum,a)=>sum+Math.sin(toRad(a)),0),
    angles.reduce((sum,a)=>sum+Math.cos(toRad(a)),0),
  )*180/Math.PI+360)%360;
  const aligned=(layout:readonly StopInfo[],heading:number):boolean=>layout.every((a,i)=>layout.slice(i+1).every(b=>{
    // Coincident/near-coincident coordinates cannot supply independent geometric support.
    if(haversineMeters(a,b)<1)return false;
    const axis=bearing(a,b);
    return Math.min(headingDifference(axis,heading),headingDifference(axis,(heading+180)%360))<=35;
  }));
  const notOpposing=(a:StopInfo,b:StopInfo):boolean=>{
    const evidence=routeDirectionEvidence(a,b);
    return evidence!=='opposite'&&evidence!=='conflict';
  };
  return stops.map(stop=>{
    if(knownBoardingHeading(stop)!==undefined)return stop;
    const anchors=stopsWithin(grid,stop,radius).filter(other=>key(other)!==key(stop)
      &&other.operator===stop.operator&&stopKind(other)===stopKind(stop)
      &&compatibleStopNames(stop,other)&&knownBoardingHeading(other)!==undefined
      &&haversineMeters(stop,other)<=radius&&notOpposing(stop,other))
      .sort((a,b)=>key(a).localeCompare(key(b)));
    const supporters=new Set<StopInfo>();
    for(let i=0;i<anchors.length;i++)for(let j=i+1;j<anchors.length;j++) {
      const a=anchors[i]!,b=anchors[j]!,one=knownBoardingHeading(a)!,two=knownBoardingHeading(b)!;
      if(headingDifference(one,two)>35||!compatibleStopNames(a,b)||!notOpposing(a,b))continue;
      if(aligned([stop,a,b],mean([one,two]))) {supporters.add(a);supporters.add(b);}
    }
    const support=[...supporters].sort((a,b)=>key(a).localeCompare(key(b)));
    if(support.length<2)return stop;
    // Multiple plausible layouts with disagreeing directions are not resolved by majority vote.
    if(!support.every((a,i)=>support.slice(i+1).every(b=>
      headingDifference(knownBoardingHeading(a)!,knownBoardingHeading(b)!)<=35
      &&compatibleStopNames(a,b)&&notOpposing(a,b))))return stop;
    const heading=mean(support.map(anchor=>knownBoardingHeading(anchor)!));
    if(!aligned([stop,...support],heading))return stop;
    return {...stop,pole:{...stop.pole,inferredHeading:{heading,supportingPoles:support.map(key)}}};
  });
}

/** Partition the immutable directory once, not a different subset around each search hit.
 * Otherwise a long chain changes its partition when the first pole falls outside a window.
 * Optimize each connected compatibility component independently: largest valid cluster first,
 * then next-largest clusters and total within-group distances. Incompatible poles cannot veto others.
 */
function canonicalPoleGroups(stops: readonly StopInfo[], radius: number, maxPoles: number): CanonicalPoleGroups {
  const settings = `${radius}:${maxPoles}`;
  let cache = poleGroupsCache.get(stops);
  if (!cache) { cache = new Map(); poleGroupsCache.set(stops, cache); }
  const cached = cache.get(settings);
  if (cached) return cached;
  const groups: StopInfo[][] = [], byKey = new Map<string, StopInfo[]>();
  const resolved = withAlignedNeighbourHeadings(stops, radius);
  const grid = gridOf(resolved);
  const sorted = [...resolved].sort((a,b) => `${a.operator}:${a.stopId}`.localeCompare(`${b.operator}:${b.stopId}`));
  const indices = new Map(sorted.map((stop,i) => [`${stop.operator}:${stop.stopId}`,i]));
  const adjacent = sorted.map(() => new Set<number>());
  for (let i=0;i<sorted.length;i++) {
    const stop = sorted[i]!;
    for (const neighbor of stopsWithin(grid,stop,radius)) {
      const j = indices.get(`${neighbor.operator}:${neighbor.stopId}`);
      if (j === undefined || j <= i) continue;
      if (haversineMeters(stop,neighbor) <= radius && canMergePoles(stop,neighbor)) {
        adjacent[i]!.add(j); adjacent[j]!.add(i);
      }
    }
  }
  const seen = new Set<number>();
  for (let i=0;i<sorted.length;i++) {
    if (seen.has(i)) continue;
    const component = [i]; seen.add(i);
    for (let next=0;next<component.length;next++) {
      for (const neighbor of adjacent[component[next]!]!) if (!seen.has(neighbor)) {
        seen.add(neighbor); component.push(neighbor);
      }
    }
    component.sort((a,b) => a-b);
    const local = new Map(component.map((global,index) => [global,index]));
    const compatible = component.map((index,i) => new Set(component.flatMap((other,j) =>
      i !== j && compatiblePoleEvidence(sorted[index]!,sorted[other]!) ? [j] : [])));
    const partition = component.length === 1 ? [[sorted[i]!]] : optimalPoleGroups(
      component.map(index => sorted[index]!),compatible,
      maxPoles,haversineMeters,
      component.map(index => new Set([...adjacent[index]!].map(neighbor => local.get(neighbor)!))),
    );
    for (const group of partition) {
      groups.push(group);
      for (const stop of group) byKey.set(`${stop.operator}:${stop.stopId}`,group);
    }
  }
  const result = { groups, byKey };
  cache.set(settings,result);
  return result;
}

function projectCluster(group: readonly StopInfo[], point: {lat:number;lng:number}): StopCluster {
  const poles = group.map(stop => ({...stop,distanceM:haversineMeters(point,stop)}))
    .sort((a,b) => a.distanceM - b.distanceM || a.stopId.localeCompare(b.stopId));
  const nearest = poles[0]!;
  const members = poles.filter((pole,index,list) => list.findIndex(p=>p.operator===pole.operator)===index);
  return {id:`${group[0]!.operator}:${group[0]!.stopId}`,name:nearest.name,lat:nearest.lat,lng:nearest.lng,
    distanceM:nearest.distanceM,poles,members,operators:members.map(p=>p.operator)};
}

/** A name is supporting evidence, never a reason to cross a road or extend the radius. */
export function compatibleStopNames(a: StopInfo,b: StopInfo): boolean {
  const normalize=(value:string|null|undefined)=>(value??"").replace(/\s*[（(][A-Z]{1,4}\d{2,4}[)）]\s*$/i, "").replace(/\bBBI\b/gi,"Bus Bus Interchange").toUpperCase().replace(/[\s\p{P}]+/gu,"");
  for(const lang of ["en","tc","sc"] as const) {
    const x=normalize(a.name[lang]);const y=normalize(b.name[lang]);
    if(x && y && x===y)return true;
    // Operator names often append a street after a comma. The named stop must match in full.
    const ax=normalize((a.name[lang]??"").split(/[,，]/)[0]);
    const by=normalize((b.name[lang]??"").split(/[,，]/)[0]);
    if(ax && by && ax===by)return true;
  }
  return false;
}

export function headingDifference(a: number, b: number): number {
  return Math.abs(((a-b+540)%360)-180);
}

/** Original evidence only: inferred headings must never become inference anchors. */
export function knownBoardingHeading(stop: StopInfo): number | undefined {
  const explicit = stop.name.en.match(/\b(north|south|east|west)[ -]?bound\b/i)?.[1]?.toLowerCase();
  if (explicit) return {north:0,east:90,south:180,west:270}[explicit];
  const chinese = `${stop.name.tc} ${stop.name.sc ?? ""}`.match(/[北南東东西]行/)?.[0];
  if (chinese) return {北行:0,南行:180,東行:90,东行:90,西行:270}[chinese];
  return stop.pole?.heading;
}

/** Prefer original evidence; the aligned-neighbour fallback only fills a missing heading. */
export function boardingHeading(stop: StopInfo): number | undefined {
  return knownBoardingHeading(stop) ?? stop.pole?.inferredHeading?.heading;
}

/** Shared published routes first; compass/bearing evidence only when routes are inconclusive. */
export function sameBoardingDirection(a: StopInfo, b: StopInfo): boolean {
  const routes = routeDirectionEvidence(a,b);
  if (routes !== 'unknown') return routes === 'same';
  const one = boardingHeading(a), two = boardingHeading(b);
  return one !== undefined && two !== undefined && headingDifference(one,two) <= 35;
}

/** A valid direct chain link; it does not impose the same distance on distant endpoints. */
export function canMergePoles(a: StopInfo, b: StopInfo): boolean {
  return haversineMeters(a,b) <= CLUSTER_DEFAULTS.withinM && compatiblePoleEvidence(a,b);
}

/** Non-distance rules apply to EVERY pair, including distant endpoints of a valid chain. */
export function compatiblePoleEvidence(a: StopInfo, b: StopInfo): boolean {
  if (stopKind(a)!==stopKind(b)) return false;
  if (a.operator===b.operator && a.stopId===b.stopId) return true;
  const shared=Boolean(a.pole?.sharedPoleId && a.pole.sharedPoleId===b.pole?.sharedPoleId);
  if (a.operator!==b.operator && !shared) return false;
  if (shared) {
    const routes = routeDirectionEvidence(a,b);
    if (a.operator===b.operator && a.pole?.terminal && b.pole?.terminal) return true;
    if (routes === 'opposite' || routes === 'conflict') return false;
    if (routes === 'same') return true;
    const one = boardingHeading(a), two = boardingHeading(b);
    if (one!==undefined && two!==undefined &&
        headingDifference(one,two)>35 && !(a.operator===b.operator && a.pole?.terminal && b.pole?.terminal)) return false;
    return true;
  }
  if (!compatibleStopNames(a,b)) return false;
  if (a.pole?.terminal && b.pole?.terminal) return true;
  return sameBoardingDirection(a,b);
}

/** Find the requested operator's own cluster, not an arbitrary co-located operator's row. */
export function clusterForStop(stops: readonly StopInfo[], stop: StopInfo): StopCluster | null {
  const group = canonicalPoleGroups(stops,CLUSTER_DEFAULTS.withinM,12).byKey.get(`${stop.operator}:${stop.stopId}`);
  return group ? projectCluster(group,stop) : null;
}
