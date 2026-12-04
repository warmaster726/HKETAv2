const DAY_MS = 24 * 60 * 60 * 1_000;
const STOP_CENSUS_ANCHOR_UTC = Date.UTC(2026, 11, 6);

/** Run the expensive complete stop census every 14 days from the approved UTC anchor. */
export function isReferenceStopCensusDue(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new TypeError("A valid Date is required to evaluate the stop-census cadence");
  }
  const todayUtc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const daysSinceAnchor = (todayUtc - STOP_CENSUS_ANCHOR_UTC) / DAY_MS;
  return daysSinceAnchor >= 0 && daysSinceAnchor % 14 === 0;
}
