import holidayCalendar from "./data/public-holidays.json" with { type: "json" };

/**
 * Hong Kong's general holidays — the government's own calendar.
 *
 * New Lantao Bus is the one operator whose price depends on the day: it publishes a `fareHoliday`
 * beside its weekday fare, and charges it on Sundays and public holidays. "Public holiday" is not
 * derivable from anything the app already holds, and guessing it (a Sunday, a fixed date, "the
 * first of the month") would charge the wrong price on a day the rider would notice. So the list
 * is the 1823.gov.hk calendar — the same one the government prints — checked in here.
 *
 * Generated from https://www.1823.gov.hk/common/ical/en.ics by `scripts/build-holidays.mts`; the
 * feed carries the current year and the two around it, so refreshing it once a year is enough.
 * Beyond the last date in this list the app falls back to Sunday-only, which is what NLB charges
 * on any day that is not a Sunday only a few times a year — and it never invents a holiday.
 */
interface PublicHolidaySourceData {
  schemaVersion: 1;
  source: string;
  capturedAt: string | null;
  holidays: string[];
}

const PUBLIC_HOLIDAY_DATA = holidayCalendar as PublicHolidaySourceData;
const DEFAULT_PUBLIC_HOLIDAYS: ReadonlySet<string> = new Set(PUBLIC_HOLIDAY_DATA.holidays);

/** Source-fetch time recorded by `npm run data:holidays`; null means not recorded. */
export const PUBLIC_HOLIDAY_CAPTURED_AT: string | null = PUBLIC_HOLIDAY_DATA.capturedAt;

/** The data-only calendar currently active in this runtime; code owns how dates are interpreted. */
let PUBLIC_HOLIDAYS: ReadonlySet<string> = DEFAULT_PUBLIC_HOLIDAYS;

/** The data-only calendar as a sorted list, suitable for runtime snapshot publication. */
export function publicHolidayDates(): string[] {
  return [...PUBLIC_HOLIDAYS].sort();
}

/** Replace the dates only; the Hong Kong time-zone and Sunday rules stay in application code. */
export function configurePublicHolidayDates(days: readonly string[]): void {
  const normalized = days.map((day) => day.trim());
  if (normalized.length === 0 || normalized.some((day) => !/^\d{4}-\d{2}-\d{2}$/.test(day))) {
    throw new Error("Public holiday calendar must contain ISO YYYY-MM-DD dates");
  }
  if (new Set(normalized).size !== normalized.length) {
    throw new Error("Public holiday calendar contains duplicate dates");
  }
  for (const day of normalized) {
    const parsed = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
      throw new Error(`Invalid public holiday date: ${day}`);
    }
  }
  PUBLIC_HOLIDAYS = new Set(normalized);
}

/** Restore the shipped fallback after a rejected runtime snapshot or in isolated tests. */
export function resetPublicHolidayDates(): void {
  PUBLIC_HOLIDAYS = DEFAULT_PUBLIC_HOLIDAYS;
}

/** The date in Hong Kong, as `YYYY-MM-DD` — the day the fare belongs to, not the UTC day. */
export function hongKongDay(now: number | Date): string {
  const at = typeof now === "number" ? new Date(now) : now;
  // en-CA gives exactly this shape, in the zone asked for.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** Is this day one the government lists as a general holiday? */
export function isPublicHoliday(day: string): boolean {
  return PUBLIC_HOLIDAYS.has(day);
}

/**
 * Is this a day New Lantao Bus charges its holiday fare?
 *
 * Every Sunday and every public holiday. Saturdays are not: NLB's holiday fare is the Sunday and
 * public-holiday price, and a Saturday rider pays the ordinary one.
 */
export function isHolidayFareDay(now: number | Date): boolean {
  const day = hongKongDay(now);
  if (isPublicHoliday(day)) return true;
  // Weekday of the Hong Kong date. Parsed as UTC midnight so no zone can move it.
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0;
}

/** The days the list covers, for a test to check it has not run out. */
export function holidayCoverage(): { first: string; last: string; count: number } {
  const days = [...PUBLIC_HOLIDAYS].sort();
  return { first: days[0]!, last: days[days.length - 1]!, count: days.length };
}
