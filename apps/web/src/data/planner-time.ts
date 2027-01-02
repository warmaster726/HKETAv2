/**
 * Clock times for the trip planner, in Hong Kong time.
 *
 * The search works in minutes from "now", so a chosen "HH:MM" becomes an offset from now. Hong
 * Kong keeps no daylight saving, so the zone is a fixed UTC+8. A time earlier than now is simply
 * the next occurrence of that clock time (normally tomorrow); only malformed text is refused.
 */

const HK_OFFSET_MIN = 8 * 60;
const DAY_MIN = 24 * 60;

/** Minutes past midnight in Hong Kong at `nowMs`. */
export function hongKongMinutesOfDay(nowMs: number): number {
  const minutes = Math.floor(nowMs / 60_000) + HK_OFFSET_MIN;
  return ((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN;
}

/** Minutes past midnight for an "HH:MM" value, or null when it is not a clock time. */
export function parseClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export type ClockOffset = { ok: true; offsetMin: number } | { ok: false; reason: "invalid" };

/**
 * How many minutes from now a chosen clock time is. A time that has already passed today is
 * treated as the next day's occurrence of that time, so any valid "HH:MM" is bookable.
 */
export function clockOffset(value: string, nowMs: number): ClockOffset {
  const target = parseClock(value);
  if (target === null) return { ok: false, reason: "invalid" };
  let offsetMin = target - hongKongMinutesOfDay(nowMs);
  if (offsetMin < 0) offsetMin += DAY_MIN;
  return { ok: true, offsetMin };
}

/** The Hong Kong clock time `offsetMin` minutes from `nowMs`, as "HH:MM". */
export function clockAt(offsetMin: number, nowMs: number): string {
  const minutes =
    (((hongKongMinutesOfDay(nowMs) + Math.round(offsetMin)) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/** Hong Kong clock time at `nowMs`, in minutes after midnight, with its fraction. */
export function hongKongClockMin(nowMs: number): number {
  return (((nowMs / 60_000 + HK_OFFSET_MIN) % DAY_MIN) + DAY_MIN) % DAY_MIN;
}

/** The Hong Kong calendar day at `nowMs`: `YYYYMMDD` and the weekday (Sunday 0 to Saturday 6). */
export function hongKongDay(nowMs: number): { date: string; weekday: number } {
  const shifted = new Date(nowMs + HK_OFFSET_MIN * 60_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return { date: `${year}${month}${day}`, weekday: shifted.getUTCDay() };
}
