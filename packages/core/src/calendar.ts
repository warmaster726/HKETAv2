import { HK_HOLIDAYS } from "./data/hk-holidays.js";

const hkDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Hong_Kong",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
});

/** NLB holiday fares apply on Sundays and general holidays, not ordinary Saturdays. */
export function isHongKongHoliday(now: Date = new Date()): boolean {
  const parts = hkDate.formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const key = `${part("year")}${part("month")}${part("day")}`;
  return part("weekday") === "Sun" || HK_HOLIDAYS.has(key);
}
