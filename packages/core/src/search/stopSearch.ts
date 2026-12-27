import { clusterForStop, gridOf, haversineMeters } from "../geo.js";
import type { StopCluster } from "../geo.js";
import type { StopInfo } from "../types.js";
import { normalizeSearchText } from "./normalize.js";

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

/** How many raw name matches to fold into clusters before truncating to `limit`. Unchanged. */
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
export interface PreparedName {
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

export function prepareName(text: string): PreparedName {
  const norm = text ? normalizeSearchText(text) : "";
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

/**
 * Caches keyed by the array identity.
 *
 * The app hands the same stop directory and route catalogue to every keystroke, so the
 * prepared copy survives for the life of the data and is thrown away with it.
 */
const preparedStops = new WeakMap<readonly StopInfo[], PreparedStop[]>();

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

/**
 * Prepare the search indexes now rather than on the first keystroke.
 *
 * Preparing is a one-off cost (~4k names for the route catalogue, ~42k for the stops) that
 * would otherwise land on the first letter the rider types. The app calls this once the
 * directory has loaded, when there is nothing else to do.
 */
export function warmStopSearchIndex(stops: readonly StopInfo[]): void {
  prepareStops(stops);
  gridOf(stops);
}

/** Words that do not contribute a letter to an acronym: HKUST, not HKUoSaT. */
const ACRONYM_STOP_WORDS = new Set(["of", "and", "the", "at", "in", "on", "to", "for", "&"]);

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
export interface PreparedQuery {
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
export function prepareQuery(rawQuery: string): PreparedQuery {
  const norm = normalizeSearchText(rawQuery);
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
      if (offset === 0 && word.startsWith(token) && visit(wordIndex + 1, tokenIndex + 1, 0))
        return true;
      // A compact token can expand a complete word, or just that word's initial.
      if (word.length > 1 && token.startsWith(word, offset)) {
        const end = offset + word.length;
        if (
          end === token.length
            ? visit(wordIndex + 1, tokenIndex + 1, 0)
            : visit(wordIndex + 1, tokenIndex, end)
        )
          return true;
      }
      // Three or more letters can stand for an unfinished word even without a space.
      // Whole words were handled above; trying longer fragments first keeps common
      // typed prefixes cheap, while memoized failures bound ambiguous alternatives.
      let prefix = 0;
      while (prefix < word.length && token[offset + prefix] === word[prefix]) prefix += 1;
      for (let length = Math.min(prefix, word.length - 1); length >= 3; length -= 1) {
        const end = offset + length;
        if (
          end === token.length
            ? visit(wordIndex + 1, tokenIndex + 1, 0)
            : visit(wordIndex + 1, tokenIndex, end)
        )
          return true;
      }
      const end = offset + 1;
      if (
        end === token.length
          ? visit(wordIndex + 1, tokenIndex + 1, 0)
          : visit(wordIndex + 1, tokenIndex, end)
      )
        return true;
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

export function scoreName(name: PreparedName, query: PreparedQuery): number {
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

  // Nearest first, whatever the name score: the rider is standing somewhere, and a stop
  // they can walk to whose name merely contains the query is worth more than an exact
  // namesake across the harbour. The score is the tie-break between stops at (nearly) the
  // same distance, so among equally near stops the better name match still leads, and any
  // remaining tie falls to the stop's stable identity rather than scan order.
  //
  // Distance first means every match has to be measured before anything can be cut: the
  // nearest match may sit in any score band, so filling distances lazily per band (the old
  // score-first order) would never see it. That is one haversine per *match* — the letter
  // mask above has already rejected the rest of the directory — not one per stop.
  for (const item of scored) item.distanceM = haversineMeters(origin, item.stop);
  scored.sort(
    (a, b) =>
      a.distanceM - b.distanceM ||
      a.score - b.score ||
      `${a.stop.operator}:${a.stop.stopId}`.localeCompare(`${b.stop.operator}:${b.stop.stopId}`),
  );

  /* Every candidate resolves through the same canonical operator/direction/pole grouping
   * as nearby and direct navigation. Opening a result preserves that scope; joint partner
   * arrivals are an allowlisted detail-board augmentation, not another stop-row grouping.
   */
  //
  // Folding stops as soon as `limit` rows are on the screen, walking candidates nearest
  // first: each candidate used to cost a full sweep of the 14k-stop directory, and almost
  // none of them could still reach the list. The scan bound is the original one — the
  // sixty nearest candidates — so distance-first ordering changes their order, not how
  // many of them are examined.
  const shown: Array<{ keys: Set<string> }> = [];
  const collected: Array<{ hit: StopSearchHit; score: number }> = [];
  const candidates = Math.min(scored.length, MAX_SCAN_HITS);
  for (let order = 0; order < candidates && collected.length < limit; order += 1) {
    const candidate = scored[order];
    if (!candidate) break;

    // Distances on the cluster are measured from the rider (`origin`), like every other
    // cluster: its distance is the nearest pole's, which can be nearer than the matched
    // pole when the cluster's other poles carry different name fields.
    const cluster = clusterForStop(stops, candidate.stop, origin);
    const merged: StopCluster = cluster ?? {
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
    collected.push({
      hit: { cluster: merged, matchedText: candidate.matchedText },
      score: candidate.score,
    });
  }

  // Candidates were walked by the matched pole's distance, but a row prints its cluster's
  // distance — the nearest pole's, measured from the rider above. Where a cluster's nearest
  // pole is nearer than the pole that matched, that row belongs earlier than the walk put
  // it, so the shown rows are put in the order they will be read: distance first, then the
  // name score, then the cluster's stable identity.
  collected.sort(
    (a, b) =>
      a.hit.cluster.distanceM - b.hit.cluster.distanceM ||
      a.score - b.score ||
      a.hit.cluster.id.localeCompare(b.hit.cluster.id),
  );
  return collected.map(({ hit }) => hit);
}
