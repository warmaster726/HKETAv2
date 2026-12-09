#!/usr/bin/env node
/**
 * The Citybus census, read the same way everywhere.
 *
 * `data/ctb-variants.json` is the operator's own list of the journeys it runs under each
 * number, and three questions are asked of it: which journey is the ordinary row, which one
 * stands in when the operator names no ordinary run, and what it calls the rest. The first two
 * were parsed in the build and again in `scripts/audit-routes-listing.mts` — the audit has to
 * check the build's answer against the same source — so the rule for "what is a normal run"
 * lived in two files and would have drifted. It lives here now, once.
 *
 * Every function takes the path rather than closing over a constant, so the audit can point it
 * at the same file the build reads without either importing the other.
 */
import { existsSync, readFileSync } from "node:fs";
import {
  refineEnglishLabel,
  stripAppendedTranslation,
  tidyChineseLabel,
} from "./journey-labels.mts";

const DIRECTIONS = new Set(["O", "I"]);

/** The operator's journeys for one number and direction, in the order it prints them. */
function* journeysOf(census) {
  for (const [code, journeys] of Object.entries(census.numbers ?? {})) {
    if (!Array.isArray(journeys)) continue;
    for (const journey of journeys) {
      if (!DIRECTIONS.has(journey.dir)) continue;
      if (!Array.isArray(journey.stops)) continue;
      const ids = journey.stops.map((stop) => stop[0]);
      // A one-kerb table is not a journey anyone can ride.
      if (new Set(ids).size < 2) continue;
      yield { code, journey, ids };
    }
  }
}

function readCensus(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * What the operator publishes per number and direction: how many runnings, whether one of them
 * is its ordinary (正常路線) journey, and the first one as it printed it.
 *
 * This is what lets the app's normal row be the operator's normal *without* inventing one. 607
 * of the 655 number-directions name an ordinary run; the other 48 name none, and for those the
 * operator's own order decides — the first running listed is the normal.
 */
export function readRunnings(file) {
  const out = new Map();
  const census = readCensus(file);
  if (!census) return out;
  for (const { code, journey, ids } of journeysOf(census)) {
    const key = `${code}|${journey.dir}`;
    const info = out.get(key) ?? { count: 0, ordinary: false, first: null };
    info.count += 1;
    if (/^正常/.test(journey.name ?? "")) info.ordinary = true;
    info.first ??= {
      ids,
      name: stripAppendedTranslation(journey.name ?? "", journey.nameEn),
      nameEn: journey.nameEn ?? "",
    };
    out.set(key, info);
  }
  return out;
}

/**
 * Every journey the operator names, by number, direction and exact stop sequence.
 *
 * Used to name the stop tables that came from the operator's desktop page, which print no name:
 * half of those tables are the same journeys the mobile list names, and an exact stop sequence
 * is the one comparison that means "this is that journey".
 */
export function readJourneyLabels(file) {
  const out = new Map();
  const census = readCensus(file);
  if (!census) return out;
  for (const { code, journey, ids } of journeysOf(census)) {
    const key = `${code}|${journey.dir}|${ids.join()}`;
    const ordinary = /正常/.test(journey.name ?? "");
    /*
     * Two journeys can publish the same stop sequence — 11 outbound's 正常路線 and its 深夜班次
     * are both 31 stops in the same order — and this map is keyed by the sequence, so one of
     * them has to win. The ordinary one does: a table that is the ordinary run is not an
     * exception to it, and printing "late night departure" over the plain pattern would be a
     * claim about *which departures* the app cannot check.
     */
    const seen = out.get(key);
    if (seen && (seen.ordinary || !ordinary)) continue;
    out.set(key, {
      name: tidyChineseLabel(stripAppendedTranslation(journey.name, journey.nameEn)),
      nameEn: refineEnglishLabel(journey.nameEn),
      ordinary,
    });
  }
  return out;
}
