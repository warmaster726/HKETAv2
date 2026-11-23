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
const PUBLIC_HOLIDAYS: ReadonlySet<string> = new Set([
  "2025-01-01", // The first day of January
  "2025-01-29", // Lunar New Year’s Day
  "2025-01-30", // The second day of Lunar New Year
  "2025-01-31", // The third day of Lunar New Year
  "2025-04-04", // Ching Ming Festival
  "2025-04-18", // Good Friday
  "2025-04-19", // The day following Good Friday
  "2025-04-21", // Easter Monday
  "2025-05-01", // Labour Day
  "2025-05-05", // The Birthday of the Buddha
  "2025-05-31", // Tuen Ng Festival
  "2025-07-01", // Hong Kong Special Administrative Region Establishment Day
  "2025-10-01", // National Day
  "2025-10-07", // The day following the Chinese Mid-Autumn Festival
  "2025-10-29", // Chung Yeung Festival
  "2025-12-25", // Christmas Day
  "2025-12-26", // The first weekday after Christmas Day
  "2026-01-01", // The first day of January
  "2026-02-17", // Lunar New Year’s Day
  "2026-02-18", // The second day of Lunar New Year
  "2026-02-19", // The third day of Lunar New Year
  "2026-04-03", // Good Friday
  "2026-04-04", // The day following Good Friday
  "2026-04-06", // The day following Ching Ming Festival
  "2026-04-07", // The day following Easter Monday
  "2026-05-01", // Labour Day
  "2026-05-25", // The day following the Birthday of the Buddha
  "2026-06-19", // Tuen Ng Festival
  "2026-07-01", // Hong Kong Special Administrative Region Establishment Day
  "2026-09-26", // The day following the Chinese Mid-Autumn Festival
  "2026-10-01", // National Day
  "2026-10-19", // The day following Chung Yeung Festival
  "2026-12-25", // Christmas Day
  "2026-12-26", // The first weekday after Christmas Day
  "2027-01-01", // The first day of January
  "2027-02-06", // Lunar New Year's Day
  "2027-02-08", // The third day of Lunar New Year
  "2027-02-09", // The fourth day of Lunar New Year
  "2027-03-26", // Good Friday
  "2027-03-27", // The day following Good Friday
  "2027-03-29", // Easter Monday
  "2027-04-05", // Ching Ming Festival
  "2027-05-01", // Labour Day
  "2027-05-13", // The Birthday of the Buddha
  "2027-06-09", // Tuen Ng Festival
  "2027-07-01", // Hong Kong Special Administrative Region Establishment Day
  "2027-09-16", // The day following the Chinese Mid-Autumn Festival
  "2027-10-01", // National Day
  "2027-10-08", // Chung Yeung Festival
  "2027-12-25", // Christmas Day
  "2027-12-27", // The first weekday after Christmas Day
]);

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
