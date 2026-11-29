/**
 * Rewrite `packages/domain/src/holidays.ts` from the government's own calendar.
 *
 * New Lantao Bus charges a holiday fare on Sundays and public holidays, and the only honest
 * source for the second half of that is the 1823.gov.hk calendar, which publishes the current
 * year and the two around it as iCal. Run this once a year:
 *
 *   tsx scripts/build-holidays.mts
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {fetchRawSourceText} from "./lib/raw-source.mts";

const FEED = "https://www.1823.gov.hk/common/ical/en.ics";
const OUT = fileURLToPath(new URL("../packages/domain/src/holidays.ts", import.meta.url));

const text = await fetchRawSourceText(FEED, {headers: {"user-agent": "hkbus-eta-widget/0.1"}});
if (text === null) throw new Error(`${FEED} was not found`);
const days = [];
for (const block of text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? []) {
  const date = /DTSTART;VALUE=DATE:(\d{8})/.exec(block)?.[1];
  const name = /SUMMARY:(.*)/.exec(block)?.[1]?.trim() ?? "";
  if (!date) continue;
  days.push([`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`, name]);
}
days.sort((a, b) => a[0].localeCompare(b[0]));
if (days.length < 30) throw new Error(`only ${days.length} holidays in the feed — refusing to write`);

const header = await import("node:fs").then(({ readFileSync }) =>
  readFileSync(OUT, "utf8").split("const PUBLIC_HOLIDAYS")[0],
);
const body = days.map(([day, name]) => `  "${day}", // ${name}`).join("\n");
const tail = (await import("node:fs").then(({ readFileSync }) => readFileSync(OUT, "utf8"))).split("]);")[1];

await writeFile(OUT, `${header}const PUBLIC_HOLIDAYS: ReadonlySet<string> = new Set([\n${body}\n]);${tail}`);
console.log(`${days.length} holidays, ${days[0][0]} to ${days.at(-1)[0]} -> ${OUT}`);
