import { clusterNearbyStops, haversineMeters, stopNameBase } from "./geo.js";
import type { StopCluster } from "./geo.js";
import type { RouteEntry, StopInfo } from "./types.js";

/**
 * Stop name search over the locally cached directory (~14k stops).
 *
 * Search runs entirely on data already on the device — no network, no Places API, no
 * key, works offline — because the whole directory is in IndexedDB after first load.
 * A linear scan costs a couple of milliseconds, so results appear on the keystroke.
 *
 * Matching is deliberately forgiving, because operators do not agree on how to write a
 * name and riders do not type punctuation:
 *
 *   "hkust"            → "H.K.U.S.T." and "Hong Kong University of Science and Technology"
 *   "tsimshatsui"      → "Tsim Sha Tsui"
 *   "ferry piers"      → "Central Ferry Piers"
 *   "尖沙咀"            → "Tsim Sha Tsui" (Chinese name field)
 *
 * The trick is to compare *tokens*, not strings: punctuation and spaces are stripped, and
 * initials are computed from the words that carry meaning (so "of" and "and" are skipped
 * and the initials of "Hong Kong University of Science and Technology" really are HKUST).
 */

export interface StopSearchHit {
  cluster: StopCluster;
  /** Which name field matched, so the UI can show it if English is missing. */
  matchedText: string;
}

/** How many raw name matches to fold into clusters before truncating to `limit`. */
const MAX_SCAN_HITS = 60;

/** Words that do not contribute a letter to an acronym: HKUST, not HKUoSaT. */
const ACRONYM_STOP_WORDS = new Set(["of", "and", "the", "at", "in", "on", "to", "for", "&"]);

/** Lowercase, strip all punctuation and collapse whitespace. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[.'’`"“”]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Does this name contain a run of whole words that spells the query without spaces?
 *
 * "tsimshatsui" must match "Tsim Sha Tsui", but "hkust" must NOT match "HKU Station"
 * — the query has to end exactly on a word boundary, not in the middle of a word.
 */
function matchesWithoutSpaces(name: string, queryCompact: string): boolean {
  if (queryCompact.length === 0) return false;

  const words = normalize(name).split(" ").filter(Boolean);
  for (let start = 0; start < words.length; start += 1) {
    let chunk = "";
    for (let end = start; end < words.length; end += 1) {
      chunk += words[end];
      if (chunk.length >= queryCompact.length) {
        if (chunk === queryCompact) return true;
        break; // overshot the query mid-word: not a boundary match
      }
    }
  }
  return false;
}

/** "Hong Kong University of Science and Technology" -> "hkust" */
function initials(value: string): string {
  return normalize(value)
    .split(" ")
    .filter((word) => word.length > 0 && !ACRONYM_STOP_WORDS.has(word))
    .map((word) => word[0] ?? "")
    .join("");
}

/**
 * Score one name against one query. Lower is better; `Infinity` means no match.
 *
 * The ladder is intentional: a name that *is* the query beats one that starts with it,
 * which beats a word starting with it, which beats a bare substring, which beats an
 * acronym or space-insensitive match.
 */
function scoreName(name: string, query: string, queryCompact: string): number {
  if (!name) return Number.POSITIVE_INFINITY;

  const n = normalize(name);
  if (!n) return Number.POSITIVE_INFINITY;

  if (n === query) return 0;
  if (n.startsWith(query)) return 1;

  const words = n.split(" ");
  if (words.some((word) => word.startsWith(query))) return 2;
  if (n.includes(query)) return 3;

  // "tsimshatsui" typed without spaces.
  if (matchesWithoutSpaces(name, queryCompact)) return 4;

  // "hkust" → H.K.U.S.T. (already covered above once periods are stripped) or the
  // initials of a spelled-out name.
  const letters = initials(name);
  if (letters.startsWith(queryCompact)) return 5;
  if (queryCompact.length >= 3 && letters.includes(queryCompact)) return 6;

  // Every word of the query appears somewhere in the name, in any order and possibly with
  // words in between: "tsim sha tsui middle road" still finds "TSIM SHA TSUI BBI - MIDDLE
  // ROAD". Weakest tier of all, because it says nothing about the order.
  const queryWords = query.split(" ").filter(Boolean);
  if (queryWords.length > 1 && queryWords.every((word) => words.some((w) => w.startsWith(word)))) {
    return 7;
  }

  return Number.POSITIVE_INFINITY;
}

export function searchStops(
  stops: readonly StopInfo[],
  rawQuery: string,
  origin: { lat: number; lng: number },
  limit = 12,
): StopSearchHit[] {
  const query = normalize(rawQuery);
  if (query.length === 0) return [];
  const queryCompact = query.replace(/\s+/g, "");

  type Scored = { stop: StopInfo; score: number; distanceM: number; matchedText: string };
  const scored: Scored[] = [];

  for (const stop of stops) {
    const en = stop.name.en ?? "";
    const tc = stop.name.tc ?? "";
    const sc = stop.name.sc ?? "";

    const scoreEn = scoreName(en, query, queryCompact);
    const scoreTc = scoreName(tc, query, queryCompact);
    const scoreSc = scoreName(sc, query, queryCompact);
    const score = Math.min(scoreEn, scoreTc, scoreSc);
    if (score === Number.POSITIVE_INFINITY) continue;

    scored.push({
      stop,
      score,
      distanceM: haversineMeters(origin, stop),
      matchedText: scoreEn <= Math.min(scoreTc, scoreSc) ? en : tc || sc,
    });
  }

  // Best name match first; among equals, walkable beats far away.
  scored.sort((a, b) => (a.score !== b.score ? a.score - b.score : a.distanceM - b.distanceM));

  // Fold same-kerb stops together: two operators publish one pole and the user wants one
  // row with two badges, exactly like the nearby list. The scan radius has to be the
  // same-name radius (150 m, see clusterNearbyStops) rather than a kerb; otherwise a
  // KMB stop split across six poles a block apart comes back as several look-alike rows.
  const built: Array<{ cluster: StopCluster; matchedText: string; order: number }> = [];
  scored.slice(0, MAX_SCAN_HITS).forEach((candidate, order) => {
    const [cluster] = clusterNearbyStops(stops, candidate.stop, { maxMeters: 200, maxClusters: 1 });
    const merged: StopCluster = cluster
      ? { ...cluster, distanceM: haversineMeters(origin, candidate.stop) }
      : {
          id: `${candidate.stop.operator}:${candidate.stop.stopId}`,
          name: candidate.stop.name,
          lat: candidate.stop.lat,
          lng: candidate.stop.lng,
          distanceM: candidate.distanceM,
          members: [{ ...candidate.stop, distanceM: candidate.distanceM }],
          poles: [{ ...candidate.stop, distanceM: candidate.distanceM }],
          operators: [candidate.stop.operator],
        };
    built.push({ cluster: merged, matchedText: candidate.matchedText, order });
  });

  // Two candidates can grow clusters that overlap: the same block of poles reached from
  // two different anchors. A cluster that shares its name with one already on screen and
  // overlaps it is that place again — dropped. A different stop that merely happens to
  // touch some of the same poles (Middle Road beside Haiphong Road) is kept, because a
  // rider who searched for it must still find it.
  // One row per stop: a cluster whose anchor pole has already been shown is the same
  // place seen from a neighbouring candidate. Everyone's poles are still queried there,
  // because each pole serves different routes — only the row is suppressed.
  const shown: Array<{ keys: Set<string> }> = [];
  const hits: StopSearchHit[] = [];
  for (const item of built.sort((a, b) => a.order - b.order)) {
    const keys = new Set(item.cluster.poles.map((pole) => `${pole.operator}:${pole.stopId}`));
    const anchor = item.cluster.members[0];
    const anchorKey = anchor ? `${anchor.operator}:${anchor.stopId}` : "";
    const duplicate = anchorKey.length > 0 && shown.some((entry) => entry.keys.has(anchorKey));
    shown.push({ keys });
    if (duplicate) continue;
    hits.push({ cluster: item.cluster, matchedText: item.matchedText });
    if (hits.length >= limit) break;
  }

  return hits;
}


/* ------------------------------------------------------------- route search -- */

/** Route codes are printed without spaces or punctuation: "5C", "N21A", "69X". */
function normalizeCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export interface RouteSearchHit {
  entry: RouteEntry;
  score: number;
  /** "code" when the number itself matched, "name" when only a terminus did. */
  match: "code" | "name";
}

/**
 * Find routes by code, or by where they go.
 *
 * "5c" finds 5C at three operators; "tsz wan shan" finds everything that terminates
 * there. The code wins over the destination because a rider typing digits wants that
 * route, not every route that happens to end in the same place.
 */
export function searchRoutes(
  routes: readonly RouteEntry[],
  rawQuery: string,
  limit = 6,
): RouteSearchHit[] {
  const query = normalizeCode(rawQuery);
  const nameQuery = normalize(rawQuery);
  if (!query && !nameQuery) return [];

  const hits: RouteSearchHit[] = [];
  for (const entry of routes) {
    const code = normalizeCode(entry.code);

    let score = Number.POSITIVE_INFINITY;
    if (query) {
      if (code === query) score = 0;
      else if (code.startsWith(query)) score = 1;
      else if (code.includes(query)) score = 2;
    }

    if (score === Number.POSITIVE_INFINITY && nameQuery) {
      const dest = scoreName(entry.destination.en || entry.destination.tc, nameQuery, nameQuery);
      const orig = scoreName(entry.origin.en || entry.origin.tc, nameQuery, nameQuery);
      const best = Math.min(dest, orig);
      if (best !== Number.POSITIVE_INFINITY) score = 3 + best * 0.1;
    }

    if (score !== Number.POSITIVE_INFINITY) {
      hits.push({ entry, score, match: score < 3 ? "code" : "name" });
    }
  }

  hits.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const byCode = normalizeCode(a.entry.code).localeCompare(normalizeCode(b.entry.code), "en", { numeric: true });
    if (byCode !== 0) return byCode;
    return a.entry.operator.localeCompare(b.entry.operator);
  });

  return hits.slice(0, limit);
}
