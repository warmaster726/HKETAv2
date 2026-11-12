/**
 * Verified Transport Department GTFS → KMB service_type crosswalks.
 *
 * The GTFS route IDs are not KMB ETA service_type IDs. These 84M mappings were established by
 * comparing TD trip stop sequences with KMB's route-stop API before schedule evidence is built.
 * Extend this table only after making the same sequence-level comparison for another pattern.
 */
export const KMB_GTFS_MAPPINGS = [
  {
    key: "KMB:84M:O:1",
    routeId: "1349",
    directionId: "1",
    expectedRouteName: "PEAK HOURS SERVICE",
    originStopId: "36D7B643B6B5680A",
    originSequence: 1,
    crosswalkEvidence: {
      kmbStopCount: 15,
      gtfsTripId: "1349-1-287-0600",
      gtfsStopCount: 16,
      matchedBoardingCalls: 15,
      note: "The 15 KMB calls match the first 15 GTFS calls in order; GTFS call 16 is Lok Fu Bus Terminus with pickup_type=1 (drop-off-only).",
    },
  },
  {
    key: "KMB:84M:O:2",
    routeId: "1000634",
    directionId: "1",
    expectedRouteName: "CIRCULAR",
    originStopId: "36D7B643B6B5680A",
    originSequence: 1,
    crosswalkEvidence: {
      kmbStopCount: 42,
      gtfsTripId: "1000634-1-287-1005",
      gtfsStopCount: 42,
      matchedBoardingCalls: 42,
      note: "The ordered circular sequence and Chevalier Garden return match; at call 16 both feeds name Wong Tai Sin BBI, with coordinates about 117 m apart within the interchange.",
    },
  },
  {
    key: "KMB:84M:O:3",
    routeId: "1349",
    directionId: "2",
    expectedRouteName: "PEAK HOURS SERVICE",
    originStopId: "8569ED53DDB3A570",
    originSequence: 1,
    crosswalkEvidence: {
      kmbStopCount: 18,
      gtfsTripId: "1349-2-287-0615",
      gtfsStopCount: 18,
      matchedBoardingCalls: 18,
      note: "The reverse sequence and Chevalier Garden endpoint match; at call 2 KMB says Wing Kwong College and GTFS says Lung Cheung Govt. Sec. School, with coordinates about 7 m apart.",
    },
  },
];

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
  return values.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])));
}

/** Parse only selected trips from the large stop_times table without materializing every row. */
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

function gtfsTimeSeconds(value) {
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
    const days = dayNames.flatMap((day, index) => row[day] === "1" ? [index] : []);
    return { days, startDate: row.start_date, endDate: row.end_date };
  }
  // GTFS allows calendar_dates.txt to define a service with no weekly calendar at all.
  if (!exceptions.length) throw new Error(`GTFS has no calendar or date exceptions for service_id ${serviceId}`);
  const dates = exceptions.map((exception) => exception.date).sort();
  return { days: [], startDate: dates[0], endDate: dates.at(-1) };
}

/** Build the compact schedule object attached to KMB route catalogue rows. */
export function buildKmbGtfsSchedules({
  routes,
  trips,
  frequencies,
  calendar,
  calendarDates,
  stopTimes,
  kmbCalls,
  revisionDate,
}) {
  const patterns = {};
  const verifiedMappings = [];
  const stopTimesByTrip = new Map();
  for (const row of stopTimes ?? []) {
    const rows = stopTimesByTrip.get(row.trip_id) ?? [];
    rows.push(row);
    stopTimesByTrip.set(row.trip_id, rows);
  }
  for (const rows of stopTimesByTrip.values()) rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
  for (const mapping of KMB_GTFS_MAPPINGS) {
    const route = routes.find((row) => row.route_id === mapping.routeId);
    if (!route || route.agency_id !== "KMB" || route.route_short_name !== "84M") {
      throw new Error(`GTFS route ${mapping.routeId} is not the expected KMB 84M route`);
    }
    if (!route.route_long_name.toUpperCase().includes(mapping.expectedRouteName)) {
      throw new Error(`GTFS route ${mapping.routeId} no longer matches ${mapping.expectedRouteName}`);
    }

    const selectedTrips = trips.filter((row) => {
      if (row.route_id !== mapping.routeId) return false;
      const fields = row.trip_id.split("-");
      return fields[1] === mapping.directionId;
    });
    if (!selectedTrips.length) throw new Error(`No trips for ${mapping.key} in GTFS trips.txt`);
    if (!mapping.crosswalkEvidence?.gtfsTripId || !selectedTrips.some((row) => row.trip_id === mapping.crosswalkEvidence.gtfsTripId)) {
      throw new Error(`Sequence-evidence trip ${mapping.crosswalkEvidence?.gtfsTripId ?? "(missing)"} is absent for ${mapping.key}`);
    }

    const orderedKmbCalls = [...(kmbCalls?.[mapping.key] ?? [])]
      .map((call) => ({sequence: Number(call.sequence), stopId: String(call.stopId)}))
      .sort((a, b) => a.sequence - b.sequence);
    if (orderedKmbCalls.length !== mapping.crosswalkEvidence.kmbStopCount ||
      mapping.crosswalkEvidence.kmbStopCount !== mapping.crosswalkEvidence.matchedBoardingCalls ||
      orderedKmbCalls.some((call, index) => call.sequence !== index + 1 || !call.stopId) ||
      orderedKmbCalls[0]?.stopId !== mapping.originStopId) {
      throw new Error(`KMB route-stop calls no longer match the reviewed crosswalk for ${mapping.key}`);
    }
    const sampleRows = stopTimesByTrip.get(mapping.crosswalkEvidence.gtfsTripId) ?? [];
    if (sampleRows.length !== mapping.crosswalkEvidence.gtfsStopCount ||
      sampleRows.some((row, index) => Number(row.stop_sequence) !== index + 1)) {
      throw new Error(`GTFS stop_times calls no longer match the reviewed sample for ${mapping.key}`);
    }
    const sampleSequence = sampleRows.map((row) => row.stop_id).join("|");

    const tripsByService = new Map();
    for (const trip of selectedTrips) {
      const serviceId = String(trip.service_id);
      const fields = trip.trip_id.split("-");
      // TD's current 84M trip IDs encode route-direction-service; fail closed if that format or
      // the explicitly verified direction mapping changes rather than silently cross-wiring it.
      if (fields[0] !== mapping.routeId || fields[1] !== mapping.directionId || fields[2] !== serviceId) {
        throw new Error(`Unexpected trip_id ${trip.trip_id} for ${mapping.key}`);
      }
      const list = tripsByService.get(serviceId) ?? [];
      list.push(trip);
      tripsByService.set(serviceId, list);
    }

    const services = [];
    for (const [serviceId, serviceTrips] of [...tripsByService].sort(([a], [b]) => a.localeCompare(b))) {
      const tripIds = new Set(serviceTrips.map((trip) => trip.trip_id));
      const frequencyRows = frequencies.filter((row) => tripIds.has(row.trip_id));
      const journeyDurationByTrip = new Map();
      let maxJourneyDurationSeconds = 0;
      for (const tripId of new Set(frequencyRows.map((row) => row.trip_id))) {
        const calls = stopTimesByTrip.get(tripId) ?? [];
        if (calls.length !== sampleRows.length || calls.map((row) => row.stop_id).join("|") !== sampleSequence) {
          throw new Error(`Frequency trip ${tripId} no longer matches the reviewed calls for ${mapping.key}`);
        }
        const originTime = calls[0]?.departure_time || calls[0]?.arrival_time;
        const terminalTime = calls.at(-1)?.arrival_time || calls.at(-1)?.departure_time;
        if (!originTime || !terminalTime) throw new Error(`Frequency trip ${tripId} has no timed origin/terminal calls`);
        const duration = gtfsTimeSeconds(terminalTime) - gtfsTimeSeconds(originTime);
        if (!Number.isInteger(duration) || duration <= 0) throw new Error(`Invalid trip duration for ${tripId}`);
        journeyDurationByTrip.set(tripId, duration);
        maxJourneyDurationSeconds = Math.max(maxJourneyDurationSeconds, duration);
      }
      if (!maxJourneyDurationSeconds) throw new Error(`No trip duration evidence for ${mapping.key}, service ${serviceId}`);
      const windows = frequencyRows
        .map((row) => {
          const journeyDurationSeconds = journeyDurationByTrip.get(row.trip_id);
          if (!journeyDurationSeconds) throw new Error(`No trip duration evidence for ${row.trip_id}`);
          return {
            startSeconds: gtfsTimeSeconds(row.start_time),
            endSeconds: gtfsTimeSeconds(row.end_time),
            headwaySeconds: Number(row.headway_secs),
            journeyDurationSeconds,
          };
        })
        .sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds);
      if (!windows.length || windows.some((window) =>
        !Number.isInteger(window.headwaySeconds) || window.headwaySeconds <= 0 || window.endSeconds <= window.startSeconds
      )) {
        throw new Error(`Invalid or missing frequency rows for ${mapping.key}, service ${serviceId}`);
      }
      const exceptionRows = calendarDates.filter((row) => String(row.service_id) === serviceId);
      const exceptions = exceptionRows
        .map((row) => ({ date: row.date, exceptionType: Number(row.exception_type) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      if (exceptions.some((row) => !/^\d{8}$/.test(row.date) || (row.exceptionType !== 1 && row.exceptionType !== 2))) {
        throw new Error(`Invalid calendar_dates rows for service ${serviceId}`);
      }
      const serviceDates = calendarForService(calendar.find((row) => String(row.service_id) === serviceId), serviceId, exceptions);
      services.push({ serviceId, ...serviceDates, exceptions, windows, maxJourneyDurationSeconds });
    }

    patterns[mapping.key] = {
      source: "td-pt-headway-gtfs",
      revisionDate,
      routeId: mapping.routeId,
      directionId: mapping.directionId,
      origin: { operator: "KMB", stopId: mapping.originStopId, sequence: mapping.originSequence },
      calls: orderedKmbCalls,
      ...(orderedKmbCalls.length === sampleRows.length
        ? {terminalSequence: orderedKmbCalls.at(-1).sequence}
        : {}),
      toleranceSeconds: 180,
      services,
    };
    verifiedMappings.push({
      key: mapping.key,
      gtfsRouteId: mapping.routeId,
      directionId: mapping.directionId,
      routeLongName: route.route_long_name,
      originStopId: mapping.originStopId,
      originSequence: mapping.originSequence,
      crosswalkEvidence: mapping.crosswalkEvidence,
    });
  }

  return {
    version: 1,
    source: "Transport Department Headway Information of Public Transport Services (English GTFS)",
    sourceUrl: "https://static.data.gov.hk/td/pt-headway-en/gtfs.zip",
    revisionDate,
    mappingNote: "GTFS route IDs are not KMB service_types. Only reviewed KMB/GTFS ordered-stop crosswalks are mapped; current KMB calls are recorded per profile. Origin and terminal windows use GTFS times; intermediate calls use a conservative whole-trip feasible envelope because stop_times has no intermediate times.",
    verifiedMappings,
    patterns,
  };
}
