export {
  boardingFare,
  fareRuns,
  fareTableKey,
  lowestFare,
  serviceBoardingFare,
  type FareBook,
  type FareTable,
} from "./fares.js";

export { isStale, shortVersion } from "./version.js";

export { diffPatternStops, patternAtStop } from "./patterns.js";

export {
  expandRouteRow,
  unmappedRouteKeys,
  type RawRouteKey,
  type RawRouteRow,
} from "./catalogue.js";

export type {
  Arrival,
  ArrivalState,
  GmbRegion,
  Heading,
  LocalizedNames,
  Operator,
  Pin,
  RouteEntry,
  ServiceRef,
  StopInfo,
  StopRef,
} from "./types.js";

export {
  minutesUntil,
  names,
  headingOf,
  isEmptyNames,
  pinKey,
  byRouteDirection,
  serviceKey,
  sortArrivals,
  stopKey,
} from "./normalize.js";

export {
  isSpecialDeparture,
  remarkKind,
  runningServiceTypes,
  sameDepartures,
  SAME_BUS_WINDOW_MS,
  specialDepartures,
  type RemarkKind,
} from "./specials.js";

export {
  arrivalServiceType,
  arrivalServiceTypes,
  directionChoices,
  isCurrentEntry,
  dropShadowVariants,
  isSpecialVariant,
  oppositeDirection,
  routeVariants,
  variantChoices,
  variantLabel,
} from "./variants.js";

export {
  isJointGroup,
  isJointRoute,
  jointGroups,
  jointOperatorsForRoute,
  normalizeTerminus,
  operatedByRemark,
  orderedOperators,
  runnerOf,
  sameJointLine,
  terminusCompatible,
} from "./joint.js";

export {
  CLUSTER_DEFAULTS,
  clusterNearbyStops,
  dedupeStopsByProximity,
  haversineMeters,
  nearestStops,
  selectNearbyStops,
  poleCodeOf,
  stopKind,
  stopNameBase,
  type NearbyStop,
  type SelectedStop,
  type StopCluster,
  type StopKind,
} from "./geo.js";

export {
  searchRoutes,
  scoreStopName,
  searchStops,
  warmSearchIndex,
  type RouteSearchHit,
  type StopSearchHit,
} from "./search.js";

export {
  assembleRouteRows,
  type AssembledRouteRow,
  type PublishedRouteStop,
} from "./routeStops.js";

export { TRACE_HORIZON_MS, traceDeparture, type StopPredictions, type TracedStop, type TraceState } from "./timeline.js";

export {
  ctbUrls,
  parseCtbRouteStop,
  parseCtbStop,
  parseCtbStopEta,
} from "./adapters/ctb.js";
export {
  KMB_BASE,
  kmbUrls,
  parseKmbRouteEta,
  parseKmbRouteStop,
  parseKmbStops,
  parseKmbStopEta,
} from "./adapters/kmb.js";
export {
  GMB_BASE,
  gmbUrls,
  parseGmbRouteStop,
  parseGmbStop,
  parseGmbStopEta,
  type GmbRouteIdentity,
} from "./adapters/gmb.js";

/** Base URLs, in one place, so the Worker relay can allowlist exactly these. */
export const UPSTREAM_HOSTS = [
  "data.etabus.gov.hk",
  "rt.data.gov.hk",
  "data.etagmb.gov.hk",
] as const;
