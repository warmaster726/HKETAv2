import type { GtfsPatternSchedule, GtfsServiceCalendar } from "./types.js";

export type GtfsScheduleFit = "supported" | "outside-window" | "not-applicable";

export type GtfsScheduleEvidenceBasis =
  "origin-window" | "terminal-window" | "stop-window" | "route-envelope";

export interface GtfsScheduleEvaluation {
  fit: GtfsScheduleFit;
  basis: GtfsScheduleEvidenceBasis;
}

export interface GtfsScheduleObservation {
  stop: { operator: string; stopId: string };
  seq: number | null;
  etaIso: string | null;
}

const HK_CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Hong_Kong",
  calendar: "gregory",
  numberingSystem: "latn",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const SECONDS_PER_DAY = 24 * 60 * 60;

function clockInHongKong(value: string): { date: string; seconds: number } | null {
  // A timestamp without a zone would be interpreted in the device's zone, not Hong Kong's.
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const parts = Object.fromEntries(
    HK_CLOCK.formatToParts(timestamp).map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  if (![year, month, day, hour, minute, second].every(Number.isFinite)) return null;
  return {
    date: `${String(year).padStart(4, "0")}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}`,
    seconds: hour * 3600 + minute * 60 + second,
  };
}

function shiftDate(date: string, days: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6, 8));
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return `${String(shifted.getUTCFullYear()).padStart(4, "0")}${String(shifted.getUTCMonth() + 1).padStart(2, "0")}${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

function weekdayOf(date: string): number {
  return new Date(
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))),
  ).getUTCDay();
}

/** `null` means the feed does not cover that date; false is an explicit no-service result. */
function serviceRunsOn(service: GtfsServiceCalendar, date: string): boolean | null {
  // A date-specific GTFS addition overrides the weekly calendar even beyond its range; a
  // removal overrides a running weekday inside the calendar range.
  const exception = service.exceptions?.find((row) => row.date === date);
  if (exception) return exception.exceptionType === 1;
  if (date < service.startDate || date > service.endDate) return null;
  return service.days.includes(weekdayOf(date));
}

function scheduleEndForObservation(
  service: GtfsServiceCalendar,
  atOrigin: boolean,
  atTerminal: boolean,
  sequence?: number,
): number {
  if (!atOrigin && !atTerminal && sequence !== undefined) {
    const stopWindow = service.stopTimeWindows?.find(
      (row) => row.sequence === sequence && row.complete,
    );
    if (stopWindow) {
      const stopEnd = Math.max(
        0,
        ...(stopWindow.windows ?? []).map((window) => window.endSeconds),
        ...(stopWindow.scheduledTimes ?? []).map((trip) => trip.departureSeconds),
      );
      if (stopEnd > 0) return stopEnd;
    }
  }
  const frequencyEnd = Math.max(
    0,
    ...service.windows.map((window) => {
      if (atOrigin) return window.endSeconds;
      const duration = atTerminal
        ? (window.journeyDurationSeconds ?? service.maxJourneyDurationSeconds ?? 0)
        : (service.maxJourneyDurationSeconds ?? 0);
      return window.endSeconds + duration;
    }),
  );
  const fixedTripEnd = Math.max(
    0,
    ...(service.scheduledTrips ?? []).map((trip) =>
      atOrigin ? trip.departureSeconds : trip.terminalSeconds,
    ),
  );
  return Math.max(frequencyEnd, fixedTripEnd);
}

/**
 * A relative allowance scales with the scheduled journey instead of pretending every route
 * runs with the same absolute delay. Prefer the longest duration available for this service.
 */
function toleranceForService(
  schedule: GtfsPatternSchedule,
  service: GtfsServiceCalendar,
): number | null {
  const tripDurations = [
    ...service.windows.map((window) => window.journeyDurationSeconds ?? 0),
    ...(service.scheduledTrips ?? []).map((trip) => trip.terminalSeconds - trip.departureSeconds),
    service.maxJourneyDurationSeconds ?? 0,
  ].filter((duration) => Number.isFinite(duration) && duration > 0);
  const journeySeconds = Math.max(0, ...tripDurations);
  const fraction = Math.max(0, schedule.journeyToleranceFraction ?? 0);
  if (fraction > 0 && journeySeconds <= 0 && (schedule.toleranceSeconds ?? 0) <= 0) return null;
  return Math.max(0, schedule.toleranceSeconds ?? 0, Math.round(journeySeconds * fraction));
}

/**
 * Compare a native ETA with the official service profile at a reviewed route call.
 *
 * GTFS frequencies provide headway windows; trips without a frequency row provide exact
 * origin/terminal times. At an intermediate call, complete raw stop_times windows are used only
 * when every trip in the active service has a usable timepoint at that mapped call. Otherwise
 * that service keeps the conservative whole-trip envelope. The result is schedule evidence, not
 * vehicle identity or proof of operation.
 */
export function evaluateGtfsScheduleEvidence(
  schedule: GtfsPatternSchedule | undefined,
  observation: GtfsScheduleObservation,
): GtfsScheduleEvaluation {
  if (!schedule || !observation.etaIso || observation.seq == null || !schedule.services.length) {
    return { fit: "not-applicable", basis: "route-envelope" };
  }
  // KMB and LWB use the same native stop-ID namespace, so a reviewed profile can be used from
  // either side. Citybus has its own namespace and must match CTB exactly.
  const sameStopNamespace =
    observation.stop.operator === schedule.origin.operator ||
    ((observation.stop.operator === "KMB" || observation.stop.operator === "LWB") &&
      (schedule.origin.operator === "KMB" || schedule.origin.operator === "LWB"));
  if (!sameStopNamespace) return { fit: "not-applicable", basis: "route-envelope" };

  const atOrigin =
    observation.stop.stopId === schedule.origin.stopId &&
    observation.seq === schedule.origin.sequence;
  const mappedCall = schedule.calls?.find((call) => call.sequence === observation.seq);
  if (schedule.calls) {
    if (!mappedCall || mappedCall.stopId !== observation.stop.stopId) {
      return { fit: "not-applicable", basis: "route-envelope" };
    }
  } else if (!atOrigin) {
    // Older/manual profiles can still be checked at their explicit origin, but never projected
    // to a call whose native stop identity was not verified.
    return { fit: "not-applicable", basis: "route-envelope" };
  }

  const atTerminal = !atOrigin && schedule.terminalSequence === observation.seq;
  const atIntermediate = !atOrigin && !atTerminal;
  const positionBasis: GtfsScheduleEvidenceBasis = atOrigin
    ? "origin-window"
    : atTerminal
      ? "terminal-window"
      : "route-envelope";
  if (
    (atIntermediate || atTerminal) &&
    schedule.services.some(
      (service) =>
        (!service.windows.length && !service.scheduledTrips?.length) ||
        !Number.isFinite(service.maxJourneyDurationSeconds) ||
        service.maxJourneyDurationSeconds! <= 0,
    )
  ) {
    // A missing duration makes the profile incomplete: do not call another pattern outside a
    // feasible range simply because this service has no usable origin-to-terminal evidence.
    return { fit: "not-applicable", basis: positionBasis };
  }

  const clock = clockInHongKong(observation.etaIso);
  if (!clock) return { fit: "not-applicable", basis: positionBasis };
  const sequence = atIntermediate ? observation.seq : undefined;
  const toleranceByService = new Map(
    schedule.services.map((service) => [service, toleranceForService(schedule, service)]),
  );
  const latestEnd = Math.max(
    0,
    ...schedule.services.map(
      (service) =>
        scheduleEndForObservation(service, atOrigin, atTerminal, sequence) +
        (toleranceByService.get(service) ?? 0),
    ),
  );
  // GTFS permits service times past midnight (for example 25:10). Try the event's calendar
  // date and preceding service date, plus any further day the profile's trip duration requires.
  const lookbackDays = Math.min(3, Math.max(1, Math.ceil(latestEnd / SECONDS_PER_DAY)));
  let covered = false;
  let evaluableService = false;
  let activeWindow = false;
  let usedStopTimeWindow = false;
  let usedRouteEnvelope = false;

  for (let back = 0; back <= lookbackDays; back += 1) {
    const serviceDate = shiftDate(clock.date, -back);
    const eventSeconds = clock.seconds + back * SECONDS_PER_DAY;
    for (const service of schedule.services) {
      const serviceTolerance = toleranceByService.get(service);
      const serviceLatestEnd = scheduleEndForObservation(service, atOrigin, atTerminal, sequence);
      // A previous service date only covers a post-midnight ETA if its schedule could reach this
      // call by that clock time. A calendar from yesterday must not cover today's unrelated time.
      if (back > 0 && eventSeconds > serviceLatestEnd + (serviceTolerance ?? 0)) continue;
      const hasCalendarRange = serviceDate >= service.startDate && serviceDate <= service.endDate;
      const exception = service.exceptions?.find((row) => row.date === serviceDate);
      if ((service.days.length > 0 && hasCalendarRange) || exception) covered = true;
      if (serviceTolerance == null) continue;
      evaluableService = true;
      if (serviceRunsOn(service, serviceDate) !== true) continue;

      const stopTimeWindow = atIntermediate
        ? service.stopTimeWindows?.find((row) => row.sequence === observation.seq && row.complete)
        : undefined;
      const hasCompleteStopTimeWindow = Boolean(
        stopTimeWindow &&
        ((stopTimeWindow.windows?.length ?? 0) > 0 ||
          (stopTimeWindow.scheduledTimes?.length ?? 0) > 0),
      );
      if (atIntermediate && hasCompleteStopTimeWindow) {
        usedStopTimeWindow = true;
        for (const window of stopTimeWindow!.windows ?? []) {
          if (
            eventSeconds >= window.startSeconds - serviceTolerance &&
            eventSeconds < window.endSeconds + serviceTolerance
          )
            activeWindow = true;
        }
        for (const trip of stopTimeWindow!.scheduledTimes ?? []) {
          if (
            eventSeconds >= trip.arrivalSeconds - serviceTolerance &&
            eventSeconds <= trip.departureSeconds + serviceTolerance
          )
            activeWindow = true;
        }
        // This service has complete per-stop timing, so do not broaden its evidence back out to
        // its origin-to-terminal envelope at this call.
        continue;
      }
      if (atIntermediate) usedRouteEnvelope = true;

      for (const window of service.windows) {
        const duration = atOrigin
          ? 0
          : atTerminal
            ? (window.journeyDurationSeconds ?? service.maxJourneyDurationSeconds ?? 0)
            : (service.maxJourneyDurationSeconds ?? 0);
        const start = atTerminal ? window.startSeconds + duration : window.startSeconds;
        const end = window.endSeconds + duration;
        if (eventSeconds >= start - serviceTolerance && eventSeconds < end + serviceTolerance)
          activeWindow = true;
      }

      for (const trip of service.scheduledTrips ?? []) {
        if (atOrigin) {
          if (
            eventSeconds >= trip.departureSeconds - serviceTolerance &&
            eventSeconds <= trip.departureSeconds + serviceTolerance
          )
            activeWindow = true;
        } else if (atTerminal) {
          if (
            eventSeconds >= trip.terminalSeconds - serviceTolerance &&
            eventSeconds <= trip.terminalSeconds + serviceTolerance
          )
            activeWindow = true;
        } else if (
          eventSeconds >= trip.departureSeconds - serviceTolerance &&
          eventSeconds <= trip.terminalSeconds + serviceTolerance
        ) {
          // There are no invented per-call times here; this only says the time is feasible
          // somewhere between the scheduled origin departure and terminal arrival.
          activeWindow = true;
        }
      }
    }
  }

  const basis: GtfsScheduleEvidenceBasis = atOrigin
    ? "origin-window"
    : atTerminal
      ? "terminal-window"
      : usedStopTimeWindow && !usedRouteEnvelope
        ? "stop-window"
        : "route-envelope";
  const fit: GtfsScheduleFit = activeWindow
    ? "supported"
    : covered && evaluableService
      ? "outside-window"
      : "not-applicable";
  return { fit, basis };
}

export function evaluateGtfsSchedule(
  schedule: GtfsPatternSchedule | undefined,
  observation: GtfsScheduleObservation,
): GtfsScheduleFit {
  return evaluateGtfsScheduleEvidence(schedule, observation).fit;
}
