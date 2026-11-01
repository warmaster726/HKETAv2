import { clusterNearbyStops } from "./geo.js";
import { haversineMeters } from "./geo.js";
import type { StopCluster } from "./geo.js";
import type { StopInfo } from "./types.js";

/**
 * Stop name search over the locally cached directory (~14k stops).
 *
 * Search is exact on the data we already ship — no network, no Places API, no key —
 * because the stop index is in IndexedDB after first load. A linear scan of 14k
 * names costs ~2 ms, so results appear on the keystroke rather than after a debounce
 * round-trip.
 *
 * Matching covers English, traditional and simplified names, because the underlying
 * feeds are inconsistent about which one is populated (KMB is often English-only,
 * GMB is Chinese-first).
 */

export interface StopSearchHit {
  cluster: StopCluster;
  /** Which name field matched, so the UI can show it if English is missing. */
  matchedText: string;
}

const MAX_SCAN_HITS = 60;

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Score a name against the query. Lower is better; Infinity means no match.
 * Exact > prefix > word-prefix > substring, all before any distance tie-break.
 */
function scoreName(name: string, query: string): number {
  if (!name) return Number.POSITIVE_INFINITY;
  const n = normalize(name);
  if (n === query) return 0;
  if (n.startsWith(query)) return 1;
  // "ferry piers" should find "Central Ferry Piers", not only names starting with it.
  const words = n.split(/[\s(（,，/–—-]+/);
  if (words.some((w) => w.startsWith(query))) return 2;
  if (n.includes(query)) return 3;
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

  type Scored = { stop: StopInfo; score: number; distanceM: number; matchedText: string };
  const scored: Scored[] = [];

  for (const stop of stops) {
    const en = stop.name.en ?? "";
    const tc = stop.name.tc ?? "";
    const sc = stop.name.sc ?? "";
    const score = Math.min(scoreName(en, query), scoreName(tc, query), scoreName(sc, query));
    if (score === Number.POSITIVE_INFINITY) continue;
    scored.push({
      stop,
      score,
      distanceM: haversineMeters(origin, stop),
      matchedText: scoreName(en, query) !== Number.POSITIVE_INFINITY ? en : tc || sc,
    });
  }

  // Best name match first; among equals, walkable beats far away.
  scored.sort((a, b) => (a.score !== b.score ? a.score - b.score : a.distanceM - b.distanceM));

  // Merge same-kerb stops: two operators publish one pole, and the user wants one row
  // with two badges — the same rule the nearby list uses.
  // A cluster id is the *nearest* stop to the query point, and that point is the
  // candidate itself — so two operators on one pole yield two different ids. Track
  // the member stop ids instead, which is what "already shown" actually means.
  const seenMembers = new Set<string>();
  const hits: StopSearchHit[] = [];
  for (const candidate of scored.slice(0, MAX_SCAN_HITS)) {
    const [cluster] = clusterNearbyStops(stops, candidate.stop, { maxMeters: 40, maxClusters: 1 });
    const merged = cluster
      ? { ...cluster, distanceM: haversineMeters(origin, candidate.stop) }
      : {
          id: `${candidate.stop.operator}:${candidate.stop.stopId}`,
          name: candidate.stop.name,
          lat: candidate.stop.lat,
          lng: candidate.stop.lng,
          distanceM: candidate.distanceM,
          members: [{ ...candidate.stop, distanceM: candidate.distanceM }],
          operators: [candidate.stop.operator],
        };
    const key = `${candidate.stop.operator}:${candidate.stop.stopId}`;
    if (seenMembers.has(key)) continue;
    for (const member of merged.members) seenMembers.add(`${member.operator}:${member.stopId}`);
    hits.push({ cluster: merged, matchedText: candidate.matchedText });
    if (hits.length >= limit) break;
  }

  return hits;
}
