/**
 * Published service hours for a bus pattern, turned into the origin departures for one day.
 *
 * The source is the Transport Department's headway GTFS that the catalogue already carries on
 * each route: a calendar (which weekdays and dates a service runs, with added and removed
 * dates), frequency windows (a start, an end and a headway) and fixed trips. Nothing here is
 * estimated from the network: a route with no such timing has no departures, and the planner
 * says so instead of inventing any.
 *
 * Times are minutes after the service day's midnight in Hong Kong, and may exceed 1440 for a
 * service that runs past midnight.
 */
import type { GtfsPatternSchedule, GtfsServiceCalendar } from "../types.js";

/** Whether a service runs on `date` (`YYYYMMDD`, Hong Kong) and weekday (Sunday 0 to Saturday 6). */
function serviceRunsOn(service: GtfsServiceCalendar, date: string, weekday: number): boolean {
  const exception = service.exceptions?.find((item) => item.date === date);
  if (exception?.exceptionType === 2) return false;
  if (exception?.exceptionType === 1) return true;
  return date >= service.startDate && date <= service.endDate && service.days.includes(weekday);
}

/**
 * The origin departures, in minutes after midnight, on one day, sorted and without repeats.
 * An empty list means the published timing has no service on that day.
 */
export function serviceDeparturesOn(
  schedules: readonly GtfsPatternSchedule[],
  date: string,
  weekday: number,
): number[] {
  const departures = new Set<number>();
  for (const schedule of schedules) {
    for (const service of schedule.services) {
      if (!serviceRunsOn(service, date, weekday)) continue;
      for (const window of service.windows) {
        if (!(window.headwaySeconds > 0)) continue;
        for (
          let seconds = window.startSeconds;
          seconds < window.endSeconds;
          seconds += window.headwaySeconds
        ) {
          departures.add(seconds / 60);
        }
      }
      for (const trip of service.scheduledTrips ?? []) {
        departures.add(trip.departureSeconds / 60);
      }
    }
  }
  return [...departures].sort((a, b) => a - b);
}

/**
 * The first departure at or after `atMin`, from a sorted list, or null when none is left today.
 */
export function nextDeparture(departures: readonly number[], atMin: number): number | null {
  let low = 0;
  let high = departures.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (departures[mid]! < atMin) low = mid + 1;
    else high = mid;
  }
  return low < departures.length ? departures[low]! : null;
}
