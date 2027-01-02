export { routeDisplayOperator, stopDisplayOperators } from "./operators.js";
export {
  MAX_REFERENCE_DATASET_BYTES,
  MAX_REFERENCE_MANIFEST_BYTES,
  MAX_REFERENCE_SNAPSHOT_BYTES,
  REFERENCE_DATASET_NAMES,
  REFERENCE_SCHEMA_VERSIONS,
  referenceRevisionMaterial,
  type ReferenceDatasetName,
} from "./referenceSnapshot.js";
export {
  defaultReferenceRelationships,
  installReferenceRelationships,
  resetReferenceRelationships,
  runtimeReferenceTables,
  type JointBoundPair,
  type JointJourneyPair,
  type JointJourneyPairTable,
  type ReferenceRelationshipsDataset,
  type RuntimeReferenceTables,
} from "./referenceData.js";
export {
  boardingFare,
  boardingFareStatus,
  fareRuns,
  fareTableKey,
  lowestFare,
  serviceBoardingFare,
  serviceFareAtStop,
  type LineFare,
  type FareBook,
  type BoardingFareStatus,
  type FareTable,
} from "./fares.js";

export { isStale, shortVersion } from "./version.js";

/**
 * Which day's price applies.
 *
 * New Lantao Bus charges a `fareHoliday` on Sundays and public holidays, so a fare question is
 * only answerable with the date in hand. `isHolidayFareDay` is the government calendar's answer,
 * kept in `@hkbus/domain` beside the fares that use it.
 */
export { hongKongDay, isHolidayFareDay, isPublicHoliday } from "@hkbus/domain";

export { diffPatternStops, patternAtStop } from "./patterns.js";
export {
  evaluateKmbScheduleEvidence,
  type KmbScheduleEvidenceEvaluation,
  type KmbScheduleEvidenceFit,
} from "./kmbScheduleEvidence.js";
export {
  findKmbRuntimeUnresolvedDuplicates,
  kmbGtfsOverlapTargets,
  type KmbGtfsOverlapTargets,
  type KmbRuntimeUnresolvedDuplicate,
} from "./kmbRuntimeDuplicates.js";
export {
  ctbRuntimeDuplicateTargets,
  findCtbRuntimeUnresolvedDuplicates,
  type CtbRuntimeCoverageLimit,
  type CtbRuntimeDuplicateTargets,
  type CtbRuntimeObservedCall,
  type CtbRuntimeQueryTarget,
  type CtbRuntimeUnresolvedDuplicate,
} from "./ctbRuntimeDuplicates.js";

export {
  expandRouteRow,
  unmappedRouteKeys,
  type RawRouteKey,
  type RawRouteRow,
} from "./catalogue.js";

export type {
  Arrival,
  ArrivalState,
  GtfsHeadwayWindow,
  GtfsPatternSchedule,
  GtfsScheduledStopTime,
  GtfsScheduledTrip,
  GtfsServiceCalendar,
  GtfsStopTimeWindow,
  KmbScheduleEvidenceEntry,
  KmbScheduleEvidenceProfile,
  KmbScheduleStatus,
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

export { appendPin, movePin, orderPins } from "./pins.js";

export {
  arrivalState,
  minutesUntil,
  upcomingOnly,
  DEPARTURE_GRACE_MS,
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
  specialWords,
  type RemarkKind,
} from "./specials.js";

export {
  arrivalServiceType,
  arrivalServiceTypes,
  directionChoices,
  isCurrentEntry,
  dropShadowVariants,
  alternateIndex,
  patternSeqIndex,
  patternKey,
  uniqueStopsOf,
  entryKey,
  entriesOfBound,
  isSpecialVariant,
  isStandardVariant,
  oppositeDirection,
  patternNote,
  routeVariants,
  variantChoices,
  variantLabel,
  variantKind,
  type VariantKind,
  type StopAlternate,
} from "./variants.js";

export {
  gmbFareKey,
  gmbFlatFare,
  gmbFullFare,
  type GmbFlatFares,
  type GmbFullFares,
} from "./gmbFares.js";
export {
  gmbStopFare,
  gmbStopFareKey,
  type GmbStopFareTable,
  type GmbStopFares,
} from "./gmbStopFares.js";
export {
  queryGmbOdFare,
  type GmbOdEndpoint,
  type GmbOdFareBook,
  type GmbOdFareRequest,
  type GmbOdFareResult,
  type GmbOdFareTable,
} from "./gmbOdFares.js";

export * from "./planner/index.js";

export {
  LANGUAGES,
  MESSAGES,
  pickName,
  translate,
  type Lang,
  type MessageKey,
  type Translate,
} from "./i18n.js";

export {
  isJointGroup,
  isJointRoute,
  jointGroups,
  cycleOperator,
  jointOperatorsForRoute,
  jointOperatorsOf,
  jointPartnerBound,
  normalizeTerminus,
  operatedByRemark,
  orderedOperators,
  runnerOf,
  sameJointLine,
  terminusCompatible,
} from "./joint.js";

export {
  CLUSTER_DEFAULTS,
  acceptedFix,
  clusterNearbyStops,
  dedupeStopsByProximity,
  haversineMeters,
  nearestStops,
  selectNearbyStops,
  shouldRecentre,
  poleCodeOf,
  stopKind,
  stopNameBase,
  type Fix,
  type NearbyStop,
  type SelectedStop,
  type StopCluster,
  type StopKind,
} from "./geo.js";

export {
  codeMatchList,
  parseRouteQuery,
  searchRoutes,
  scoreStopName,
  searchStops,
  warmSearchIndex,
  type ParsedRouteQuery,
  type RouteSearchHit,
  type RouteSearchOptions,
  type StopSearchHit,
} from "./search.js";

export {
  assembleRouteRows,
  callAtStop,
  routeRowKey,
  type AssembledRouteRow,
  type PublishedRouteStop,
} from "./routeStops.js";

export {
  TRACE_HORIZON_MS,
  traceDeparture,
  type StopPredictions,
  type TracedStop,
  type TraceState,
} from "./timeline.js";
export {
  CHAIN_CARRY_MS,
  SNAP_BUDGET_MS,
  followDepartureBestEffort,
  refreshDepartureTime,
  type BestEffortOptions,
  type FollowMemory,
  type FollowSession,
  type FollowedStop,
} from "./bestEffortTimeline.js";

export { ctbUrls, parseCtbRouteStop, parseCtbStop, parseCtbStopEta } from "./adapters/ctb.js";
export {
  NLB_BASE,
  nlbUrls,
  parseNlbRouteStops,
  parseNlbStopEta,
  type NlbJourney,
} from "./adapters/nlb.js";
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

/**
 * The relay contract: allowlisted hosts, limits, query parsing and the fan-out pool.
 *
 * It lives in its own module because the Worker and the dev middleware both import it
 * directly rather than through this barrel — a barrel would drag the rest of the adapters
 * into both.
 */
export {
  CTB_BATCH_CONCURRENCY,
  CTB_BATCH_DEADLINE_MS,
  CTB_MAX_ROUTES,
  EDGE_TTL_SECONDS,
  RELAY_MAX_BODY_BYTES,
  RELAY_MAX_URL_LENGTH,
  UPSTREAM_HOSTS,
  UPSTREAM_TIMEOUT_MS,
  ctbEtaUrl,
  ctbStopEtaCacheUrl,
  ctbStopEtaQuery,
  isRelayableContentType,
  pool,
  relayTarget,
  type CtbQueryError,
  type CtbStopEtaQuery,
  type RelayTarget,
  type RelayTargetError,
} from "./relay.js";

export { countryName, regionDecision, REGION_ALLOWLIST, type RegionDecision } from "./region.js";

export {
  axesOf,
  axisOf,
  agreementBetween,
  agreementCounts,
  companiesOf,
  entriesOf,
  entryOf,
  jointHasTwin,
  jointLedger,
  jointSameJourney,
  realisationKey,
  type Agreement,
  type JointAxis,
  type JointEntry,
  type JointJourney,
  type JointLedger,
  type JointLedgerOptions,
  type JointPlace,
  type JointRealisation,
  type StopLookup,
  type StopPosition,
} from "./jointLedger.js";

export { isHongKongHoliday } from "./calendar.js";

export { fareTableForDate } from "./fares.js";

export { nextOperatorDepartures } from "./joint.js";

export {
  compatiblePoleEvidence,
  canMergePoles,
  compatibleGroupingNames,
  compatibleStopNames,
  sameBoardingDirection,
  headingDifference,
  clusterForStop,
} from "./geo.js";
export { buildPoleEvidence, jointBoardingKey, type PoleJourney } from "./poleEvidence.js";
export { stopPoleQueries, type StopPoleQuery } from "./stopScope.js";

export { routeDirectionEvidence, type RouteDirectionEvidence } from "./poleDirection.js";

export {
  entriesAtCall,
  resolveDeparture,
  type DepartureResolution,
  type FollowedDepartureContext,
  type GtfsDepartureEvidence,
  type KmbDepartureEvidence,
} from "./departureResolution.js";
export {
  evaluateGtfsSchedule,
  evaluateGtfsScheduleEvidence,
  type GtfsScheduleEvidenceBasis,
  type GtfsScheduleEvaluation,
  type GtfsScheduleFit,
  type GtfsScheduleObservation,
} from "./gtfsSchedule.js";

export { nativeJourneyEntries } from "./departureResolution.js";

export {
  TD_FEED_REVISION_FILE,
  TD_HEADWAY_GTFS_BASE,
  MIN_DISPATCH_INTERVAL_MS,
  decideFeedRevision,
  dispatchAllowed,
  emptyFeedWatchState,
  feedRevisionUrl,
  parseFeedRevisionDate,
  parseFeedWatchState,
  type FeedRevisionDecision,
  type FeedRevisionOutcome,
  type FeedWatchState,
} from "./feedRevision.js";
