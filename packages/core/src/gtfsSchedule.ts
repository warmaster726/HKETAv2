import type { GtfsPatternSchedule } from "./types.js";

export type GtfsScheduleFit = "supported" | "outside-window" | "not-applicable";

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
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)))).getUTCDay();
}

/** `null` means the feed does not cover that date; false is an explicit no-service result. */
function serviceRunsOn(
  service: GtfsPatternSchedule["services"][number],
  date: string,
): boolean | null {
  // A date-specific GTFS addition overrides the weekly calendar even beyond its range; a
  // removal overrides a running weekday inside the calendar range.
  const exception = service.exceptions?.find((row) => row.date === date);
  if (exception) return exception.exceptionType === 1;
  if (date < service.startDate || date > service.endDate) return null;
  return service.days.includes(weekdayOf(date));
}

/**
 * Compare an ETA only with an official GTFS window for the exact KMB origin call.
 *
 * `frequencies.txt` describes origin departures, not timetable times at every stop. A match
 * supports that pattern's schedule; a miss says only that the published schedule does not
 * cover this origin/time. Neither result proves whether a vehicle did or did not operate.
 */
export function evaluateGtfsSchedule(
  schedule: GtfsPatternSchedule | undefined,
  observation: GtfsScheduleObservation,
): GtfsScheduleFit {
  if (!schedule || !observation.etaIso || observation.seq == null || !schedule.services.length) {
    return "not-applicable";
  }
  if (
    observation.stop.operator !== schedule.origin.operator ||
    observation.stop.stopId !== schedule.origin.stopId ||
    observation.seq !== schedule.origin.sequence
  ) {
    return "not-applicable";
  }
  const clock = clockInHongKong(observation.etaIso);
  if (!clock) return "not-applicable";

  // GTFS permits service times past midnight (for example 25:10). Try the event's calendar
  // date and the preceding service date, plus any further day the feed's window requires.
  const latestEnd = Math.max(0, ...schedule.services.flatMap((service) => service.windows.map((window) => window.endSeconds)));
  const lookbackDays = Math.min(3, Math.max(1, Math.ceil(latestEnd / SECONDS_PER_DAY)));
  let covered = false;
  let activeWindow = false;
  const tolerance = Math.max(0, schedule.toleranceSeconds ?? 0);

  for (let back = 0; back <= lookbackDays; back += 1) {
    const serviceDate = shiftDate(clock.date, -back);
    const eventSeconds = clock.seconds + back * SECONDS_PER_DAY;
    for (const service of schedule.services) {
      const serviceLatestEnd = Math.max(0, ...service.windows.map((window) => window.endSeconds));
      // A previous service date only covers a post-midnight ETA if its schedule could extend
      // to that clock time. Otherwise a valid calendar from yesterday must not make today's
      // out-of-range date look covered.
      if (back > 0 && eventSeconds > serviceLatestEnd + tolerance) continue;
      const hasCalendarRange = serviceDate >= service.startDate && serviceDate <= service.endDate;
      const exception = service.exceptions?.find((row) => row.date === serviceDate);
      if (hasCalendarRange || exception?.exceptionType === 1) covered = true;
      if (serviceRunsOn(service, serviceDate) !== true) continue;
      for (const window of service.windows) {
        if (
          eventSeconds >= window.startSeconds - tolerance &&
          eventSeconds < window.endSeconds + tolerance
        ) {
          activeWindow = true;
        }
      }
    }
  }

  if (activeWindow) return "supported";
  return covered ? "outside-window" : "not-applicable";
}
