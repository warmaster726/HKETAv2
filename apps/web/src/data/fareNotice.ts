import { hongKongDay, type Lang } from "@hkbus/core";

/**
 * The fare-adjustment popup: when it shows, and when it is gone for good.
 *
 * One notice, one effective day. The popup appears on load until the rider
 * acknowledges it or the notice expires; either ending is permanent for that
 * rider. The acknowledgement is stored on the device under a key that names
 * the effective day, so a future adjustment gets its own key and its own
 * acknowledgement rather than inheriting this one's.
 *
 * Expiry is counted in Hong Kong days, not in the device's zone: the
 * effective day is a Hong Kong day, and a rider crossing a zone boundary
 * should not gain or lose a day of notice. The notice stays visible through
 * the grace period after the effective day — long enough for riders who
 * missed the announcement to still see it — and is deprecated from the day
 * after. The grace length lives here, in one place, so retiring the notice
 * is a one-line change.
 */

/** The Hong Kong day the adjusted fares take effect (`YYYY-MM-DD`). */
export const FARE_NOTICE_EFFECTIVE_DAY = "2027-01-03";

/**
 * How many Hong Kong days after the effective day the notice stays visible.
 * With an effective day of 2027-01-03 and a grace of 30, the last day it can
 * appear is 2027-02-02; from 2027-02-03 it never appears again.
 */
export const FARE_NOTICE_GRACE_DAYS = 30;

/** Device storage key for this notice's acknowledgement. */
export const FARE_NOTICE_ACK_KEY = `hkbus.fare-adjustment-${FARE_NOTICE_EFFECTIVE_DAY}.acknowledged`;

/** The last Hong Kong day (`YYYY-MM-DD`) on which the notice may appear. */
export function fareNoticeLastDay(
  effectiveDay: string = FARE_NOTICE_EFFECTIVE_DAY,
  graceDays: number = FARE_NOTICE_GRACE_DAYS,
): string {
  const base = new Date(`${effectiveDay}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + graceDays);
  return base.toISOString().slice(0, 10);
}

/**
 * Has the notice passed its effective day by more than the grace period?
 * Compared as Hong Kong days (`YYYY-MM-DD` sorts in day order), so the
 * answer does not depend on the time of day or the device's zone.
 */
export function isFareNoticeExpired(
  now: number | Date = Date.now(),
  effectiveDay: string = FARE_NOTICE_EFFECTIVE_DAY,
  graceDays: number = FARE_NOTICE_GRACE_DAYS,
): boolean {
  return hongKongDay(now) > fareNoticeLastDay(effectiveDay, graceDays);
}

/** Show the popup only while it is unacknowledged and unexpired. */
export function shouldShowFareNotice({
  now = Date.now(),
  acknowledged = false,
  effectiveDay = FARE_NOTICE_EFFECTIVE_DAY,
  graceDays = FARE_NOTICE_GRACE_DAYS,
}: {
  now?: number | Date;
  acknowledged?: boolean;
  effectiveDay?: string;
  graceDays?: number;
} = {}): boolean {
  if (acknowledged) return false;
  return !isFareNoticeExpired(now, effectiveDay, graceDays);
}

/**
 * Whether this device has already acknowledged the notice.
 * Storage blocked (private browsing, disabled storage) reads as
 * unacknowledged: the notice shows again on the next load, but the popup
 * itself still dismisses for the rest of the session.
 */
export function readFareNoticeAcknowledged(): boolean {
  try {
    return localStorage.getItem(FARE_NOTICE_ACK_KEY) === "1";
  } catch {
    return false;
  }
}

/** Record the acknowledgement. A blocked store is a no-op, not an error. */
export function writeFareNoticeAcknowledged(): void {
  try {
    localStorage.setItem(FARE_NOTICE_ACK_KEY, "1");
  } catch {
    /* storage blocked: the session dismissal still applies */
  }
}

/**
 * The effective day in the reader's language, for the notice body.
 * Parsed as UTC midnight and formatted in the Hong Kong zone, so the
 * printed day is the effective Hong Kong day in every zone.
 */
export function formatFareNoticeDate(lang: Lang): string {
  const locale = lang === "tc" ? "zh-Hant-HK" : "en-HK";
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(`${FARE_NOTICE_EFFECTIVE_DAY}T00:00:00Z`));
}
