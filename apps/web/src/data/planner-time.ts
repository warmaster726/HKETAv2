/**
 * Clock times for the trip planner, in Hong Kong time.
 *
 * The search works in minutes from "now", so a chosen "HH:MM" becomes an offset from now. Hong
 * Kong keeps no daylight saving, so the zone is a fixed UTC+8. A time earlier than now is not a
 * valid start: the planner says so rather than quietly planning for tomorrow.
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

export type ClockOffset = { ok: true; offsetMin: number } | { ok: false; reason: "invalid" | "past" };

/** How many minutes from now a chosen clock time is. Earlier than now is `past`. */
export function clockOffset(value: string, nowMs: number): ClockOffset {
  const target = parseClock(value);
  if (target === null) return { ok: false, reason: "invalid" };
  const offsetMin = target - hongKongMinutesOfDay(nowMs);
  if (offsetMin < 0) return { ok: false, reason: "past" };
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
