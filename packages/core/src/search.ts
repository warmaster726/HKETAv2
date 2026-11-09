import { samePlace } from "@hkbus/domain";
import { clusterForStop, gridOf, haversineMeters } from "./geo.js";
import type { StopCluster } from "./geo.js";
import { isJointRoute, jointOperatorsOf, jointPartnerBound } from "./joint.js";
import { jointHasTwin, jointSameJourney, realisationKey } from "./jointLedger.js";
import type { Operator, RouteEntry, StopInfo } from "./types.js";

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
 *   "cen fp"           → "Central Ferry Piers" (word prefix + initials)
 *   "hongk ust"        → "Hong Kong University of Science and Technology"
 *   "tsimst"           → "Tsim Sha Tsui" (whole word + initials)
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

/**
 * A name, prepared once: normalised form, its words, and its acronym.
 *
 * The scan touches every stop in the directory on every keystroke, so anything computed per
 * stop is paid ~14,000 times. Normalising three name fields (NFKD + three regex passes)
 * and deriving an acronym for each used to cost ~250 ms per keystroke on desktop and far
 * more on a phone — which is exactly the lag a rider feels while typing. Names never
 * change while the directory is loaded, so they are prepared once and looked up after.
 */
interface PreparedName {
  text: string;
  norm: string;
  words: string[];
  /**
   * The words with a plural ending folded away — "gardens" as "garden", "ferries" as "ferry".
   *
   * One place in Hong Kong is one place however many of it there are, and the operators do not
   * agree: the minibus stops are named "HOLFORD GARDENS" and the KMB and Citybus stops at the
   * same kerb "HOLFORD GARDEN". A query typed from either sign has to reach both, or a rider is
   * told the stop they are standing at does not exist.
   */
  stems: string[];
  initials: string;
  /** Meaningful words in call order, shared by acronym and mixed-abbreviation matching. */
  abbreviationWords: string[];
  abbreviationLength: number;
  /**
   * One bit per letter a–z that occurs in the name.
   *
   * Every tier of the match ladder requires the query's letters to be present somewhere in
   * the name, so a single integer AND rejects the great majority of the 14k stops before any
   * string work happens. This is the cheapest honest filter available — it can only ever say
   * "impossible", never "no match".
   */
  letters: number;
}

function letterMask(value: string): number {
  let mask = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i) - 97; // "a"
    if (code >= 0 && code < 26) mask |= 1 << code;
  }
  return mask;
}

function prepareName(text: string): PreparedName {
  const norm = text ? normalize(text) : "";
  const words = norm ? norm.split(" ") : [];
  const abbreviationWords = words.filter((w) => !ACRONYM_STOP_WORDS.has(w));
  return {
    text,
    norm,
    words,
    stems: words.map(stem),
    initials: abbreviationWords.map((w) => w[0] ?? "").join(""),
    abbreviationWords,
    abbreviationLength: abbreviationWords.reduce((sum, word) => sum + word.length, 0),
    letters: letterMask(norm),
  };
}

interface PreparedStop {
  stop: StopInfo;
  names: PreparedName[];
  /** Union of the three name masks: one test rejects a stop without touching a string. */
  letters: number;
}

interface PreparedRoute {
  entry: RouteEntry;
  code: string;
  orig: PreparedName;
  dest: PreparedName;
}

/**
 * Caches keyed by the array identity.
 *
 * The app hands the same stop directory and route catalogue to every keystroke, so the
 * prepared copy survives for the life of the data and is thrown away with it.
 */
const preparedStops = new WeakMap<readonly StopInfo[], PreparedStop[]>();
const preparedRoutes = new WeakMap<readonly RouteEntry[], PreparedRoute[]>();

function prepareStops(stops: readonly StopInfo[]): PreparedStop[] {
  const cached = preparedStops.get(stops);
  if (cached) return cached;
  const prepared = stops.map((stop) => {
    const names = [stop.name.en ?? "", stop.name.tc ?? "", stop.name.sc ?? ""].map(prepareName);
    return {
      stop,
      names,
      letters: names.reduce((mask, name) => mask | name.letters, 0),
    };
  });
  preparedStops.set(stops, prepared);
  return prepared;
}

function prepareRoutes(routes: readonly RouteEntry[]): PreparedRoute[] {
  const cached = preparedRoutes.get(routes);
  if (cached) return cached;
  const prepared = routes.map((entry) => ({
    entry,
    code: normalizeCode(entry.code),
    orig: prepareName(entry.origin.en || entry.origin.tc || ""),
    dest: prepareName(entry.destination.en || entry.destination.tc || ""),
  }));
  preparedRoutes.set(routes, prepared);
  return prepared;
}

/**
 * Prepare the search indexes now rather than on the first keystroke.
 *
 * Preparing is a one-off cost (~4k names for the route catalogue, ~42k for the stops) that
 * would otherwise land on the first letter the rider types. The app calls this once the
 * directory has loaded, when there is nothing else to do.
 */
export function warmSearchIndex(
  stops: readonly StopInfo[],
  routes: readonly RouteEntry[],
): void {
  prepareStops(stops);
  prepareRoutes(routes);
  gridOf(stops);
}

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
 * One word with its plural ending folded away.
 *
 * Deliberately the smallest rule that covers how these names are written, not a stemmer:
 * "gardens" and "garden" are one place, "ferries" and "ferry" are one place, and "glass" is not
 * "glas". Words of three letters or fewer are left alone — "bus", "tin", "pier" already read the
 * same in both numbers, and stripping a letter off "us" or "is" would match half the directory.
 */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/**
 * Does this name contain a run of whole words that spells the query without spaces?
 *
 * "tsimshatsui" must match "Tsim Sha Tsui", but "hkust" must NOT match "HKU Station"
 * — the query has to end exactly on a word boundary, not in the middle of a word.
 */
function matchesWithoutSpaces(words: readonly string[], queryCompact: string): boolean {
  if (queryCompact.length === 0) return false;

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

/**
 * Score one name against one query. Lower is better; `Infinity` means no match.
 *
 * The ladder is intentional: a name that *is* the query beats one that starts with it,
 * which beats a word starting with it, which beats a bare substring, which beats an
 * acronym or space-insensitive match.
 */
interface PreparedQuery {
  /** Latin mixed abbreviations only; existing Chinese/numeric matching is unchanged. */
  abbreviationWords: string[];
  abbreviationLength: number;
  hybrid: boolean;
  norm: string;
  compact: string;
  words: string[];
  /** The query's words under the same plural rule as a stop's name — see `stem`. */
  stems: string[];
  /**
   * The letter mask the cheap reject uses: the query's letters *after* stemming.
   *
   * Function words are excluded for eligible hybrid queries; the new matcher can ignore
   * them even if the published name omits them. For other words it has to be the stemmed
   * set, because the tier that folds plurals would otherwise be
   * unreachable — "Holford Gardens" carries an `s` that "HOLFORD GARDEN" does not publish, and
   * the mask rejected the name before the comparison that tolerates it ever ran. The mask is
   * then a subset of the raw letters, which is what it must be: it may only ever say
   * "impossible", and a letter that stemming removes is not evidence of anything.
   */
  letters: number;
}

/**
 * The query, prepared once per keystroke instead of once per stop.
 *
 * `scoreName` is called 42k times per keystroke (three name fields across the directory),
 * so anything derived from the query — its words, its letter mask — must be computed
 * outside the scan.
 */
function prepareQuery(rawQuery: string): PreparedQuery {
  const norm = normalize(rawQuery);
  const words = norm ? norm.split(" ") : [];
  const stems = words.map(stem);
  const abbreviationWords = words.filter((word) => !ACRONYM_STOP_WORDS.has(word));
  const abbreviationLength = abbreviationWords.reduce((sum, word) => sum + word.length, 0);
  const hybrid = /^[a-z ]+$/.test(norm) && abbreviationLength >= 2;
  return {
    abbreviationWords,
    abbreviationLength,
    hybrid,
    norm,
    compact: norm.replace(/\s+/g, ""),
    words,
    stems,
    // Function words are optional in a hybrid query. Their letters must not make the
    // cheap filter reject a name before that matcher can ignore them.
    letters: letterMask((hybrid ? abbreviationWords.map(stem) : stems).join("")),
  };
}

/**
 * Mix word prefixes and groups of initials without generating every possible abbreviation.
 *
 * Each space-delimited token can be one word prefix ("cen"), or an ordered run of
 * words/initials ("fp", "hongk", "ust"). Compact word fragments need three letters
 * ("cenfp", "hkuni"); shorter prefixes need spaces ("hk un"). This prevents "hkust"
 * from consuming "HKU" plus the first two letters of Station. Whole short words and
 * one-letter initials still work; never match arbitrary character subsequences.
 *
 * Failed states are memoized, so repeated/ambiguous initials do not cause exponential
 * backtracking. Prepared words and query tokens are shared across the whole scan.
 */
function matchesMixedAbbreviation(name: PreparedName, query: PreparedQuery): boolean {
  if (!query.hybrid || query.abbreviationLength > name.abbreviationLength) return false;
  const words = name.abbreviationWords;
  const tokens = query.abbreviationWords;
  const first = tokens[0]?.[0];
  if (!first || words.length < tokens.length || !name.initials.includes(first)) return false;
  // A single compact token cannot gain a new one-word prefix match: that literal tier
  // already ran. Avoid building a state graph for the common one-word stop names.
  if (words.length === 1 && tokens.length === 1 && query.norm === tokens[0]) return false;
  const stride = query.abbreviationLength + 1;
  const tokenStride = tokens.length + 1;
  let failed: Set<number> | undefined;
  const visit = (wordIndex: number, tokenIndex: number, offset: number): boolean => {
    if (tokenIndex === tokens.length) return true;
    if (wordIndex === words.length) return false;
    const key = (wordIndex * tokenStride + tokenIndex) * stride + offset;
    if (failed?.has(key)) return false;
    const word = words[wordIndex]!;
    const token = tokens[tokenIndex]!;
    if (word[0] === token[offset]) {
      // A separately typed fragment is allowed to stop anywhere within one word.
      if (offset === 0 && word.startsWith(token) && visit(wordIndex + 1, tokenIndex + 1, 0)) return true;
      // A compact token can expand a complete word, or just that word's initial.
      if (word.length > 1 && token.startsWith(word, offset)) {
        const end = offset + word.length;
        if (end === token.length
          ? visit(wordIndex + 1, tokenIndex + 1, 0)
          : visit(wordIndex + 1, tokenIndex, end)) return true;
      }
      // Three or more letters can stand for an unfinished word even without a space.
      // Whole words were handled above; trying longer fragments first keeps common
      // typed prefixes cheap, while memoized failures bound ambiguous alternatives.
      let prefix = 0;
      while (prefix < word.length && token[offset + prefix] === word[prefix]) prefix += 1;
      for (let length = Math.min(prefix, word.length - 1); length >= 3; length -= 1) {
        const end = offset + length;
        if (end === token.length
          ? visit(wordIndex + 1, tokenIndex + 1, 0)
          : visit(wordIndex + 1, tokenIndex, end)) return true;
      }
      const end = offset + 1;
      if (end === token.length
        ? visit(wordIndex + 1, tokenIndex + 1, 0)
        : visit(wordIndex + 1, tokenIndex, end)) return true;
    }
    (failed ??= new Set<number>()).add(key);
    return false;
  };
  // A place can be a suffix of a longer operator stop description.
  for (let start = 0; start < words.length; start += 1) {
    if (words[start]![0] === first && visit(start, 0, 0)) return true;
  }
  return false;
}

function scoreName(name: PreparedName, query: PreparedQuery): number {
  const n = name.norm;
  if (!n) return Number.POSITIVE_INFINITY;

  // Cheap reject: a name missing one of the query's letters cannot satisfy any tier below.
  if (query.letters !== 0 && (name.letters & query.letters) !== query.letters) {
    return Number.POSITIVE_INFINITY;
  }

  const queryNorm = query.norm;
  const queryCompact = query.compact;
  if (n === queryNorm) return 0;
  if (n.startsWith(queryNorm)) return 1;

  // Plain loops rather than `some`/`every` with a closure: this runs 42k times per
  // keystroke and the callbacks were the most expensive part of it.
  const words = name.words;
  for (let i = 0; i < words.length; i += 1) {
    if (words[i]!.startsWith(queryNorm)) return 2;
  }
  if (n.includes(queryNorm)) return 3;

  // "tsimshatsui" typed without spaces.
  if (matchesWithoutSpaces(words, queryCompact)) return 4;

  // "hkust" → H.K.U.S.T. (already covered above once periods are stripped) or the
  // initials of a spelled-out name.
  if (name.initials.startsWith(queryCompact)) return 5;
  if (queryCompact.length >= 3 && name.initials.includes(queryCompact)) return 6;

  // Ordered mixed word/initial expansions rank below the existing literal/acronym tiers,
  // but above the loose, unordered word-prefix fallback.
  if (matchesMixedAbbreviation(name, query)) return 6.5;

  // Every word of the query appears somewhere in the name, in any order and possibly with
  // words in between: "tsim sha tsui middle road" still finds "TSIM SHA TSUI BBI - MIDDLE
  // ROAD". Weakest tier of all, because it says nothing about the order.
  const queryStems = query.stems;
  if (queryStems.length > 1) {
    const stems = name.stems;
    let all = true;
    for (let q = 0; q < queryStems.length && all; q += 1) {
      const wanted = queryStems[q]!;
      let found = false;
      for (let w = 0; w < stems.length; w += 1) {
        if (stems[w]!.startsWith(wanted)) {
          found = true;
          break;
        }
      }
      all = found;
    }
    if (all) return 7;
  }

  return Number.POSITIVE_INFINITY;
}

/** Convenience wrapper for callers that only have a raw name (and for the tests). */
export function scoreStopName(name: string, rawQuery: string): number {
  return scoreName(prepareName(name), prepareQuery(rawQuery));
}

export function searchStops(
  stops: readonly StopInfo[],
  rawQuery: string,
  origin: { lat: number; lng: number },
  limit = 12,
): StopSearchHit[] {
  const query = prepareQuery(rawQuery);
  if (query.norm.length === 0) return [];

  type Scored = { stop: StopInfo; score: number; distanceM: number; matchedText: string };
  const scored: Scored[] = [];

  for (const prepared of prepareStops(stops)) {
    // One integer test per stop: a stop whose names are missing a letter of the query can
    // never match, whatever the field. This is what keeps a 14k-stop scan cheap.
    if (query.letters !== 0 && (prepared.letters & query.letters) !== query.letters) continue;

    const [en, tc, sc] = prepared.names as [PreparedName, PreparedName, PreparedName];

    const scoreEn = scoreName(en, query);
    if (scoreEn === 0) {
      scored.push({ stop: prepared.stop, score: 0, distanceM: Number.NaN, matchedText: en.text });
      continue;
    }
    const scoreTc = scoreName(tc, query);
    const scoreSc = scoreName(sc, query);
    const score = Math.min(scoreEn, scoreTc, scoreSc);
    if (score === Number.POSITIVE_INFINITY) continue;

    scored.push({
      stop: prepared.stop,
      score,
      distanceM: Number.NaN,
      matchedText: scoreEn <= Math.min(scoreTc, scoreSc) ? en.text : tc.text || sc.text,
    });
  }

  // Best name match first; among equals, walkable beats far away.
  //
  // Distances are filled in one score group at a time and only as far as the fold below
  // actually reaches: a broad query like "t" matches thousands of stops, and measuring all
  // of them from the device's position was the largest remaining cost per keystroke.
  scored.sort((a, b) => a.score - b.score);

  let distancesReady = 0; // how many leading candidates have a distance (whole groups only)
  const fillDistances = (wanted: number): void => {
    while (distancesReady < wanted && distancesReady < scored.length) {
      const band = scored[distancesReady]?.score;
      let end = distancesReady;
      while (end < scored.length && scored[end]?.score === band) end += 1;
      const group = scored.slice(distancesReady, end);
      for (const item of group) item.distanceM = haversineMeters(origin, item.stop);
      group.sort((a, b) => a.distanceM - b.distanceM);
      scored.splice(distancesReady, group.length, ...group);
      distancesReady = end;
    }
  };

  /* Every candidate resolves through the same canonical operator/direction/pole grouping
   * as nearby and direct navigation. Opening a result preserves that scope; joint partner
   * arrivals are an allowlisted detail-board augmentation, not another stop-row grouping.
   */
  //
  // Folding stops as soon as `limit` rows are on the screen rather than walking a fixed
  // sixty candidates: each candidate used to cost a full sweep of the 14k-stop directory,
  // and almost none of them could still reach the list.
  const shown: Array<{ keys: Set<string> }> = [];
  const hits: StopSearchHit[] = [];
  const candidates = Math.min(scored.length, MAX_SCAN_HITS);
  for (let order = 0; order < candidates && hits.length < limit; order += 1) {
    fillDistances(order + 1);
    const candidate = scored[order];
    if (!candidate) break;

    const cluster = clusterForStop(stops, candidate.stop);
    const merged: StopCluster = cluster
      ? { ...cluster, distanceM: candidate.distanceM }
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

    // One row per stop: a cluster whose anchor pole has already been shown is the same
    // place seen from a neighbouring candidate. Everyone's poles are still queried there,
    // because each pole serves different routes — only the row is suppressed.
    const keys = new Set(merged.poles.map((pole) => `${pole.operator}:${pole.stopId}`));
    const anchor = merged.members[0];
    const anchorKey = anchor ? `${anchor.operator}:${anchor.stopId}` : "";
    const duplicate = anchorKey.length > 0 && shown.some((entry) => entry.keys.has(anchorKey));
    shown.push({ keys });
    if (duplicate) continue;
    hits.push({ cluster: merged, matchedText: candidate.matchedText });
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
  /**
   * Every company that runs this journey, in the order the catalogue lists them.
   *
   * A cross-harbour number is one line to a rider, run by two companies that publish it
   * separately — so the list screen prints "KMB + CTB" on one row instead of two rows reading
   * "104" with one company each. The entry is the representative (its number, termini and
   * optional pattern), not a choice of company.
   */
  operators: Operator[];
}

/** A hit under construction: the prepared code rides along so sorting costs no work. */
type ScoredRoute = RouteSearchHit & { code: string };

/**
 * Order two route numbers the way a rider reads them: 5, 5C, 5X, 9, 102, 102P.
 *
 * Digits compare by value, so "102" comes before "1000" rather than after it, and letters
 * after the number come after the bare number. Replaces `localeCompare(…, "numeric")`,
 * which normalised both codes on every comparison of the sort.
 */
function compareCodes(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(j);
    const digitA = ca >= 48 && ca <= 57;
    const digitB = cb >= 48 && cb <= 57;
    if (digitA && digitB) {
      let endA = i;
      while (endA < a.length && a.charCodeAt(endA) >= 48 && a.charCodeAt(endA) <= 57) endA += 1;
      let endB = j;
      while (endB < b.length && b.charCodeAt(endB) >= 48 && b.charCodeAt(endB) <= 57) endB += 1;
      const numA = Number(a.slice(i, endA));
      const numB = Number(b.slice(j, endB));
      if (numA !== numB) return numA - numB;
      i = endA;
      j = endB;
      continue;
    }
    if (ca !== cb) return ca - cb;
    i += 1;
    j += 1;
  }
  return a.length - i - (b.length - j);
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
  const nameQuery = prepareQuery(rawQuery);
  if (!query && !nameQuery.norm) return [];

  const hits: ScoredRoute[] = [];
  for (const prepared of prepareRoutes(routes)) {
    const code = prepared.code;

    let score = Number.POSITIVE_INFINITY;
    if (query) {
      if (code === query) score = 0;
      else if (code.startsWith(query)) score = 1;
      else if (code.includes(query)) score = 2;
    }

    if (score === Number.POSITIVE_INFINITY && nameQuery.norm) {
      const dest = scoreName(prepared.dest, nameQuery);
      const orig = scoreName(prepared.orig, nameQuery);
      const best = Math.min(dest, orig);
      if (best !== Number.POSITIVE_INFINITY) score = 3 + best * 0.1;
    }

    if (score !== Number.POSITIVE_INFINITY) {
      hits.push({
        entry: prepared.entry,
        score,
        match: score < 3 ? "code" : "name",
        code,
        // The plate and the "KMB + Citybus" label are the route table's answer, so a joint
        // number is painted joint even where only one company's row matched the query. In one
        // order, whatever row represents it: a plate that painted itself blue-then-red for
        // Citybus's copy of 104 and red-then-blue for KMB's would be two designs for one line.
        operators: jointOperatorsOf(prepared.entry.operator, prepared.entry.code).sort(
          (a, b) => OPERATOR_ORDER[a] - OPERATOR_ORDER[b],
        ),
      });
    }
  }

  // Sorting used to re-normalise both codes inside every comparison — for a broad query
  // ("t" matches a third of the catalogue) that was thousands of regex passes on the main
  // thread. The prepared code is carried on the hit and compared directly.
  hits.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const byCode = compareCodes(a.code, b.code);
    if (byCode !== 0) return byCode;
    if (a.entry.operator !== b.entry.operator) return a.entry.operator.localeCompare(b.entry.operator);
    if (a.entry.direction !== b.entry.direction) return a.entry.direction.localeCompare(b.entry.direction);
    // Within one line, the ordinary service is listed before its special variants, so the
    // variant rows read as variations on the row above them rather than as other routes.
    //
    // Two operators say "variant" in two ways and both have to come after the plain row: KMB
    // through `service_type`, Citybus through the `variant` number the build gives each extra
    // journey. Comparing only the first put Citybus's alternates wherever the catalogue
    // happened to append them — it sorted correctly only because the variant rows are appended
    // in `variant` order *and* the sort is stable, which is a property of this V8, not of the
    // code. CTB 9 outbound, whose plain row is one of the operator's own journeys, is the row
    // that made it visible.
    return (
      (a.entry.serviceType ?? 1) - (b.entry.serviceType ?? 1) ||
      (a.entry.variant ?? 0) - (b.entry.variant ?? 0)
    );
  });

  // Two companies, one journey, one row — before the list is cut, so a merge can never push
  // a company out of the visible limit or leave its twin behind in it.
  const merged = mergeJointHits(hits);
  const exact = merged.filter(hit => hit.code === query);
  const rest = merged.filter(hit => hit.code !== query);
  return [...operatorFairOrder(exact), ...rest].slice(0, limit);
}

/**
 * The route rows to offer for a typed number, with room left for its neighbours.
 *
 * A rider who types "970" has asked about one line, and the line is always answered first — but
 * the answer used to stop there. The list was cut to the rows whose code *is* the query, so 970X,
 * which is a different bus stopping in different places, sat invisible behind an exact match the
 * rider had already found. Typing a whole number is not a request to see one number and nothing
 * else; it is the most specific thing they could say about a family of them.
 *
 * So the exact number keeps the head of the list — all of its journeys, because that is the line
 * they asked for — and `neighbours` slots are held back for the numbers that merely contain what
 * they typed. The reserve is why a line with many journeys (110 has four service types and a
 * second company) cannot push 110X off the end, and it is a *reserve*, not a ration: when there
 * is no related number, the exact one uses the whole list.
 */
export function codeMatchList(
  hits: readonly RouteSearchHit[],
  rawQuery: string,
  options: { max?: number; neighbours?: number } = {},
): RouteSearchHit[] {
  const max = options.max ?? 12;
  const neighbours = options.neighbours ?? 3;
  const typed = normalizeCode(rawQuery);
  const codeHits = hits.filter((hit) => hit.match === "code");
  if (!typed) return codeHits.slice(0, max);

  const same = operatorFairOrder(codeHits.filter((hit) => normalizeCode(hit.entry.code) === typed));
  const related = codeHits.filter((hit) => normalizeCode(hit.entry.code) !== typed);
  // No number matches whole: the ranking already answers this, and it never stopped anyone.
  if (same.length === 0) return codeHits.slice(0, max);

  const head = same.slice(0, Math.max(0, max - (related.length > 0 ? neighbours : 0)));
  return [...head, ...related.slice(0, max - head.length)];
}

/** Equal code matches share the result budget across companies before extra patterns. */
function operatorFairOrder<T extends {entry: RouteEntry}>(hits: readonly T[]): T[] {
  const queues = new Map<Operator, T[]>();
  for (const hit of hits) {
    const list = queues.get(hit.entry.operator) ?? [];
    list.push(hit); queues.set(hit.entry.operator, list);
  }
  for (const list of queues.values()) list.sort((a,b) =>
    (a.entry.variant ?? 0) - (b.entry.variant ?? 0) || (a.entry.serviceType ?? 1) - (b.entry.serviceType ?? 1));
  const result: T[] = [];
  while (result.length < hits.length) for (const list of queues.values()) {
    const hit = list.shift(); if (hit) result.push(hit);
  }
  return result;
}

/**
 * Do these two catalogue rows describe the same journey, published by two companies?
 *
 * Only the ordinary patterns of a jointly operated number pair up. A variant is a *specific
 * journey* — Citybus's "Express", KMB's short-working — and folding one company's variant into
 * the other company's plain row would hide the thing the rider opened the search for.
 *
 * The direction letter is not compared. The two companies number their bounds independently
 * (KMB's outbound for 102 runs to Mei Foo, Citybus's to Shau Kei Wan), so the terminus is the
 * only common fact: the rows pair when either end is the same place. Comparing the letter
 * instead would join 101 in one direction with 101 in the other.
 */
function pairsJointly(a: RouteEntry, b: RouteEntry): boolean {
  if (a.operator === b.operator) return false;
  if (!isFranchisedPair(a.operator, b.operator)) return false;
  // The same number, not merely two jointly operated ones: "102" and "102X" are different
  // routes that happen to share a terminus.
  if (a.code.trim().toUpperCase() !== b.code.trim().toUpperCase()) return false;
  if (!isJointRoute(a.code)) return false;

  const keyA = realisationKey(a);
  const keyB = realisationKey(b);

  // The measured pairing decides first, and it decides alone. The ledger works out which of the
  // two companies' published journeys are the same bus from their stop lists, which is the only
  // evidence that survives a service type number or a terminus name, and it is a 1:1 answer: one
  // journey, one twin.
  //
  // Reading it as a hint instead of the answer is what left a KMB-only row in R8's results. KMB's
  // service type 1 runs Disneyland to the interchange without calling at Inspiration Lake and
  // Citybus publishes no such journey; the terminus matched Citybus's ordinary row, so the greedy
  // merge handed it that row — and KMB's service type 2, which *is* Citybus's ordinary journey
  // (five stops against five), was left with nobody to pair with and printed as a KMB-only entry
  // for a number both companies run.
  if (jointSameJourney(a.code, keyA, keyB)) return true;

  // Specials pair by that table and by nothing else: a service type or a variant is a specific
  // bus, and two the ledger did not pair are two rows for the rider to choose between.
  const special = (row: RouteEntry) => row.variant !== undefined || (row.serviceType ?? 1) !== 1;
  if (special(a) || special(b)) return false;

  // A row the ledger already paired is spoken for. This is the other half of the rule above: the
  // terminus matching is a guess, and a guess must not take a partner that the measurement gave
  // to a different row.
  if (jointHasTwin(a.code, keyA) || jointHasTwin(b.code, keyB)) return false;

  // The bound correspondence the generated table measured from the stop lists is a second,
  // stronger reason to pair two rows: it is the only thing that does so where the companies
  // spell the terminus differently — 103 ("POKFIELD RD" against "Pokfield Road"), 601 ("PO TAT"
  // against "Po Tat Estate"), 985 ("WAN CHAI" against "Causeway Bay") — seventeen of these
  // numbers, each of which was two rows in this list for a rider to choose between.
  //
  // It is used *as well as* the terminus, not instead of it: the table is regenerated a few
  // times a year, and a number whose network has just been reorganised should still pair by
  // name while the table catches up.
  const partner = jointPartnerBound(a.code, a.operator, a.direction);
  if (partner !== null && partner === b.direction) return true;

  return samePlace(a.destination, b.destination) || samePlace(a.origin, b.origin);
}

/** A franchised pair is KMB/LWB with Citybus; a minibus never joins one. */
function isFranchisedPair(a: Operator, b: Operator): boolean {
  const franchise = (operator: Operator) => operator === "KMB" || operator === "LWB" || operator === "CTB";
  return franchise(a) && franchise(b);
}

/** The order the app prints companies in, so a row always reads "KMB + CTB". */
const OPERATOR_ORDER: Record<Operator, number> = { KMB: 0, LWB: 1, CTB: 2, NLB: 3, GMB: 4 };

/** The company a row belongs to, with LWB folded into KMB — one bus company either way. */
function companyOf(operator: Operator): Operator {
  return operator === "LWB" ? "KMB" : operator;
}

/**
 * One row per journey: the second company joins the first row's operator list.
 *
 * A row joins at most one other company's row, per company. Without that, a number whose one
 * journey is another number's two — 110's KMB circular against Citybus's two directions — would
 * fold both of them into one row and leave the rider with a direction they cannot pick.
 */
function mergeJointHits(hits: readonly ScoredRoute[]): ScoredRoute[] {
  const out: ScoredRoute[] = [];
  const members = new Map<ScoredRoute, Set<Operator>>();
  for (const hit of hits) {
    const twin = out.find(
      (kept) =>
        pairsJointly(kept.entry, hit.entry) &&
        !members.get(kept)!.has(companyOf(hit.entry.operator)),
    );
    if (!twin) {
      out.push(hit);
      // Members are the rows in the group, not the painted operator list: every joint row is
      // already painted with both companies before it gets here.
      members.set(hit, new Set([companyOf(hit.entry.operator)]));
      continue;
    }
    members.get(twin)!.add(companyOf(hit.entry.operator));
    for (const operator of hit.operators) {
      if (!twin.operators.includes(operator)) twin.operators.push(operator);
    }
    twin.operators.sort((a, b) => OPERATOR_ORDER[a] - OPERATOR_ORDER[b]);
  }
  return out;
}
