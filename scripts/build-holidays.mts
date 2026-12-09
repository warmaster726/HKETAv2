#!/usr/bin/env node
/**
 * Refresh the shipped fallback holiday calendar from the government's own iCal feed.
 *
 * The dates are plain JSON reference data; the Hong Kong timezone conversion and Sunday/fare
 * rules remain in application code. The same file is included in the versioned Workers KV snapshot.
 *
 *   npm run data:holidays
 */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fetchRawSourceText } from "./lib/raw-source.mts";
import {
  coversNextQuarterWithMargin,
  holidayRefreshOptions,
} from "./lib/holiday-refresh-policy.mts";

const FEED = "https://www.1823.gov.hk/common/ical/en.ics";
const OUT = fileURLToPath(
  new URL("../packages/domain/src/data/public-holidays.json", import.meta.url),
);
const refreshOptions = holidayRefreshOptions(
  process.env.PUBLIC_HOLIDAYS_REFRESH,
  process.argv,
  existsSync(OUT),
);
if (refreshOptions.skip) {
  console.log(
    "Public-holiday refresh is not due; retaining the last validated government calendar.",
  );
  process.exit(0);
}

const text = await fetchRawSourceText(FEED, {
  headers: { "user-agent": "hkbus-eta-widget/0.1" },
  // This builder only runs when the quarterly refresh is due (or forced); bypass a fresh hit.
  // A due refresh must not silently publish the previous 45-day fallback as a new capture.
  refreshCache: true,
  staleIfTransientError: false,
});
if (text === null) throw new Error(`${FEED} was not found`);

const holidays = [...text.matchAll(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g)]
  .flatMap(([block]) => {
    const compact = /DTSTART(?:;VALUE=DATE)?:([0-9]{8})/.exec(block)?.[1];
    if (!compact) return [];
    const date = `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error(`invalid calendar date ${date} in ${FEED}`);
    }
    return [date];
  })
  .sort();

if (holidays.length < 30 || holidays.length > 500) {
  throw new Error(`expected 30–500 public holidays, found ${holidays.length}; refusing to write`);
}
if (new Set(holidays).size !== holidays.length)
  throw new Error("government calendar contains duplicate dates; refusing to write");

const capturedAt = new Date().toISOString();
if (!coversNextQuarterWithMargin(holidays, capturedAt)) {
  const requiredThrough = new Date(Date.now() + 120 * 24 * 60 * 60 * 1_000)
    .toISOString()
    .slice(0, 10);
  throw new Error(
    `Government holiday calendar ends at ${holidays.at(-1)}; expected coverage through at least ${requiredThrough}. Refusing to replace the last validated calendar.`,
  );
}
const value = {
  schemaVersion: 1,
  source: FEED,
  capturedAt,
  holidays,
};
await writeFile(OUT, `${JSON.stringify(value, null, 2)}\n`);
console.log(
  `${holidays.length} holidays, ${holidays[0]} to ${holidays.at(-1)} fetched ${capturedAt} -> ${OUT}`,
);
