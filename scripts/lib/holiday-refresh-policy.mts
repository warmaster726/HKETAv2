export interface HolidayRefreshDecision {
  skip: boolean;
}

/** Decide whether the scheduled government holiday-calendar build should reuse its validated file. */
export function holidayRefreshOptions(
  policy: string | undefined,
  args: readonly string[] = [],
  artifactExists = true,
): HolidayRefreshDecision {
  const forceRefresh = args.includes("--refresh") || args.includes("--refresh-holidays");
  if (policy === "false" && !forceRefresh) {
    if (!artifactExists) {
      throw new Error(
        "Cannot skip the scheduled holiday refresh: public-holidays.json is missing.",
      );
    }
    return { skip: true };
  }
  return { skip: false };
}

/**
 * Require at least one published holiday date at least 120 days beyond capture time.
 * This is a forward-coverage sentinel for a quarterly refresh (84 days) plus a safety margin;
 * it rejects an expired/truncated feed before replacing the last validated calendar.
 */
export function coversNextQuarterWithMargin(
  holidays: unknown,
  capturedAt: string,
  minimumDays = 120,
): boolean {
  const captured = new Date(capturedAt);
  if (
    !Array.isArray(holidays) ||
    !Number.isFinite(captured.getTime()) ||
    !Number.isSafeInteger(minimumDays) ||
    minimumDays < 1
  )
    return false;
  const requiredThrough = new Date(captured.getTime() + minimumDays * 24 * 60 * 60 * 1_000)
    .toISOString()
    .slice(0, 10);
  const lastHoliday: unknown = holidays.at(-1);
  return (
    typeof lastHoliday === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(lastHoliday) &&
    lastHoliday >= requiredThrough
  );
}
