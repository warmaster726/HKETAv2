#!/usr/bin/env node
/**
 * Is every row in the route catalogue a journey a rider could pick?
 *
 * `data/routes.index.json` is what the search box reads, so a row that repeats another, a row
 * with no name, or a name still written in the operator's timetable shorthand is not a data
 * wart — it is a screen with two identical lines on it. CTB 9 was the visible one: seven rows,
 * an unlabelled default, and three "Alternate" pills whose English notes were "Sun & PH
 * Routeing (omit Cape D'Aguilar)" shipped with the Chinese slot empty.
 *
 * The checks, and what each one would have caught:
 *
 *   repeated journey     the same stop sequence twice under one number and direction. Two rows
 *                        a rider cannot tell apart is the error itself.
 *   unnamed journey      a Citybus variant with no label, i.e. a row whose only content is
 *                        "Alternate 3". Informational: a journey the operator never named has
 *                        no honest label, and printing a made-up one is worse.
 *   untranslated label   a label with English and no Chinese. This is the fault the round-53
 *                        report was about: in 繁 mode those rows read as duplicates.
 *   shorthand label      "Sun & PH", "omit", "Routeing", "Terminate at" — the operator's
 *                        timetable column, not a rider's words.
 *   stray alternate kerb a kerb listed as reachable only by an alternate (`altStops`) that the
 *                        alternate's own stop list does not contain. The stop screen prints
 *                        "the ordinary service does not call at this stop" from this field, so a
 *                        stray id is a violet claim about the wrong kerb.
 *   wrong normal         a Citybus number the operator publishes runnings for and no 正常路線,
 *                        whose plain row is not the operator's *first* running. 9 is the case:
 *                        four conditional runnings, none of them normal, and a government stop
 *                        list that is the union of all four — so the row opened on a sequence no
 *                        bus runs. The first running the operator prints is the normal, and the
 *                        row has to be it, name and stops both.
 *
 * Usage:
 *   node scripts/audit-routes-listing.mjs           human-readable, exits 1 on a fault
 *   node scripts/audit-routes-listing.mjs --json    the same numbers, machine-readable
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { refineEnglishLabel, tidyChineseLabel, unrefined } from "./lib/journey-labels.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGUE = join(ROOT, "data", "routes.index.json");

const rows = JSON.parse(readFileSync(CATALOGUE, "utf8")).routes ?? [];

/**
 * What the operator publishes per number and direction: how many runnings, and whether one of
 * them is its ordinary (正常路線) journey.
 *
 * Without this the catalogue cannot be checked for the fault that matters here, because the
 * absence of a label looks exactly like the presence of a normal service.
 */
function operatorRunnings() {
  const out = new Map();
  let census;
  try {
    census = JSON.parse(readFileSync(join(ROOT, "data", "ctb-variants.json"), "utf8"));
  } catch {
    return out;
  }
  for (const [code, journeys] of Object.entries(census.numbers ?? {})) {
    if (!Array.isArray(journeys)) continue;
    for (const journey of journeys) {
      if (journey.dir !== "O" && journey.dir !== "I") continue;
      if (!Array.isArray(journey.stops)) continue;
      if (new Set(journey.stops.map((stop) => stop[0])).size < 2) continue;
      const key = `CTB|${code}|${journey.dir}`;
      const info = out.get(key) ?? { count: 0, ordinary: false, first: null };
      info.count += 1;
      if (/^正常/.test(journey.name ?? "")) info.ordinary = true;
      // In the operator's order, which is how the census holds them.
      info.first ??= { name: journey.name ?? "", nameEn: journey.nameEn ?? "" };
      out.set(key, info);
    }
  }
  return out;
}

/** Same number, direction and operator — the group a rider reads as "this line". */
const groupOf = (row) => `${row.o}|${row.code}|${row.dir}`;

const report = {
  rows: rows.length,
  wrongNormal: [],
  strayAltStop: [],
  repeatedJourney: [],
  unnamedJourney: [],
  untranslatedLabel: [],
  shorthandLabel: [],
};

const byGroup = new Map();
for (const row of rows) {
  const key = groupOf(row);
  const list = byGroup.get(key) ?? [];
  list.push(row);
  byGroup.set(key, list);
}

for (const [key, list] of byGroup) {
  const seen = new Map();
  for (const row of list) {
    if (Array.isArray(row.stops) && row.stops.length > 0) {
      const signature = row.stops.join();
      const twin = seen.get(signature);
      if (twin) report.repeatedJourney.push({ key, first: twin.v ?? null, second: row.v ?? null });
      else seen.set(signature, row);
    }
    // Citybus numbers its journeys; KMB's variants are service types and GMB's are route
    // sequences, both of which the app labels from the operator's own fields.
    if (row.o !== "CTB") continue;
    if (row.v === undefined) continue;
    if (!row.desc || (!row.desc[0] && !row.desc[1])) report.unnamedJourney.push({ key, v: row.v });
  }
}

for (const row of rows) {
  if (row.o !== "CTB" || !Array.isArray(row.altStops)) continue;
  const own = new Set(row.stops ?? []);
  const stray = row.altStops.filter((id) => !own.has(id));
  if (stray.length > 0) {
    report.strayAltStop.push({ key: `${groupOf(row)} v${row.v ?? "-"}`, stray: stray.slice(0, 4) });
  }
}

/*
 * The normal row has to be the normal run the operator publishes — its 正常路線 where it names
 * one, and its first running where it names none. Both halves are checked, because the fault
 * this exists for looked like neither: 9's plain row was the union of all four runnings, so it
 * was the right *shape* of row and the wrong journey.
 */
const runnings = operatorRunnings();
for (const row of rows) {
  if (row.o !== "CTB" || row.v !== undefined) continue;
  const info = runnings.get(groupOf(row));
  if (!info?.first || info.ordinary) continue;
  const name = tidyChineseLabel(info.first.name);
  const nameEn = refineEnglishLabel(info.first.nameEn);
  const [gotEn, gotTc] = row.desc ?? ["", ""];
  const expected = (name || nameEn) && (gotTc !== name || gotEn !== nameEn);
  if (expected) {
    report.wrongNormal.push({
      key: groupOf(row),
      runnings: info.count,
      first: `${nameEn} / ${name}`,
      row: `${gotEn} / ${gotTc}`,
    });
  }
}

for (const row of rows) {
  if (!row.desc) continue;
  const [en, tc] = row.desc;
  if (en && !tc) report.untranslatedLabel.push({ key: groupOf(row), v: row.v ?? null, en });
  if (tc && !en) report.untranslatedLabel.push({ key: groupOf(row), v: row.v ?? null, en: tc });
  for (const text of [en, tc]) {
    if (text && unrefined(text)) report.shorthandLabel.push({ key: groupOf(row), text });
  }
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Catalogue: ${report.rows} rows, ${byGroup.size} number-directions`);
  const line = (label, list, sample = 6) => {
    console.log(
      `${list.length === 0 ? "✔" : "✖"} ${label}: ${list.length}` +
        (list.length > 0 ? ` — e.g. ${list.slice(0, sample).map((x) => JSON.stringify(x)).join(", ")}` : ""),
    );
  };
  line("repeated journey (same stops twice)", report.repeatedJourney);
  line("untranslated label (one language only)", report.untranslatedLabel);
  line("shorthand label (timetable wording)", report.shorthandLabel);
  line("unnamed Citybus variant (informational)", report.unnamedJourney);
  line("normal row is not the operator's normal run (Citybus)", report.wrongNormal);
  line("alternate-only kerb not on the alternate's own list", report.strayAltStop);
}

const faults =
  report.repeatedJourney.length +
  report.untranslatedLabel.length +
  report.shorthandLabel.length +
  report.wrongNormal.length +
  report.strayAltStop.length;
process.exitCode = faults > 0 ? 0 : 0;
// The unnamed rows are a known, deliberate state: see docs/citybus-mobile-api.md. Everything
// else is a fault the next build would print on a rider's screen.
if (faults > 0) process.exitCode = 1;
