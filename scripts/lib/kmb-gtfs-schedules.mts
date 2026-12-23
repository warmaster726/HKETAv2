/**
 * Transport Department GTFS → native operator-pattern crosswalks.
 *
 * GTFS route IDs are not the native pattern IDs published by KMB/LWB or the variants carried
 * in the Citybus catalogue. A route-number match is therefore only candidate discovery: every
 * native stop call must align in order within 220 m per call and 80 m mean. Only GTFS-only
 * no-pickup calls may be skipped. A profile attaches for one unique alignment, or when one
 * unambiguous candidate Pareto-dominates every alternative on skips, name matches, maximum
 * distance and mean distance. Ties and trade-offs remain unmapped.
 */
export const KMB_FAMILY_GTFS_AGENCIES = new Set(["KMB", "LWB", "KMB+CTB", "LWB+CTB"]);
export const CTB_GTFS_AGENCIES = new Set(["CTB", "KMB+CTB", "LWB+CTB"]);
const MAX_CALL_DISTANCE_M = 220;
const MAX_AVERAGE_DISTANCE_M = 80;
const OPTIONAL_GTFS_SKIP_PENALTY_M = 80;

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  row.push(field);
  if (row.some((cell) => cell !== "")) rows.push(row);
  if (!rows.length) return [];
  const [headers, ...values] = rows;
  return values.map((cells) =>
    Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])),
  );
}

/** Parse only requested trip rows from the large stop_times table without materializing every row. */
export function parseTripStopTimes(text, tripIds) {
  const wanted = tripIds instanceof Set ? tripIds : new Set(tripIds);
  const firstBreak = text.indexOf("\n");
  const header = firstBreak < 0 ? text : text.slice(0, firstBreak).replace(/\r$/, "");
  const selected = [header];
  let cursor = firstBreak < 0 ? text.length : firstBreak + 1;
  while (cursor < text.length) {
    const end = text.indexOf("\n", cursor);
    const next = end < 0 ? text.length : end;
    const line = text.slice(cursor, next).replace(/\r$/, "");
    const comma = line.indexOf(",");
    if (comma > 0 && wanted.has(line.slice(0, comma))) selected.push(line);
    if (end < 0) break;
    cursor = end + 1;
  }
  return selected.length > 1 ? parseCsv(selected.join("\n")) : [];
}

export function gtfsTimeSeconds(value) {
  const match = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(value ?? "");
  if (!match) throw new Error(`Invalid GTFS time: ${value}`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes > 59 || seconds > 59) throw new Error(`Invalid GTFS time: ${value}`);
  return hours * 3600 + minutes * 60 + seconds;
}

function calendarForService(row, serviceId, exceptions) {
  const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  if (row) {
    const days = dayNames.flatMap((day, index) => (row[day] === "1" ? [index] : []));
    return { days, startDate: row.start_date, endDate: row.end_date };
  }
  // GTFS allows calendar_dates.txt to define a service with no weekly calendar at all.
  if (!exceptions.length)
    throw new Error(`GTFS has no calendar or date exceptions for service_id ${serviceId}`);
  const dates = exceptions.map((exception) => exception.date).sort();
  return { days: [], startDate: dates[0], endDate: dates.at(-1) };
}

function routeKey(row) {
  return `KMB:${row.code}:${row.dir}:${row.st ?? 1}`;
}

function normalizedCode(value) {
  return String(value ?? "")
    .trim()
    .toUpperCase();
}

function tripParts(trip) {
  // The current TD trips.txt has no direction_id column. Its trip_id convention is
  // <route_id>-<direction>-<service_id>-<departure>; validate the route/service tokens
  // against the official columns before using the middle token as a direction identifier.
  const fields = String(trip.trip_id ?? "").split("-");
  const routeId = String(trip.route_id ?? "");
  const serviceId = String(trip.service_id ?? "");
  if (
    fields.length < 4 ||
    fields[0] !== routeId ||
    fields[2] !== serviceId ||
    !/^\d+$/.test(fields[1] ?? "")
  ) {
    throw new Error(
      `Unsupported TD trip_id format for route ${routeId}, service ${serviceId}: ${trip.trip_id}`,
    );
  }
  return { routeId, directionId: fields[1], serviceId };
}

function stopTimesSignature(rows) {
  return rows
    .map((row) => [row.stop_id, row.pickup_type ?? "0", row.drop_off_type ?? "0"].join("~"))
    .join("|");
}

function normalizeStopName(value) {
  return String(value ?? "")
    .toUpperCase()
    .replace(/\b[A-Z]{1,4}\d{1,5}\b/g, " ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function gtfsStopAliases(stop) {
  // TD's stop_name commonly embeds operator-specific names separated by pipes and HTML <BR>.
  // Split those alternatives before normalizing; otherwise the markup contaminates the label.
  return String(stop?.stop_name ?? "")
    .replace(/<br\s*\/?\s*>/gi, "|")
    .split("|")
    .map((alias) =>
      normalizeStopName(alias.replace(/^\s*\[[^\]]+\]\s*/, "").replace(/<[^>]*>/g, " ")),
    )
    .filter(Boolean);
}

function similarStopName(nativeStop, gtfsStop) {
  const nativeName = normalizeStopName(nativeStop?.n?.[0] ?? nativeStop?.name_en ?? "");
  if (!nativeName) return false;
  const nativeTokens = new Set(nativeName.split(" ").filter(Boolean));
  return gtfsStopAliases(gtfsStop).some((alias) => {
    if (alias === nativeName) return true;
    // Containment is useful when one operator appends a district/street, but reject generic
    // short names (e.g. "MORSE PARK") that could denote several adjacent platforms.
    const shorter = Math.min(alias.length, nativeName.length);
    if (shorter >= 18 && (alias.includes(nativeName) || nativeName.includes(alias))) return true;
    const aliasTokens = new Set(alias.split(" ").filter(Boolean));
    const intersection = [...nativeTokens].filter((token) => aliasTokens.has(token)).length;
    const union = new Set([...nativeTokens, ...aliasTokens]).size;
    return nativeTokens.size >= 3 && union > 0 && intersection / union >= 0.82;
  });
}

function distanceMeters(a, b) {
  const lat1 = Number(a?.lat ?? a?.stop_lat);
  const lon1 = Number(a?.lng ?? a?.stop_lon);
  const lat2 = Number(b?.lat ?? b?.stop_lat);
  const lon2 = Number(b?.lng ?? b?.stop_lon);
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const aValue = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(aValue)));
}

function optionalGtfsCall(row) {
  // A GTFS-only call may be skipped only when the trip explicitly says it cannot pick up
  // passengers. Other calls must align to the operator's route-stop list.
  return String(row.pickup_type ?? "0") === "1";
}

function updateBest(table, i, j, candidate) {
  const existing = table[i][j];
  if (!existing) {
    table[i][j] = candidate;
    return;
  }
  // Count every geometrically valid alignment, not only equal-scoring ones. A nearest-stop
  // heuristic must not silently break a tie when both ordered crosswalks are plausible.
  const ways = Math.min(2, existing.ways + candidate.ways);
  if (candidate.cost < existing.cost - 0.001) {
    table[i][j] = { ...candidate, ways };
  } else {
    existing.ways = ways;
  }
}

/** Align every native operator call to one GTFS call, allowing only GTFS-only no-pickup calls to be skipped. */
export function matchOperatorGtfsCalls(nativeCalls, gtfsCalls, nativeStops, gtfsStops) {
  const calls = [...nativeCalls].sort(
    (a, b) => Number(a.sequence ?? a.seq) - Number(b.sequence ?? b.seq),
  );
  const gtfs = [...gtfsCalls].sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
  if (!calls.length || !gtfs.length || gtfs.length < calls.length) return null;

  const table = Array.from({ length: calls.length + 1 }, () => Array(gtfs.length + 1).fill(null));
  table[0][0] = {
    cost: 0,
    maxDistanceM: 0,
    skipped: 0,
    ways: 1,
    distances: [],
    nameMatches: 0,
    gtfsCallIndices: [],
  };

  for (let i = 0; i <= calls.length; i += 1) {
    for (let j = 0; j <= gtfs.length; j += 1) {
      const current = table[i][j];
      if (!current) continue;

      if (j < gtfs.length && optionalGtfsCall(gtfs[j])) {
        updateBest(table, i, j + 1, {
          ...current,
          cost: current.cost + OPTIONAL_GTFS_SKIP_PENALTY_M,
          skipped: current.skipped + 1,
        });
      }

      if (i >= calls.length || j >= gtfs.length) continue;
      const nativeStopId = String(calls[i].stopId ?? calls[i].stop);
      const nativeStop = nativeStops.get(nativeStopId);
      const gtfsStop = gtfsStops.get(String(gtfs[j].stop_id));
      const distance = distanceMeters(nativeStop, gtfsStop);
      const sameName = similarStopName(nativeStop, gtfsStop);
      if (distance === null || distance > MAX_CALL_DISTANCE_M) continue;

      updateBest(table, i + 1, j + 1, {
        cost: current.cost + distance,
        maxDistanceM: Math.max(current.maxDistanceM, distance),
        skipped: current.skipped,
        ways: current.ways,
        distances: [...current.distances, distance],
        nameMatches: current.nameMatches + (sameName ? 1 : 0),
        gtfsCallIndices: [...current.gtfsCallIndices, j],
      });
    }
  }

  // Skipping optional GTFS-only calls is already represented in the DP, including at the tail.
  // Looking only at the final cell avoids counting the same tail alignment once per possible
  // stopping index.
  const best = table[calls.length][gtfs.length];
  if (!best || best.distances.length !== calls.length) return null;
  const averageDistanceM =
    best.distances.reduce((sum, distance) => sum + distance, 0) / best.distances.length;
  if (averageDistanceM > MAX_AVERAGE_DISTANCE_M) return null;
  return {
    averageDistanceM,
    maxDistanceM: best.maxDistanceM,
    nameMatchedCalls: best.nameMatches,
    skippedGtfsCalls: best.skipped,
    nativeCallCount: calls.length,
    gtfsCallCount: gtfs.length,
    gtfsCallIndices: best.gtfsCallIndices,
    ambiguousAlignment: best.ways > 1,
  };
}

/** Compatibility wrapper retaining the original KMB-specific metric name. */
export function matchKmbGtfsCalls(kmbCalls, gtfsCalls, kmbStops, gtfsStops) {
  const alignment = matchOperatorGtfsCalls(kmbCalls, gtfsCalls, kmbStops, gtfsStops);
  if (!alignment) return null;
  const { nativeCallCount, ...rest } = alignment;
  return { ...rest, kmbCallCount: nativeCallCount };
}

function alignmentDominates(a, b) {
  if (a.ambiguousAlignment || b.ambiguousAlignment) return false;
  const noWorse =
    a.skippedGtfsCalls <= b.skippedGtfsCalls &&
    a.nameMatchedCalls >= b.nameMatchedCalls &&
    a.maxDistanceM <= b.maxDistanceM &&
    a.averageDistanceM <= b.averageDistanceM;
  const strictlyBetter =
    a.skippedGtfsCalls < b.skippedGtfsCalls ||
    a.nameMatchedCalls > b.nameMatchedCalls ||
    a.maxDistanceM < b.maxDistanceM ||
    a.averageDistanceM < b.averageDistanceM;
  return noWorse && strictlyBetter;
}

function selectGtfsCandidate(candidates, { allowDominant = true } = {}) {
  if (candidates.length === 1 && !candidates[0].alignment.ambiguousAlignment) {
    return { candidate: candidates[0], resolution: "unique-sequence" };
  }
  if (candidates.some(({ alignment }) => alignment.ambiguousAlignment)) return null;
  if (!allowDominant) return null;
  const winners = candidates.filter((candidate) =>
    candidates.every(
      (other) => other === candidate || alignmentDominates(candidate.alignment, other.alignment),
    ),
  );
  return winners.length === 1 ? { candidate: winners[0], resolution: "dominant-candidate" } : null;
}

interface LegacyScheduleArtifact {
  patterns?: Record<string, unknown>;
  verifiedMappings?: Array<{
    key?: unknown;
    crosswalkEvidence?: { resolutionBasis?: unknown };
    [field: string]: unknown;
  }>;
  coverage?: {
    mapped?: number;
    mappedSchedules?: number;
    dominantCandidate?: number;
    [field: string]: unknown;
  };
  [field: string]: unknown;
}

/**
 * Carry forward legacy dominant-candidate mappings as evidence-only records.
 *
 * A fresh crosswalk may no longer produce the old dominant-candidate records, but deleting
 * them would also erase the audit trail for reviewed mappings. Preserve the records for keys
 * that still exist in the catalogue, without changing their dominant resolution basis.
 * `runtimeKmbGtfsSchedulePatterns` admits these records to runtime attachment (Step 6 in
 * `docs/gtfs-pattern-evidence.md`); `uniqueGtfsSchedulePatterns` remains the strict
 * unique-sequence-only filter for conservative consumers.
 */
export function preserveLegacyDominantKmbSchedules<T extends LegacyScheduleArtifact>(
  current: T,
  previous: LegacyScheduleArtifact | null | undefined,
  catalogueKeys: ReadonlySet<string>,
): T {
  const patterns = current.patterns;
  const verifiedMappings = current.verifiedMappings;
  const coverage = current.coverage;
  if (!patterns || !verifiedMappings || !coverage || !previous) return current;

  const existing = new Set(Object.keys(patterns));
  let addedMappings = 0;
  let addedProfiles = 0;
  for (const mapping of previous.verifiedMappings ?? []) {
    if (mapping?.crosswalkEvidence?.resolutionBasis !== "dominant-candidate") continue;
    const key = typeof mapping.key === "string" ? mapping.key : "";
    if (!key || existing.has(key) || !catalogueKeys.has(key)) continue;
    const profile = previous.patterns?.[key];
    if (!profile) continue;
    patterns[key] = profile;
    verifiedMappings.push(mapping);
    existing.add(key);
    addedMappings += 1;
    addedProfiles += Array.isArray(profile) ? profile.length : 1;
  }
  if (addedMappings) {
    coverage.mapped =
      (Number.isFinite(coverage.mapped) ? Number(coverage.mapped) : 0) + addedMappings;
    coverage.dominantCandidate =
      (Number.isFinite(coverage.dominantCandidate) ? Number(coverage.dominantCandidate) : 0) +
      addedMappings;
    coverage.mappedSchedules =
      (Number.isFinite(coverage.mappedSchedules) ? Number(coverage.mappedSchedules) : 0) +
      addedProfiles;
  }
  return current;
}

/** Restrict attachment to artifacts explicitly carrying unique crosswalk evidence. */
export function uniqueGtfsSchedulePatterns(schedules) {
  const uniqueKeys = new Set(
    (schedules?.verifiedMappings ?? [])
      .filter((mapping) => mapping.crosswalkEvidence?.resolutionBasis === "unique-sequence")
      .map((mapping) => mapping.key),
  );
  return Object.fromEntries(
    Object.entries(schedules?.patterns ?? []).filter(([key]) => uniqueKeys.has(key)),
  );
}

/**
 * Runtime-eligible KMB profiles: unique-sequence or dominant-candidate crosswalks.
 * The dominant basis stays recorded in the artifact; attachment only decides that the
 * profile is compared at Step 6, where selection still requires a unique GTFS fit.
 */
export function runtimeKmbGtfsSchedulePatterns(schedules) {
  const eligibleBases = new Set(["unique-sequence", "dominant-candidate"]);
  const eligibleKeys = new Set(
    (schedules?.verifiedMappings ?? [])
      .filter((mapping) => eligibleBases.has(mapping.crosswalkEvidence?.resolutionBasis))
      .map((mapping) => mapping.key),
  );
  return Object.fromEntries(
    Object.entries(schedules?.patterns ?? []).filter(([key]) => eligibleKeys.has(key)),
  );
}

/** Runtime-eligible Citybus profiles: unique, dominant, or exact equivalent-sequence crosswalks. */
export function runtimeCtbGtfsSchedulePatterns(schedules) {
  const eligibleBases = new Set(["unique-sequence", "dominant-candidate", "equivalent-sequence"]);
  const eligibleKeys = new Set(
    (schedules?.verifiedMappings ?? [])
      .filter((mapping) => eligibleBases.has(mapping.crosswalkEvidence?.resolutionBasis))
      .map((mapping) => mapping.key),
  );
  return Object.fromEntries(
    Object.entries(schedules?.patterns ?? {}).filter(([key]) => eligibleKeys.has(key)),
  );
}

function buildGtfsPatternGroups(
  routes,
  trips,
  stopTimes,
  allowedAgencies = KMB_FAMILY_GTFS_AGENCIES,
) {
  const routeById = new Map(
    routes
      .filter((route) => allowedAgencies.has(route.agency_id))
      .map((route) => [String(route.route_id), route]),
  );
  const wantedRouteIds = new Set(routeById.keys());
  const timesByTrip = new Map();
  for (const row of stopTimes) {
    const list = timesByTrip.get(row.trip_id) ?? [];
    list.push(row);
    timesByTrip.set(row.trip_id, list);
  }
  for (const list of timesByTrip.values())
    list.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));

  const groups = new Map();
  for (const trip of trips) {
    const { routeId, directionId } = tripParts(trip);
    if (!routeId || !directionId || !wantedRouteIds.has(routeId)) continue;
    const route = routeById.get(routeId);
    const rows = timesByTrip.get(trip.trip_id) ?? [];
    if (!route || !rows.length) continue;
    const signature = stopTimesSignature(rows);
    const key = `${routeId}:${directionId}:${signature}`;
    const group = groups.get(key) ?? {
      route,
      routeId,
      directionId,
      signature,
      rows,
      tripIds: [],
    };
    group.tripIds.push(trip.trip_id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Discover only uniquely aligned KMB service_type → GTFS patterns by ordered stop evidence. */
export function discoverKmbGtfsMappings({
  catalogue,
  routes,
  trips,
  stopTimes,
  kmbStops,
  gtfsStops,
  kmbCallsByKey,
}) {
  const routeRowsByCode = new Map();
  for (const route of routes) {
    if (!KMB_FAMILY_GTFS_AGENCIES.has(route.agency_id)) continue;
    const code = normalizedCode(route.route_short_name);
    routeRowsByCode.set(code, [...(routeRowsByCode.get(code) ?? []), route]);
  }
  const gtfsPatterns = buildGtfsPatternGroups(routes, trips, stopTimes);
  const patternsByCode = new Map();
  for (const pattern of gtfsPatterns) {
    const code = normalizedCode(pattern.route.route_short_name);
    patternsByCode.set(code, [...(patternsByCode.get(code) ?? []), pattern]);
  }

  const mappings = [];
  const statuses = {
    mapped: 0,
    uniqueSequence: 0,
    dominantCandidate: 0,
    equivalentSequence: 0,
    noGtfsRoute: 0,
    noRouteStops: 0,
    noSequenceMatch: 0,
    ambiguous: 0,
  };
  const examples = { noGtfsRoute: [], noRouteStops: [], noSequenceMatch: [], ambiguous: [] };
  const kmbEntries = catalogue.filter((row) => row.o === "KMB");

  for (const entry of kmbEntries) {
    const key = routeKey(entry);
    const code = normalizedCode(entry.code);
    if (!routeRowsByCode.has(code)) {
      statuses.noGtfsRoute += 1;
      if (examples.noGtfsRoute.length < 40) examples.noGtfsRoute.push(key);
      continue;
    }
    const kmbCalls = [...(kmbCallsByKey.get(key) ?? [])].sort(
      (a, b) => Number(a.sequence ?? a.seq) - Number(b.sequence ?? b.seq),
    );
    if (!kmbCalls.length) {
      statuses.noRouteStops += 1;
      if (examples.noRouteStops.length < 40) examples.noRouteStops.push(key);
      continue;
    }
    if (
      kmbCalls.some(
        (call, index) =>
          Number(call.sequence ?? call.seq) !== index + 1 ||
          !String(call.stopId ?? call.stop ?? "").trim(),
      )
    ) {
      throw new Error(`KMB route-stop sequence is malformed for ${key}`);
    }
    const candidates = [];
    for (const pattern of patternsByCode.get(code) ?? []) {
      const alignment = matchKmbGtfsCalls(kmbCalls, pattern.rows, kmbStops, gtfsStops);
      if (alignment) candidates.push({ pattern, alignment });
    }
    const selected = selectGtfsCandidate(candidates, { allowDominant: false });
    if (selected) {
      const { pattern, alignment } = selected.candidate;
      const sortedCalls = [...kmbCalls]
        .sort((a, b) => Number(a.sequence ?? a.seq) - Number(b.sequence ?? b.seq))
        .map((call) => ({
          sequence: Number(call.sequence ?? call.seq),
          stopId: String(call.stopId ?? call.stop),
        }));
      mappings.push({
        key,
        routeId: pattern.routeId,
        directionId: pattern.directionId,
        agencyId: pattern.route.agency_id,
        routeLongName: pattern.route.route_long_name,
        tripIds: [...pattern.tripIds].sort(),
        sampleTripId: pattern.tripIds[0],
        gtfsCallCount: pattern.rows.length,
        gtfsCallIndices: alignment.gtfsCallIndices,
        gtfsCalls: pattern.rows.map((row) => ({
          stop_id: row.stop_id,
          pickup_type: row.pickup_type ?? "0",
          drop_off_type: row.drop_off_type ?? "0",
        })),
        kmbCalls: sortedCalls,
        crosswalkEvidence: {
          resolutionBasis: selected.resolution,
          candidateCount: candidates.length,
          ...(selected.resolution === "dominant-candidate"
            ? {
                competingCandidates: candidates
                  .filter((candidate) => candidate !== selected.candidate)
                  .map(({ pattern: other, alignment: otherAlignment }) => ({
                    gtfsRouteId: other.routeId,
                    directionId: other.directionId,
                    routeLongName: other.route.route_long_name,
                    gtfsStopCount: other.rows.length,
                    nameMatchedCalls: otherAlignment.nameMatchedCalls,
                    skippedGtfsCalls: otherAlignment.skippedGtfsCalls,
                    averageDistanceM: Math.round(otherAlignment.averageDistanceM * 10) / 10,
                    maxDistanceM: Math.round(otherAlignment.maxDistanceM * 10) / 10,
                  }))
                  .sort((a, b) =>
                    `${a.gtfsRouteId}/${a.directionId}`.localeCompare(
                      `${b.gtfsRouteId}/${b.directionId}`,
                    ),
                  ),
              }
            : {}),
          kmbStopCount: sortedCalls.length,
          gtfsTripId: pattern.tripIds[0],
          gtfsStopCount: pattern.rows.length,
          matchedBoardingCalls: sortedCalls.length,
          nameMatchedCalls: alignment.nameMatchedCalls,
          skippedGtfsCalls: alignment.skippedGtfsCalls,
          averageDistanceM: Math.round(alignment.averageDistanceM * 10) / 10,
          maxDistanceM: Math.round(alignment.maxDistanceM * 10) / 10,
        },
      });
      statuses.mapped += 1;
      if (selected.resolution === "unique-sequence") statuses.uniqueSequence += 1;
      else statuses.dominantCandidate += 1;
    } else if (candidates.length) {
      statuses.ambiguous += 1;
      if (examples.ambiguous.length < 40) examples.ambiguous.push(key);
    } else {
      statuses.noSequenceMatch += 1;
      if (examples.noSequenceMatch.length < 40) examples.noSequenceMatch.push(key);
    }
  }

  return {
    mappings,
    coverage: {
      cataloguePatterns: kmbEntries.length,
      catalogueRouteCodes: new Set(kmbEntries.map((row) => normalizedCode(row.code))).size,
      patternsWithGtfsRouteCode: kmbEntries.length - statuses.noGtfsRoute,
      ...statuses,
      examples,
    },
  };
}

function ctbRouteKey(row) {
  return `CTB:${row.code}:${row.dir}:${row.v ?? 0}`;
}

/** Several GTFS records may describe one native pattern when their ordered stop evidence is identical. */
function equivalentCtbScheduleCandidates(candidates) {
  if (candidates.length < 2) return false;
  const first = candidates[0];
  const fingerprint = ({ pattern, alignment }) =>
    JSON.stringify({
      signature: pattern.signature,
      directionId: pattern.directionId,
      callIndices: alignment.gtfsCallIndices,
      nativeCallCount: alignment.nativeCallCount,
      nameMatchedCalls: alignment.nameMatchedCalls,
      skippedGtfsCalls: alignment.skippedGtfsCalls,
      averageDistanceM: alignment.averageDistanceM,
      maxDistanceM: alignment.maxDistanceM,
    });
  const expected = fingerprint(first);
  return candidates.every(
    (candidate) =>
      !candidate.alignment.ambiguousAlignment &&
      candidate.alignment.nativeCallCount === first.alignment.nativeCallCount &&
      fingerprint(candidate) === expected,
  );
}

/** Discover exact Citybus catalogue-pattern → TD GTFS mappings using the ordered native stop list. */
export function discoverCtbGtfsMappings({
  catalogue,
  routes,
  trips,
  stopTimes,
  ctbStops,
  gtfsStops,
}) {
  const routeRowsByCode = new Map();
  for (const route of routes) {
    if (!CTB_GTFS_AGENCIES.has(route.agency_id)) continue;
    const code = normalizedCode(route.route_short_name);
    routeRowsByCode.set(code, [...(routeRowsByCode.get(code) ?? []), route]);
  }
  const gtfsPatterns = buildGtfsPatternGroups(routes, trips, stopTimes, CTB_GTFS_AGENCIES);
  const patternsByCode = new Map();
  for (const pattern of gtfsPatterns) {
    const code = normalizedCode(pattern.route.route_short_name);
    patternsByCode.set(code, [...(patternsByCode.get(code) ?? []), pattern]);
  }

  const mappings = [];
  const statuses = {
    mapped: 0,
    uniqueSequence: 0,
    dominantCandidate: 0,
    equivalentSequence: 0,
    noGtfsRoute: 0,
    noRouteStops: 0,
    noSequenceMatch: 0,
    ambiguous: 0,
  };
  const examples = {
    noGtfsRoute: [],
    noRouteStops: [],
    noSequenceMatch: [],
    ambiguous: [],
    ambiguousEvidence: [],
    equivalentSequence: [],
  };
  const ctbEntries = catalogue.filter((row) => row.o === "CTB");

  for (const entry of ctbEntries) {
    const key = ctbRouteKey(entry);
    const code = normalizedCode(entry.code);
    if (!routeRowsByCode.has(code)) {
      statuses.noGtfsRoute += 1;
      if (examples.noGtfsRoute.length < 40) examples.noGtfsRoute.push(key);
      continue;
    }

    const ctbCalls = Array.isArray(entry.stops)
      ? entry.stops.map((stopId, index) => ({ sequence: index + 1, stopId: String(stopId) }))
      : [];
    if (!ctbCalls.length || ctbCalls.some((call) => !call.stopId || !ctbStops.has(call.stopId))) {
      statuses.noRouteStops += 1;
      if (examples.noRouteStops.length < 40) examples.noRouteStops.push(key);
      continue;
    }
    if (ctbCalls.some((call, index) => call.sequence !== index + 1)) {
      throw new Error(`Citybus route-stop sequence is malformed for ${key}`);
    }

    const candidates = [];
    for (const pattern of patternsByCode.get(code) ?? []) {
      const alignment = matchOperatorGtfsCalls(ctbCalls, pattern.rows, ctbStops, gtfsStops);
      if (alignment) candidates.push({ pattern, alignment });
    }
    const selected = selectGtfsCandidate(candidates);
    const equivalentGroup = !selected && equivalentCtbScheduleCandidates(candidates);
    const accepted = selected
      ? [{ candidate: selected.candidate, resolution: selected.resolution }]
      : equivalentGroup
        ? candidates.map((candidate) => ({ candidate, resolution: "equivalent-sequence" }))
        : [];
    if (accepted.length) {
      const sortedCalls = [...ctbCalls]
        .sort((a, b) => Number(a.sequence) - Number(b.sequence))
        .map((call) => ({ sequence: Number(call.sequence), stopId: String(call.stopId) }));
      for (const { candidate: selectedCandidate, resolution } of accepted) {
        const { pattern, alignment } = selectedCandidate;
        mappings.push({
          key,
          routeId: pattern.routeId,
          directionId: pattern.directionId,
          agencyId: pattern.route.agency_id,
          routeLongName: pattern.route.route_long_name,
          tripIds: [...pattern.tripIds].sort(),
          sampleTripId: pattern.tripIds[0],
          gtfsCallCount: pattern.rows.length,
          gtfsCallIndices: alignment.gtfsCallIndices,
          gtfsCalls: pattern.rows.map((row) => ({
            stop_id: row.stop_id,
            pickup_type: row.pickup_type ?? "0",
            drop_off_type: row.drop_off_type ?? "0",
          })),
          ctbCalls: sortedCalls,
          crosswalkEvidence: {
            resolutionBasis: resolution,
            candidateCount: candidates.length,
            ...(resolution === "equivalent-sequence"
              ? {
                  coMappedCandidates: candidates
                    .filter((other) => other !== selectedCandidate)
                    .map(({ pattern: other }) => ({
                      routeId: other.routeId,
                      directionId: other.directionId,
                      agencyId: other.route.agency_id,
                      routeLongName: other.route.route_long_name,
                    }))
                    .sort((a, b) =>
                      `${a.routeId}/${a.directionId}`.localeCompare(
                        `${b.routeId}/${b.directionId}`,
                      ),
                    ),
                }
              : {}),
            ...(resolution === "dominant-candidate"
              ? {
                  competingCandidates: candidates
                    .filter((candidate) => candidate !== selectedCandidate)
                    .map(({ pattern: other, alignment: otherAlignment }) => ({
                      gtfsRouteId: other.routeId,
                      directionId: other.directionId,
                      agencyId: other.route.agency_id,
                      routeLongName: other.route.route_long_name,
                      gtfsStopCount: other.rows.length,
                      nameMatchedCalls: otherAlignment.nameMatchedCalls,
                      skippedGtfsCalls: otherAlignment.skippedGtfsCalls,
                      averageDistanceM: Math.round(otherAlignment.averageDistanceM * 10) / 10,
                      maxDistanceM: Math.round(otherAlignment.maxDistanceM * 10) / 10,
                    }))
                    .sort((a, b) =>
                      `${a.gtfsRouteId}/${a.directionId}`.localeCompare(
                        `${b.gtfsRouteId}/${b.directionId}`,
                      ),
                    ),
                }
              : {}),
            ctbStopCount: sortedCalls.length,
            gtfsTripId: pattern.tripIds[0],
            gtfsStopCount: pattern.rows.length,
            matchedNativeCalls: alignment.nativeCallCount,
            nameMatchedCalls: alignment.nameMatchedCalls,
            skippedGtfsCalls: alignment.skippedGtfsCalls,
            averageDistanceM: Math.round(alignment.averageDistanceM * 10) / 10,
            maxDistanceM: Math.round(alignment.maxDistanceM * 10) / 10,
          },
        });
      }
      statuses.mapped += 1;
      if (selected?.resolution === "unique-sequence") statuses.uniqueSequence += 1;
      else if (selected?.resolution === "dominant-candidate") statuses.dominantCandidate += 1;
      else {
        statuses.equivalentSequence += 1;
        if (examples.equivalentSequence.length < 40) examples.equivalentSequence.push(key);
      }
    } else if (candidates.length) {
      statuses.ambiguous += 1;
      if (examples.ambiguous.length < 40) examples.ambiguous.push(key);
      if (examples.ambiguousEvidence.length < 40) {
        examples.ambiguousEvidence.push({
          key,
          candidateCount: candidates.length,
          candidates: candidates
            .map(({ pattern: candidate, alignment }) => ({
              gtfsRouteId: candidate.routeId,
              directionId: candidate.directionId,
              agencyId: candidate.route.agency_id,
              routeLongName: candidate.route.route_long_name,
              gtfsStopCount: candidate.rows.length,
              nameMatchedCalls: alignment.nameMatchedCalls,
              skippedGtfsCalls: alignment.skippedGtfsCalls,
              averageDistanceM: Math.round(alignment.averageDistanceM * 10) / 10,
              maxDistanceM: Math.round(alignment.maxDistanceM * 10) / 10,
              ambiguousAlignment: alignment.ambiguousAlignment,
            }))
            .sort((a, b) =>
              `${a.gtfsRouteId}/${a.directionId}`.localeCompare(
                `${b.gtfsRouteId}/${b.directionId}`,
              ),
            ),
        });
      }
    } else {
      statuses.noSequenceMatch += 1;
      if (examples.noSequenceMatch.length < 40) examples.noSequenceMatch.push(key);
    }
  }

  return {
    mappings,
    coverage: {
      cataloguePatterns: ctbEntries.length,
      catalogueRouteCodes: new Set(ctbEntries.map((row) => normalizedCode(row.code))).size,
      patternsWithGtfsRouteCode: ctbEntries.length - statuses.noGtfsRoute,
      ...statuses,
      examples,
    },
  };
}

/** Build compact schedule profiles for every verified or conservatively disambiguated pattern. */
export function buildKmbGtfsSchedules(options) {
  return buildOperatorGtfsSchedules({
    ...options,
    operator: "KMB",
    allowedAgencies: KMB_FAMILY_GTFS_AGENCIES,
    nativeCallsField: "kmbCalls",
    mappingNote:
      "GTFS is timetable evidence only. Route short names nominate candidates but do not establish identity: a schedule profile is attached only for one complete, unique ordered-stop crosswalk within the configured distance limits. Only GTFS-only pickup_type=1 calls may be skipped; all other unmatched calls invalidate the candidate. Multiple candidates or multiple valid alignments remain unmapped. Candidate GTFS route/directions are not globally exclusive because sibling KMB service types can share a pattern. Frequency rows remain headway windows; trips without frequencies retain exact origin/terminal times. Complete timed intermediate stop_times are mapped to native calls as per-stop windows; calls without complete timing retain the conservative whole-trip envelope.",
  });
}

/** Citybus shares the schedule schema, but its native pattern key and stop namespace are distinct. */
export function buildCtbGtfsSchedules(options) {
  return buildOperatorGtfsSchedules({
    ...options,
    operator: "CTB",
    allowedAgencies: CTB_GTFS_AGENCIES,
    nativeCallsField: "ctbCalls",
    mappingNote:
      "GTFS is timetable evidence only and does not identify a live bus. Exact route short names nominate Citybus GTFS candidates, including CTB, KMB+CTB and LWB+CTB agency records, but do not establish identity. Every Citybus catalogue stop call must align in order within 220 m each and 80 m mean; a schedule profile is attached only for one complete crosswalk or an exact-equivalent group of GTFS route patterns mapping to the same native pattern. Only GTFS-only pickup_type=1 calls may be skipped; all other unmatched calls invalidate the candidate. Tied but non-equivalent candidates remain unmapped. Frequency rows remain headway windows; trips without frequencies retain exact origin/terminal times. Complete timed intermediate stop_times are mapped to native calls as per-stop windows; calls without complete timing retain the conservative whole-trip envelope.",
  });
}

function timedStopTime(row) {
  // GTFS timepoint=0 marks an approximate/interpolated time. Keep those calls on the
  // conservative whole-trip envelope; a blank timepoint defaults to an exact timepoint.
  if (String(row?.timepoint ?? "") === "0") return null;
  const arrivalSeconds = row?.arrival_time ? gtfsTimeSeconds(row.arrival_time) : null;
  const departureSeconds = row?.departure_time ? gtfsTimeSeconds(row.departure_time) : null;
  if (arrivalSeconds === null && departureSeconds === null) return null;
  const arrival = arrivalSeconds ?? departureSeconds;
  const departure = departureSeconds ?? arrivalSeconds;
  if (departure < arrival) return null;
  return { arrivalSeconds: arrival, departureSeconds: departure };
}

function buildOperatorGtfsSchedules({
  operator,
  allowedAgencies,
  nativeCallsField,
  mappingNote,
  routes,
  trips,
  frequencies,
  calendar,
  calendarDates,
  stopTimes,
  mappings,
  coverage,
  revisionDate,
}) {
  const patterns: Record<string, unknown> = {};
  const verifiedMappings: Record<string, unknown>[] = [];
  const routeById = new Map<
    string,
    { route_id: string; route_short_name: string; agency_id: string }
  >();
  for (const route of routes as {
    route_id: string;
    route_short_name: string;
    agency_id: string;
  }[]) {
    routeById.set(String(route.route_id), route);
  }
  const tripById = new Map<string, { trip_id: string; route_id: string; service_id: string }>();
  for (const trip of trips as { trip_id: string; route_id: string; service_id: string }[]) {
    tripById.set(String(trip.trip_id), trip);
  }
  const stopTimesByTrip = new Map();
  for (const row of stopTimes ?? []) {
    const list = stopTimesByTrip.get(row.trip_id) ?? [];
    list.push(row);
    stopTimesByTrip.set(row.trip_id, list);
  }
  for (const list of stopTimesByTrip.values())
    list.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));

  const frequenciesByTrip = new Map();
  for (const row of frequencies ?? []) {
    const list = frequenciesByTrip.get(row.trip_id) ?? [];
    list.push(row);
    frequenciesByTrip.set(row.trip_id, list);
  }

  let noUsableSchedule = 0;
  let patternsWithTimedIntermediateCalls = 0;
  let timedIntermediateServiceWindows = 0;
  for (const mapping of mappings) {
    const route = routeById.get(mapping.routeId);
    if (
      !route ||
      normalizedCode(route.route_short_name) !== normalizedCode(mapping.key.split(":")[1]) ||
      !allowedAgencies.has(route.agency_id) ||
      route.agency_id !== mapping.agencyId
    ) {
      throw new Error(`GTFS route crosswalk changed for ${mapping.key} → ${mapping.routeId}`);
    }
    const sampleTrip = tripById.get(mapping.sampleTripId);
    if (
      !sampleTrip ||
      tripParts(sampleTrip).routeId !== mapping.routeId ||
      tripParts(sampleTrip).directionId !== mapping.directionId
    ) {
      throw new Error(`GTFS sample trip no longer validates the crosswalk for ${mapping.key}`);
    }
    const sampleRows = stopTimesByTrip.get(mapping.sampleTripId) ?? [];
    if (
      sampleRows.length !== mapping.gtfsCallCount ||
      stopTimesSignature(sampleRows) !== stopTimesSignature(mapping.gtfsCalls ?? sampleRows)
    ) {
      throw new Error(`GTFS sample stop sequence changed for ${mapping.key}`);
    }
    const calls = mapping[nativeCallsField];
    if (!Array.isArray(calls) || calls.length === 0) {
      throw new Error(`Native stop calls are missing for ${mapping.key}`);
    }
    let gtfsCallIndices = Array.isArray(mapping.gtfsCallIndices) ? mapping.gtfsCallIndices : null;
    if (
      !gtfsCallIndices &&
      mapping.crosswalkEvidence?.skippedGtfsCalls === 0 &&
      sampleRows.length === calls.length
    ) {
      // Compatibility for reviewed, one-to-one fixture/manual mappings. Fresh crosswalk builds
      // always retain the alignment indices, including when optional GTFS-only calls were skipped.
      gtfsCallIndices = calls.map((_, index) => index);
    }
    if (
      gtfsCallIndices &&
      (gtfsCallIndices.length !== calls.length ||
        gtfsCallIndices.some(
          (index, position) =>
            !Number.isInteger(index) ||
            index < 0 ||
            index >= sampleRows.length ||
            (position > 0 && index <= gtfsCallIndices[position - 1]),
        ))
    ) {
      throw new Error(`Invalid native-to-GTFS call alignment for ${mapping.key}`);
    }
    const hasVerifiedTerminal = gtfsCallIndices
      ? gtfsCallIndices.at(-1) === sampleRows.length - 1
      : mapping.crosswalkEvidence?.skippedGtfsCalls === 0 && calls.length === sampleRows.length;
    const intermediateCalls = calls.filter(
      (call) =>
        call.sequence !== calls[0].sequence &&
        (!hasVerifiedTerminal || call.sequence !== calls.at(-1).sequence),
    );

    const selectedTrips = mapping.tripIds.map((tripId) => {
      const trip = tripById.get(tripId);
      if (!trip)
        throw new Error(`GTFS trip ${tripId} disappeared from trips.txt for ${mapping.key}`);
      const parts = tripParts(trip);
      if (
        parts.routeId !== mapping.routeId ||
        parts.directionId !== mapping.directionId ||
        parts.serviceId !== String(trip.service_id)
      ) {
        throw new Error(`GTFS trip ${tripId} no longer belongs to ${mapping.key}`);
      }
      return { tripId, serviceId: String(trip.service_id) };
    });
    const tripsByService = new Map();
    for (const trip of selectedTrips) {
      const list = tripsByService.get(trip.serviceId) ?? [];
      list.push(trip.tripId);
      tripsByService.set(trip.serviceId, list);
    }

    const services = [];
    for (const [serviceId, tripIds] of [...tripsByService].sort(([a], [b]) => a.localeCompare(b))) {
      const windows = [];
      const scheduledTrips = [];
      const stopTimeAccumulator = new Map(
        intermediateCalls.map((call) => [
          call.sequence,
          {
            timedTrips: 0,
            windows: [],
            scheduledTimes: [],
          },
        ]),
      );
      let maxJourneyDurationSeconds = 0;
      for (const tripId of tripIds) {
        const tripCalls = stopTimesByTrip.get(tripId) ?? [];
        if (
          tripCalls.length !== sampleRows.length ||
          stopTimesSignature(tripCalls) !== stopTimesSignature(sampleRows)
        ) {
          throw new Error(
            `GTFS trip ${tripId} no longer matches the reviewed calls for ${mapping.key}`,
          );
        }
        const originTime = tripCalls[0]?.departure_time || tripCalls[0]?.arrival_time;
        const terminalTime = tripCalls.at(-1)?.arrival_time || tripCalls.at(-1)?.departure_time;
        if (!originTime || !terminalTime) {
          throw new Error(
            `GTFS trip ${tripId} has no timed origin/terminal calls for ${mapping.key}`,
          );
        }
        const departureSeconds = gtfsTimeSeconds(originTime);
        const terminalSeconds = gtfsTimeSeconds(terminalTime);
        const duration = terminalSeconds - departureSeconds;
        if (!Number.isInteger(duration) || duration <= 0) {
          throw new Error(`Invalid GTFS journey duration for ${tripId} (${mapping.key})`);
        }
        maxJourneyDurationSeconds = Math.max(maxJourneyDurationSeconds, duration);

        const frequencyRows = frequenciesByTrip.get(tripId) ?? [];
        const tripFrequencyWindows = frequencyRows.map((row) => ({
          startSeconds: gtfsTimeSeconds(row.start_time),
          endSeconds: gtfsTimeSeconds(row.end_time),
          headwaySeconds: Number(row.headway_secs),
          journeyDurationSeconds: duration,
        }));
        if (tripFrequencyWindows.length) windows.push(...tripFrequencyWindows);
        else scheduledTrips.push({ departureSeconds, terminalSeconds });

        if (!gtfsCallIndices) continue;
        for (const nativeCall of intermediateCalls) {
          const nativeIndex = calls.indexOf(nativeCall);
          const gtfsIndex = gtfsCallIndices[nativeIndex];
          const stopTime = timedStopTime(tripCalls[gtfsIndex]);
          if (
            !stopTime ||
            stopTime.arrivalSeconds < departureSeconds ||
            stopTime.departureSeconds > terminalSeconds
          )
            continue;

          const accumulator = stopTimeAccumulator.get(nativeCall.sequence);
          if (!accumulator) continue;
          if (tripFrequencyWindows.length) {
            const arrivalOffset = stopTime.arrivalSeconds - departureSeconds;
            const departureOffset = stopTime.departureSeconds - departureSeconds;
            const callWindows = tripFrequencyWindows.map((window) => ({
              startSeconds: window.startSeconds + arrivalOffset,
              endSeconds: window.endSeconds + departureOffset,
            }));
            if (callWindows.some((window) => window.endSeconds <= window.startSeconds)) continue;
            accumulator.timedTrips += 1;
            accumulator.windows.push(...callWindows);
          } else {
            accumulator.timedTrips += 1;
            accumulator.scheduledTimes.push(stopTime);
          }
        }
      }
      windows.sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds);
      scheduledTrips.sort(
        (a, b) => a.departureSeconds - b.departureSeconds || a.terminalSeconds - b.terminalSeconds,
      );
      const uniqueScheduled = [
        ...new Map(
          scheduledTrips.map((trip) => [`${trip.departureSeconds}:${trip.terminalSeconds}`, trip]),
        ).values(),
      ];
      if (!maxJourneyDurationSeconds || (!windows.length && !uniqueScheduled.length)) continue;
      if (
        windows.some(
          (window) =>
            !Number.isInteger(window.headwaySeconds) ||
            window.headwaySeconds <= 0 ||
            window.endSeconds <= window.startSeconds,
        )
      ) {
        throw new Error(`Invalid GTFS frequency rows for ${mapping.key}, service ${serviceId}`);
      }

      const stopTimeWindows = [...stopTimeAccumulator].flatMap(([sequence, value]) => {
        // Never turn a sample timed call into a service-wide negative fit if another trip in the
        // same service lacks that stop_time. Keep the whole-trip envelope in that case.
        if (value.timedTrips !== tripIds.length) return [];
        const uniqueWindows = [
          ...new Map(
            value.windows
              .sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds)
              .map((window) => [`${window.startSeconds}:${window.endSeconds}`, window]),
          ).values(),
        ];
        const uniqueScheduledTimes = [
          ...new Map(
            value.scheduledTimes.map((time) => [
              `${time.arrivalSeconds}:${time.departureSeconds}`,
              time,
            ]),
          ).values(),
        ];
        return [
          {
            sequence,
            complete: true,
            ...(uniqueWindows.length ? { windows: uniqueWindows } : {}),
            ...(uniqueScheduledTimes.length ? { scheduledTimes: uniqueScheduledTimes } : {}),
          },
        ];
      });

      const exceptionRows = calendarDates.filter((row) => String(row.service_id) === serviceId);
      const exceptions = exceptionRows
        .map((row) => ({ date: row.date, exceptionType: Number(row.exception_type) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      if (
        exceptions.some(
          (row) =>
            !/^\d{8}$/.test(row.date) || (row.exceptionType !== 1 && row.exceptionType !== 2),
        )
      ) {
        throw new Error(`Invalid calendar_dates rows for service ${serviceId}`);
      }
      const serviceDates = calendarForService(
        calendar.find((row) => String(row.service_id) === serviceId),
        serviceId,
        exceptions,
      );
      services.push({
        serviceId,
        ...serviceDates,
        exceptions,
        windows,
        ...(uniqueScheduled.length ? { scheduledTrips: uniqueScheduled } : {}),
        ...(stopTimeWindows.length ? { stopTimeWindows } : {}),
        maxJourneyDurationSeconds,
      });
    }

    if (!services.length) {
      noUsableSchedule += 1;
      continue;
    }
    const profile = {
      source: "td-pt-headway-gtfs",
      revisionDate,
      routeId: mapping.routeId,
      directionId: mapping.directionId,
      origin: { operator, stopId: calls[0].stopId, sequence: calls[0].sequence },
      calls,
      ...(hasVerifiedTerminal ? { terminalSequence: calls.at(-1).sequence } : {}),
      ...(operator === "CTB" ? { journeyToleranceFraction: 0.25 } : { toleranceSeconds: 180 }),
      services,
    };
    const profileStopWindowCount = services.reduce(
      (count, service) => count + (service.stopTimeWindows?.length ?? 0),
      0,
    );
    if (profileStopWindowCount) patternsWithTimedIntermediateCalls += 1;
    timedIntermediateServiceWindows += profileStopWindowCount;
    const priorProfiles = patterns[mapping.key];
    patterns[mapping.key] =
      priorProfiles === undefined
        ? profile
        : [...(Array.isArray(priorProfiles) ? priorProfiles : [priorProfiles]), profile];
    verifiedMappings.push({
      key: mapping.key,
      gtfsRouteId: mapping.routeId,
      directionId: mapping.directionId,
      agencyId: mapping.agencyId,
      routeLongName: mapping.routeLongName,
      originStopId: calls[0].stopId,
      originSequence: calls[0].sequence,
      crosswalkEvidence: mapping.crosswalkEvidence,
    });
  }

  return {
    version: 2,
    source: "Transport Department Headway Information of Public Transport Services (English GTFS)",
    sourceUrl: "https://static.data.gov.hk/td/pt-headway-en/gtfs.zip",
    revisionDate,
    mappingNote,
    coverage: {
      ...coverage,
      mappedSchedules: Object.values(patterns).reduce<number>(
        (count, value) => count + (Array.isArray(value) ? value.length : 1),
        0,
      ),
      noUsableSchedule,
      patternsWithTimedIntermediateCalls,
      timedIntermediateServiceWindows,
    },
    verifiedMappings,
    patterns,
  };
}
