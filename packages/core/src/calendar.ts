import { isHolidayFareDay } from "@hkbus/domain";
/** Date-object adapter for the shared Hong Kong Sunday/general-holiday rule. */
export function isHongKongHoliday(now: Date = new Date()): boolean {
  return isHolidayFareDay(now.getTime());
}
