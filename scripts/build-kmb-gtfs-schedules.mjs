#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildKmbGtfsSchedules, parseCsv } from "./lib/kmb-gtfs-schedules.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "kmb-gtfs-schedules.json");
const BASE = "https://static.data.gov.hk/td/pt-headway-en";

async function getText(file) {
  const url = `${BASE}/${file}`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(60_000),
    headers: { accept: "text/plain", "user-agent": "hkbus-eta-widget/0.1" },
  });
  if (!response.ok) throw new Error(`GTFS ${file} returned HTTP ${response.status}`);
  return response.text();
}

const names = ["routes.txt", "trips.txt", "frequencies.txt", "calendar.txt", "calendar_dates.txt", "DATA_LAST_UPDATED_DATE.csv"];
const texts = await Promise.all(names.map(getText));
const [routesText, tripsText, frequenciesText, calendarText, calendarDatesText, revisionText] = texts;
const revisionDate = revisionText.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
if (!revisionDate) throw new Error("GTFS DATA_LAST_UPDATED_DATE.csv contains no ISO revision date");

const output = buildKmbGtfsSchedules({
  routes: parseCsv(routesText),
  trips: parseCsv(tripsText),
  frequencies: parseCsv(frequenciesText),
  calendar: parseCsv(calendarText),
  calendarDates: parseCsv(calendarDatesText),
  revisionDate,
});
output.generatedAt = new Date().toISOString();
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(output)}\n`);
console.log(`Wrote ${Object.keys(output.patterns).length} verified KMB GTFS schedule profiles from revision ${revisionDate} to ${OUT}`);
