import { samePlace } from "@hkbus/domain";
import { entryKey } from "./variants.js";
import { jointBoardingKey } from "./poleEvidence.js";
import { evaluateGtfsScheduleEvidence } from "./gtfsSchedule.js";
import { evaluateKmbScheduleEvidence } from "./kmbScheduleEvidence.js";
import type { Arrival, RouteEntry, ServiceRef } from "./types.js";

/** Resolve a native call against published order, including every occurrence of a stop ID. */
export function entriesAtCall(
  entries: readonly RouteEntry[],
  stopId: string,
  seq: number | null,
): RouteEntry[] {
  return entries.filter((entry) => {
    if (entry.stops?.length)
      return seq !== null ? entry.stops[seq - 1] === stopId : entry.stops.includes(stopId);
    if (entry.endCall?.[2] && seq !== null) {
      if (seq > entry.endCall[2]) return false;
      if (seq === entry.endCall[2]) return entry.endCall[0] === stopId;
      if (entry.endCall[0] === stopId && !entry.endCall[1]) return false;
    }
    return true; // Missing call order cannot disprove a pattern.
  });
}

export interface GtfsDepartureEvidence {
  source: "td-gtfs";
  status: "supported" | "outside-window" | "mixed";
  /** How precise the published time evidence is at this call. */
  basis: "origin-window" | "terminal-window" | "stop-window" | "route-envelope";
  /** Candidate patterns inside an applicable origin, terminal, stop-time window or route envelope. */
  supported: RouteEntry[];
  /** Candidate patterns outside the applicable published window/envelope. */
  outsideWindow: RouteEntry[];
  /** KMB duplicate-event candidates omitted from comparison because they have no eligible GTFS profile. */
  unmapped: RouteEntry[];
  /** A unique supported same-operator pattern may be selected from a complete eligible comparison. */
  recommended: RouteEntry | null;
  /** Total native candidates, including KMB candidates omitted from comparison. */
  candidateCount: number;
  /** Candidates with a determinate GTFS fit (`supported` or `outside-window`). */
  evaluatedCount: number;
}

export interface KmbDepartureEvidence {
  source: "kmb-getschedule";
  status: "supported" | "mixed";
  basis: "origin-window";
  supported: RouteEntry[];
  excludedByGtfs: RouteEntry[];
  unresolved: RouteEntry[];
  recommended: RouteEntry | null;
  candidateCount: number;
  evaluatedCount: number;
}

export interface FollowedDepartureContext {
  /** App-local token minted only for a confirmed departure at its pattern's first call. */
  departureInstanceId: string;
  /** Exact native pattern selected at the first call. */
  entry: RouteEntry;
  /** Native stop and route-call sequence for this matched downstream prediction. */
  stop: { operator: string; stopId: string };
  seq: number;
  /** One-based position in the exact pattern's own call list. */
  callOrdinal: number;
  /** Published ETA timestamp matched by the route-follow session. */
  atMs: number;
}

export interface DepartureResolution {
  status: "resolved" | "ambiguous" | "unknown";
  candidates: RouteEntry[];
  /** Same-number native journeys, for consistent pattern labels. */
  siblings: RouteEntry[];
  /** The selected journey only when official native identity evidence is unique. */
  entry: RouteEntry | null;
  /** A unique source-backed match; local-follow means the exact event matched an origin-confirmed follow session. */
  resolutionSource?: "native" | "td-gtfs" | "kmb-getschedule" | "local-follow";
  /** Present when this exact observation was linked to an origin-confirmed local follow session. */
  departureInstanceId?: string;
  arrivalOnly: boolean;
  /** Supporting official GTFS evidence; it never erases the original native candidates. */
  gtfsEvidence?: GtfsDepartureEvidence;
  /** KMB gap support, with record-backed non-matches retained as unresolved evidence. */
  kmbScheduleEvidence?: KmbDepartureEvidence;
}

interface CatalogueIndex {
  native: Map<string, RouteEntry[]>;
  siblings: Map<string, RouteEntry[]>;
}
const indexes = new WeakMap<readonly RouteEntry[], CatalogueIndex>();
function nativeKey(service: ServiceRef): string {
  switch (service.kind) {
    case "kmb":
      return `KMB:${service.route}:${service.direction}:${service.serviceType}`;
    case "ctb":
      return `CTB:${service.route}:${service.direction}`;
    case "nlb":
      return `NLB:${service.routeId}`;
    case "gmb":
      return `GMB:${service.routeId}:${service.routeSeq}`;
  }
}
function followedEntryFor(
  candidates: readonly RouteEntry[],
  observationsByEntry: ReadonlyMap<RouteEntry, readonly Arrival[]>,
  context: FollowedDepartureContext | undefined,
): RouteEntry | null {
  if (
    !context?.departureInstanceId ||
    !Number.isInteger(context.seq) ||
    context.seq <= 0 ||
    !Number.isInteger(context.callOrdinal) ||
    context.callOrdinal <= 0 ||
    !Number.isFinite(context.atMs)
  )
    return null;
  const target = candidates.find((entry) => entryKey(entry) === entryKey(context.entry));
  if (!target) return null;
  const namespace = (operator: string) => (operator === "LWB" ? "KMB" : operator);
  if (target.stops?.length && target.stops[context.callOrdinal - 1] !== context.stop.stopId)
    return null;
  const linked = (observationsByEntry.get(target) ?? []).some(
    (observation) =>
      nativeMatch(target, observation.service) &&
      namespace(observation.stop.operator) === namespace(context.stop.operator) &&
      observation.stop.stopId === context.stop.stopId &&
      (target.stops?.length ? true : observation.seq === context.seq) &&
      observation.etaIso !== null &&
      Date.parse(observation.etaIso) === context.atMs,
  );
  return linked ? target : null;
}

function siblingKey(service: ServiceRef): string {
  return service.kind === "gmb"
    ? `GMB:${service.routeId}`
    : `${service.operator === "LWB" ? "KMB" : service.operator}:${service.route}:${service.direction}`;
}

/** Canonical line identity for deciding whether observations may share a pattern resolution. */
function resolutionLineKey(service: ServiceRef): string {
  const joint = jointBoardingKey(service);
  if (joint) return `joint:${joint}`;
  switch (service.kind) {
    case "kmb":
      return `${service.operator}:${service.route}:${service.direction}`;
    case "ctb":
      return `CTB:${service.route}:${service.direction}`;
    case "nlb":
      return `NLB:${service.routeId}`;
    case "gmb":
      return `GMB:${service.routeId}:${service.routeSeq}`;
  }
}

function indexFor(catalogue: readonly RouteEntry[]): CatalogueIndex {
  const cached = indexes.get(catalogue);
  if (cached) return cached;
  const index: CatalogueIndex = { native: new Map(), siblings: new Map() };
  for (const entry of catalogue) {
    const op = entry.operator === "LWB" ? "KMB" : entry.operator;
    const base = `${op}:${entry.code}:${entry.direction}`;
    const key =
      op === "GMB"
        ? `GMB:${entry.routeId}:${entry.routeSeq}`
        : op === "NLB"
          ? `NLB:${entry.routeId}`
          : op === "KMB"
            ? `${base}:${entry.serviceType ?? 1}`
            : base;
    const siblings = op === "GMB" ? `GMB:${entry.routeId}` : base;
    index.native.set(key, [...(index.native.get(key) ?? []), entry]);
    index.siblings.set(siblings, [...(index.siblings.get(siblings) ?? []), entry]);
  }
  indexes.set(catalogue, index);
  return index;
}

function nativeMatch(entry: RouteEntry, service: ServiceRef): boolean {
  const operator = service.operator === "LWB" ? "KMB" : service.operator;
  if ((entry.operator === "LWB" ? "KMB" : entry.operator) !== operator) return false;
  switch (service.kind) {
    case "kmb":
      return (
        entry.code === service.route &&
        entry.direction === service.direction &&
        (entry.serviceType ?? 1) === service.serviceType
      );
    case "ctb":
      return entry.code === service.route && entry.direction === service.direction;
    case "nlb":
      return (
        entry.code === service.route &&
        entry.direction === service.direction &&
        entry.routeId === service.routeId
      );
    case "gmb":
      return entry.routeId === service.routeId && entry.routeSeq === service.routeSeq;
  }
}
/** Published native advertisements, before resolving any particular stop occurrence. */
export function nativeJourneyEntries(
  service: ServiceRef,
  catalogue: readonly RouteEntry[],
): RouteEntry[] {
  return (indexFor(catalogue).native.get(nativeKey(service)) ?? []).filter((entry) =>
    nativeMatch(entry, service),
  );
}

function finalCall(entry: RouteEntry, arrival: Arrival): boolean {
  const id = arrival.stop.stopId;
  const seq = arrival.seq;
  if (entry.stops?.length)
    return seq !== null
      ? seq === entry.stops.length && entry.stops[seq - 1] === id
      : entry.stops.at(-1) === id && !entry.stops.slice(0, -1).includes(id);
  const end = entry.endCall;
  return Boolean(
    end && end[0] === id && (seq !== null && end[2] !== undefined ? seq === end[2] : !end[1]),
  );
}

/** A stop-key fallback is safe only when the sequence is plausible and the route proves one call. */
function hasUniqueCall(entry: RouteEntry, stopId: string, seq: number): boolean {
  if (entry.stops?.length)
    return seq <= entry.stops.length && entry.stops.filter((id) => id === stopId).length === 1;
  // Compact entries expose only the terminal and whether its ID repeats at the origin.
  const end = entry.endCall;
  return Boolean(end && end[0] === stopId && !end[1] && end[2] !== undefined && seq <= end[2]);
}

/**
 * Whether a KMB candidate has a schedule record available to compare. A missing record is not
 * negative evidence: it is omitted from the relevant schedule comparison, while the native
 * candidate remains in the resolver's full candidate list. A getschedule profile that misses
 * the observed event is still a record and remains unresolved at Step 9.
 */
function hasScheduleEvidenceRecord(entry: RouteEntry): boolean {
  return (
    entry.operator !== "KMB" ||
    Boolean(entry.gtfsSchedules?.length || entry.gtfsSchedule || entry.kmbScheduleEvidence)
  );
}

function isKmbDuplicateServiceTypeSet(observations: readonly Arrival[]): boolean {
  if (observations.length < 2) return false;
  const first = observations[0]!;
  if (
    first.service.kind !== "kmb" ||
    first.service.operator !== "KMB" ||
    (first.state !== "live" && first.state !== "scheduled") ||
    !first.etaIso ||
    first.stop.operator !== "KMB"
  )
    return false;
  const types = new Set<number>();
  for (const observation of observations) {
    const service = observation.service;
    if (
      service.kind !== "kmb" ||
      service.operator !== "KMB" ||
      service.route !== first.service.route ||
      service.direction !== first.service.direction ||
      (observation.state !== "live" && observation.state !== "scheduled") ||
      observation.state !== first.state ||
      observation.etaIso !== first.etaIso ||
      observation.stop.operator !== first.stop.operator ||
      observation.stop.stopId !== first.stop.stopId
    )
      return false;
    types.add(service.serviceType);
  }
  return types.size > 1;
}

function gtfsEvidenceOf(
  candidates: readonly RouteEntry[],
  observations: ReadonlyMap<RouteEntry, readonly Arrival[]>,
  allowResolution: boolean,
  excludeUnmapped: boolean,
): GtfsDepartureEvidence | undefined {
  const scored = candidates.map((entry) => {
    const rows = observations.get(entry) ?? [];
    const schedules = entry.gtfsSchedules?.length
      ? entry.gtfsSchedules
      : entry.gtfsSchedule
        ? [entry.gtfsSchedule]
        : [];
    if (excludeUnmapped && entry.operator === "KMB" && schedules.length === 0) {
      return { entry, fit: "unmapped" as const, evaluations: [] };
    }
    const perObservation = rows.map((observation) => {
      const evaluations = schedules.map((schedule) =>
        evaluateGtfsScheduleEvidence(schedule, observation),
      );
      const fit = evaluations.some((evaluation) => evaluation.fit === "supported")
        ? "supported"
        : evaluations.length > 0 &&
            evaluations.every((evaluation) => evaluation.fit === "outside-window")
          ? "outside-window"
          : "not-applicable";
      return { fit, evaluations };
    });
    const fit =
      perObservation.length > 0 && perObservation.every((row) => row.fit === "supported")
        ? "supported"
        : perObservation.length > 0 && perObservation.every((row) => row.fit === "outside-window")
          ? "outside-window"
          : "not-applicable";
    return { entry, fit, evaluations: perObservation.flatMap((row) => row.evaluations) };
  });
  const evaluated = scored.filter((row) => row.fit === "supported" || row.fit === "outside-window");
  if (!evaluated.length) return undefined;

  const supported = scored.filter((row) => row.fit === "supported").map((row) => row.entry);
  const outsideWindow = scored
    .filter((row) => row.fit === "outside-window")
    .map((row) => row.entry);
  const unmapped = scored.filter((row) => row.fit === "unmapped").map((row) => row.entry);
  const complete = scored.every((row) => row.fit !== "not-applicable");
  const recommended =
    allowResolution &&
    complete &&
    supported.length === 1 &&
    outsideWindow.length === evaluated.length - 1
      ? supported[0]!
      : null;
  const status: GtfsDepartureEvidence["status"] = scored.every(
    (row) => row.fit === "outside-window",
  )
    ? "outside-window"
    : scored.every((row) => row.fit === "supported")
      ? "supported"
      : "mixed";
  const bases = scored.flatMap((row) => row.evaluations.map((evaluation) => evaluation.basis));
  const basis: GtfsDepartureEvidence["basis"] = bases.includes("route-envelope")
    ? "route-envelope"
    : bases.includes("stop-window")
      ? "stop-window"
      : bases.includes("terminal-window")
        ? "terminal-window"
        : "origin-window";

  return {
    source: "td-gtfs",
    status,
    basis,
    supported,
    outsideWindow,
    unmapped,
    recommended,
    candidateCount: scored.length,
    evaluatedCount: evaluated.length,
  };
}

/**
 * KMB gaps can add positive support. For an exact duplicated KMB service-type event, one
 * non-GTFS-excluded positive gap fit is decisive: unresolved peers do not veto it. A gap miss is
 * still never negative evidence, so zero or multiple positively supported candidates stay
 * unresolved.
 */
function kmbScheduleEvidenceOf(
  candidates: readonly RouteEntry[],
  observations: ReadonlyMap<RouteEntry, readonly Arrival[]>,
  gtfsEvidence: GtfsDepartureEvidence | undefined,
): KmbDepartureEvidence | undefined {
  if (!candidates.some((entry) => entry.operator === "KMB" && entry.kmbScheduleEvidence))
    return undefined;
  const scored = candidates.map((entry) => {
    const profile = entry.operator === "KMB" ? entry.kmbScheduleEvidence : undefined;
    const rows = observations.get(entry) ?? [];
    const kmbSupported = Boolean(
      profile && rows.some((row) => evaluateKmbScheduleEvidence(profile, row).fit === "supported"),
    );
    const gtfsOutside = gtfsEvidence?.outsideWindow.includes(entry) ?? false;
    const supported = kmbSupported && !gtfsOutside;
    return {
      entry,
      supported,
      excludedByGtfs: gtfsOutside && !kmbSupported,
      recordBacked: hasScheduleEvidenceRecord(entry),
    };
  });
  const supported = scored.filter((row) => row.supported).map((row) => row.entry);
  const excludedByGtfs = scored.filter((row) => row.excludedByGtfs).map((row) => row.entry);
  const unresolved = scored
    .filter((row) => row.recordBacked && !row.supported && !row.excludedByGtfs)
    .map((row) => row.entry);
  // A unique positive KMB gap fit is decisive for this exact duplicate-service-type event,
  // unless GTFS supports a different candidate (GTFS priority): the gap candidate may itself
  // be one of several GTFS-supported candidates (tie-break) or GTFS may support none, but it
  // must not override a different GTFS-supported peer. Other record-backed candidates remain
  // visible as unresolved/excluded evidence. No-record candidates stay in the native list
  // without becoming unresolved.
  const gtfsSupported = gtfsEvidence?.supported ?? [];
  const recommended =
    supported.length === 1 && (!gtfsSupported.length || gtfsSupported.includes(supported[0]!))
      ? supported[0]!
      : null;
  return {
    source: "kmb-getschedule",
    status: recommended ? "supported" : "mixed",
    basis: "origin-window",
    supported,
    excludedByGtfs,
    unresolved,
    recommended,
    candidateCount: candidates.length,
    evaluatedCount: supported.length + excludedByGtfs.length,
  };
}

/**
 * Native advertisements are not vehicle identities. Reconciled observations contribute all
 * their candidates. Unknown/contradictory evidence never silently becomes the baseline.
 */
export function resolveDeparture(
  arrival: Arrival,
  catalogue: readonly RouteEntry[],
  followedContext?: FollowedDepartureContext,
): DepartureResolution {
  const index = indexFor(catalogue);
  const observations = arrival.alternatives?.length ? arrival.alternatives : [arrival];
  const all: RouteEntry[] = [];
  const observationsByEntry = new Map<RouteEntry, Arrival[]>();
  let complete = true;
  let arrivalOnly = true;
  const expectedLine = resolutionLineKey(arrival.service);
  let observationsShareLine = true;
  for (const observation of observations) {
    if (resolutionLineKey(observation.service) !== expectedLine) observationsShareLine = false;
    const seq =
      observation.seq !== null && Number.isInteger(observation.seq) && observation.seq > 0
        ? observation.seq
        : null;
    const native = nativeJourneyEntries(observation.service, catalogue);
    let candidates = entriesAtCall(native, observation.stop.stopId, seq);
    let evidence = { ...observation, seq };
    // Some ETA feeds number calls differently from the route-stop list (for example when a
    // stop is missing from the directory). If the numbered call matches nothing, the physical
    // stop can still identify a pattern when every candidate proves it is a single visit. A
    // repeated pole remains unresolved rather than guessing which lap the bus is on.
    if (!candidates.length && seq !== null) {
      const atStop = entriesAtCall(native, observation.stop.stopId, null);
      if (
        atStop.length &&
        atStop.every((entry) => hasUniqueCall(entry, observation.stop.stopId, seq))
      ) {
        candidates = atStop;
        evidence = { ...observation, seq: null };
      }
    }
    // Circular patterns may describe the same physical endpoint using a turnaround name
    // on one catalogue row and the origin on another. Such text cannot break a shared-prefix
    // tie. Destination narrows only journeys with genuinely different published endpoints.
    const endpoints = new Set(candidates.map((entry) => entry.stops?.at(-1) ?? entry.endCall?.[0]));
    if (observation.service.kind === "ctb" && endpoints.size > 1 && !endpoints.has(undefined)) {
      const named = candidates.filter((entry) =>
        samePlace(entry.destination, observation.destination),
      );
      if (named.length) candidates = named;
    }
    if (!candidates.length) complete = false;
    arrivalOnly =
      arrivalOnly &&
      candidates.length > 0 &&
      candidates.every((entry) => finalCall(entry, evidence));
    for (const candidate of candidates) {
      if (!all.includes(candidate)) all.push(candidate);
      observationsByEntry.set(candidate, [...(observationsByEntry.get(candidate) ?? []), evidence]);
    }
  }
  const siblings = index.siblings.get(siblingKey(arrival.service)) ?? [];
  // A unique match from the operator's own calls is authoritative: do not even evaluate the
  // timetable range when native route/sequence/destination evidence has identified one pattern.
  // Alternatives from distinct lines are not a pattern set; only a published joint-bound key
  // makes the KMB/LWB/CTB cross-operator observations comparable.
  const nativeEntry = complete && observationsShareLine && all.length === 1 ? all[0]! : null;
  // A route-follow session can carry an origin-confirmed pattern to a later call, but only
  // when this stop-board row is the exact same published ETA at the same native stop/call.
  // This local linkage is neither a physical-bus claim nor a schedule-time estimate.
  const followedEntry =
    complete && observationsShareLine
      ? followedEntryFor(all, observationsByEntry, followedContext)
      : null;
  const localEntry =
    nativeEntry && followedEntry && nativeEntry !== followedEntry ? null : followedEntry;
  // A complete schedule comparison may resolve a Citybus ambiguity. For an exact KMB copied
  // event, candidates with no eligible GTFS profile are excluded from the comparison but remain
  // in the native candidate list; a profile that exists but cannot evaluate this call is not
  // excluded. Neither path establishes the identity of a live vehicle.
  const gtfsEligible =
    !nativeEntry && !localEntry && complete && all.length > 1 && observationsShareLine;
  const kmbDuplicateTypes = isKmbDuplicateServiceTypeSet(observations);
  const gtfsEvidence = gtfsEligible
    ? gtfsEvidenceOf(
        all,
        observationsByEntry,
        (arrival.service.kind === "ctb" &&
          all.every((candidate) => candidate.operator === "CTB")) ||
          kmbDuplicateTypes,
        kmbDuplicateTypes,
      )
    : undefined;
  const gtfsEntry =
    arrival.service.kind === "ctb" || kmbDuplicateTypes
      ? (gtfsEvidence?.recommended ?? null)
      : null;
  const kmbScheduleEvidence =
    !nativeEntry &&
    !localEntry &&
    !gtfsEntry &&
    complete &&
    all.length > 1 &&
    observationsShareLine &&
    kmbDuplicateTypes
      ? kmbScheduleEvidenceOf(all, observationsByEntry, gtfsEvidence)
      : undefined;
  const kmbScheduleEntry = kmbScheduleEvidence?.recommended ?? null;
  const entry = nativeEntry ?? localEntry ?? gtfsEntry ?? kmbScheduleEntry;
  return {
    siblings,
    status: !complete || !all.length ? "unknown" : entry ? "resolved" : "ambiguous",
    candidates: all,
    entry,
    ...(nativeEntry
      ? { resolutionSource: "native" as const }
      : localEntry
        ? { resolutionSource: "local-follow" as const }
        : gtfsEntry
          ? { resolutionSource: "td-gtfs" as const }
          : kmbScheduleEntry
            ? { resolutionSource: "kmb-getschedule" as const }
            : {}),
    ...(localEntry ? { departureInstanceId: followedContext!.departureInstanceId } : {}),
    arrivalOnly,
    ...(gtfsEvidence ? { gtfsEvidence } : {}),
    ...(kmbScheduleEvidence ? { kmbScheduleEvidence } : {}),
  };
}
