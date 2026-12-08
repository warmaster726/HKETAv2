import { clusterForStop, gridOf, haversineMeters } from "./geo.js";
import type { StopCluster } from "./geo.js";
import { isJointRoute, jointOperatorsOf } from "./joint.js";
import { jointSameJourney, realisationKey } from "./jointLedger.js";
import { routeDisplayOperator } from "./operators.js";
import type { GmbRegion, Operator, RouteEntry, StopInfo } from "./types.js";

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
  /**
   * The published origin and destination, one prepared name per language.
   *
   * A terminus is published in English and Chinese, and a rider may name either — “堅尼地城” is
   * as much a destination as “Kennedy Town”. Preparing only the English field, as this used to,
   * made every Chinese place in a route query unreachable even though stop search understood it.
   */
  orig: PreparedName[];
  dest: PreparedName[];
}

/** The published names of one terminus, deduplicated and prepared once. */
function prepareTerminus(names: RouteEntry["origin"]): PreparedName[] {
  return [
    ...new Set([names.en, names.tc, names.sc].filter((name): name is string => Boolean(name))),
  ].map(prepareName);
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
    orig: prepareTerminus(entry.origin),
    dest: prepareTerminus(entry.destination),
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
export function warmSearchIndex(stops: readonly StopInfo[], routes: readonly RouteEntry[]): void {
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

/* ---------------------------------------------------------- reading a query -- */

/**
 * One query, read as the parts a rider can combine.
 *
 * A route lookup used to be one thing or the other: the whole query was a number, or the whole
 * query was a place. "KMB 5C", "23 Wan Chai" and "NT GMB 69" are neither — they name a company,
 * a number and (sometimes) a destination at the same time, and each part narrows the others.
 * This is the reading, kept separate from the scan so the rules can be tested and the screen can
 * show what it understood.
 */
export interface ParsedRouteQuery {
  /** The published words left after the company and the number were taken out. */
  name: string;
  /**
   * The same words with only the company (and minibus region) taken out.
   *
   * It keeps the number because a terminus is allowed to contain one — "Central Pier 3" — and
   * that reading has to survive the parser having seen a number it could have matched instead.
   */
  literal: string;
  /** The route number the words spell ("5C", "N21A", "69"), or null when none was typed. */
  code: string | null;
  /**
   * The whole remaining text read as a number.
   *
   * Route numbers are printed without spaces, so a rider may type one with them ("5 C"). It is
   * also how a code made only of letters is still answered, which is why the whole-text reading
   * stays available beside the token one. Empty when the text holds Chinese: the digits in
   * "中環3號碼頭" are part of the name of the pier, not a number standing on its own.
   */
  compactCode: string;
  /** Companies asked for, in plate order. Empty means "any company". */
  operators: Operator[];
  /** Minibus region asked for with the minibus words ("NT GMB"), or null. */
  region: GmbRegion | null;
}

/** One company (and optionally a minibus region) as riders write it, split into words. */
interface CompanyPhrase {
  tokens: readonly string[];
  operator?: Operator;
  region?: GmbRegion;
}

/**
 * The company words the search understands, in both languages.
 *
 * These are read as words, not as letters inside a name: "KMB" is a filter, but a terminus
 * containing the letters k-m-b is a place. The minibus region is never read on its own — 九龍 is
 * Kowloon before it is a minibus region — so it only appears in phrases that also say minibus,
 * such as "NT GMB" and 新界小巴. "Mini bus" and "City Bus" are spelled as two words by the
 * operators themselves, so both spellings are listed.
 */
const COMPANY_PHRASES: readonly CompanyPhrase[] = [
  { tokens: ["kmb"], operator: "KMB" },
  { tokens: ["kmb", "bus"], operator: "KMB" },
  { tokens: ["九巴"], operator: "KMB" },
  { tokens: ["九龍巴士"], operator: "KMB" },
  { tokens: ["九龙巴士"], operator: "KMB" },

  { tokens: ["lwb"], operator: "LWB" },
  { tokens: ["lwb", "bus"], operator: "LWB" },
  { tokens: ["long", "win"], operator: "LWB" },
  { tokens: ["long", "win", "bus"], operator: "LWB" },
  { tokens: ["longwin"], operator: "LWB" },
  { tokens: ["龍運"], operator: "LWB" },
  { tokens: ["龍運巴士"], operator: "LWB" },

  { tokens: ["ctb"], operator: "CTB" },
  { tokens: ["ctb", "bus"], operator: "CTB" },
  { tokens: ["citybus"], operator: "CTB" },
  { tokens: ["city", "bus"], operator: "CTB" },
  { tokens: ["城巴"], operator: "CTB" },

  { tokens: ["nlb"], operator: "NLB" },
  { tokens: ["nlb", "bus"], operator: "NLB" },
  { tokens: ["new", "lantao", "bus"], operator: "NLB" },
  { tokens: ["new", "lantau", "bus"], operator: "NLB" },
  { tokens: ["lantao", "bus"], operator: "NLB" },
  { tokens: ["lantau", "bus"], operator: "NLB" },
  { tokens: ["大嶼山巴士"], operator: "NLB" },
  { tokens: ["新大嶼山巴士"], operator: "NLB" },
  { tokens: ["嶼巴"], operator: "NLB" },

  { tokens: ["gmb"], operator: "GMB" },
  { tokens: ["green", "minibus"], operator: "GMB" },
  { tokens: ["green", "gmb"], operator: "GMB" },
  { tokens: ["minibus"], operator: "GMB" },
  { tokens: ["mini", "bus"], operator: "GMB" },
  { tokens: ["專線小巴"], operator: "GMB" },
  { tokens: ["綠色專線小巴"], operator: "GMB" },
  { tokens: ["綠小"], operator: "GMB" },
  { tokens: ["小巴"], operator: "GMB" },

  { tokens: ["hki", "gmb"], operator: "GMB", region: "HKI" },
  { tokens: ["hki", "minibus"], operator: "GMB", region: "HKI" },
  { tokens: ["hk", "island", "gmb"], operator: "GMB", region: "HKI" },
  { tokens: ["hk", "island", "minibus"], operator: "GMB", region: "HKI" },
  { tokens: ["hong", "kong", "island", "gmb"], operator: "GMB", region: "HKI" },
  { tokens: ["hong", "kong", "island", "minibus"], operator: "GMB", region: "HKI" },
  { tokens: ["港島小巴"], operator: "GMB", region: "HKI" },
  { tokens: ["港島專線小巴"], operator: "GMB", region: "HKI" },
  { tokens: ["港島區小巴"], operator: "GMB", region: "HKI" },
  { tokens: ["港島區專線小巴"], operator: "GMB", region: "HKI" },
  { tokens: ["香港島小巴"], operator: "GMB", region: "HKI" },
  { tokens: ["香港島專線小巴"], operator: "GMB", region: "HKI" },
  { tokens: ["港岛小巴"], operator: "GMB", region: "HKI" },
  { tokens: ["港岛专线小巴"], operator: "GMB", region: "HKI" },

  { tokens: ["kln", "gmb"], operator: "GMB", region: "KLN" },
  { tokens: ["kln", "minibus"], operator: "GMB", region: "KLN" },
  { tokens: ["kowloon", "gmb"], operator: "GMB", region: "KLN" },
  { tokens: ["kowloon", "minibus"], operator: "GMB", region: "KLN" },
  { tokens: ["九龍小巴"], operator: "GMB", region: "KLN" },
  { tokens: ["九龍專線小巴"], operator: "GMB", region: "KLN" },
  { tokens: ["九龍區小巴"], operator: "GMB", region: "KLN" },
  { tokens: ["九龍區專線小巴"], operator: "GMB", region: "KLN" },
  { tokens: ["九龙小巴"], operator: "GMB", region: "KLN" },
  { tokens: ["九龙专线小巴"], operator: "GMB", region: "KLN" },

  { tokens: ["nt", "gmb"], operator: "GMB", region: "NT" },
  { tokens: ["nt", "minibus"], operator: "GMB", region: "NT" },
  { tokens: ["new", "territories", "gmb"], operator: "GMB", region: "NT" },
  { tokens: ["new", "territories", "minibus"], operator: "GMB", region: "NT" },
  { tokens: ["新界小巴"], operator: "GMB", region: "NT" },
  { tokens: ["新界專線小巴"], operator: "GMB", region: "NT" },
  { tokens: ["新界區小巴"], operator: "GMB", region: "NT" },
  { tokens: ["新界區專線小巴"], operator: "GMB", region: "NT" },
];

/** Longest first, so "new territories minibus" is read before the "gmb" inside it. */
const COMPANY_PHRASES_LONGEST_FIRST = [...COMPANY_PHRASES].sort(
  (a, b) => b.tokens.length - a.tokens.length,
);

/** The company phrase that starts at `index`, if any. */
function companyPhraseAt(
  tokens: readonly string[],
  index: number,
): (CompanyPhrase & { length: number }) | null {
  for (const phrase of COMPANY_PHRASES_LONGEST_FIRST) {
    if (phrase.tokens.length > tokens.length - index) continue;
    let matches = true;
    for (let i = 0; i < phrase.tokens.length && matches; i += 1) {
      matches = tokens[index + i] === phrase.tokens[i];
    }
    if (matches) return { ...phrase, length: phrase.tokens.length };
  }
  return null;
}

/**
 * Words riders put around a route or a place that carry no route or place of their own.
 *
 * "5C to Tsim Sha Tsui", "route 5C", "5C 巴士", "5C號線" and "No. 5C" all ask the same question
 * as "5C Tsim Sha Tsui". A connector is dropped rather than searched for: left in, it became a
 * place word that no terminus could match, so the number and the real destination were both
 * thrown away with it.
 *
 * The list is deliberately short. Every entry is a word that cannot be part of a published
 * terminus of this catalogue: "bus" is not searched for because the termini that say "Bus
 * Terminus" still match on "terminus"; "to" leaves "Kwa Wan" of "To Kwa Wan" still findable.
 */
const CONNECTOR_WORDS = new Set([
  "to",
  "towards",
  "toward",
  "via",
  "going",
  "the",
  "at",
  "for",
  "direction",
  "bus",
  "buses",
  "route",
  "routes",
  "rte",
  "line",
  "service",
  "no",
  "number",
  "num",
  "去",
  "往",
  "至",
  "到",
  "向",
  "經",
  "经",
  "途經",
  "途经",
  "開往",
  "开往",
  "巴士",
  "公交",
  "路線",
  "路线",
  "線",
  "綫",
  "线",
  "號",
  "号",
  "號線",
  "号线",
  "方向",
]);

/**
 * Chinese connectors that arrive glued to the word they modify.
 *
 * Chinese is written without spaces, so a direction word or a “route” marker is part of the
 * same run as the place: "往尖沙咀" is 往 + 尖沙咀, and "5號線" is 5 + 號線. They are peeled off
 * the word rather than dropped whole, because the rest of the word is the place.
 */
const CONNECTOR_PREFIXES = [
  "開往",
  "开往",
  "途經",
  "途经",
  "往",
  "去",
  "至",
  "到",
  "向",
  "經",
  "经",
];

/** “Towards”: peeled off any word, because the rest of it is still the place. */
const DIRECTION_SUFFIXES = ["方向"];

/**
 * Route markers: "5號線" is the number 5, but "循環線" and "維港1號" are names of their own.
 *
 * A marker is peeled only off a word that carries a number, so a rider who writes a route the
 * Chinese way still gets the number, and a place whose name ends in 線 or 號 keeps its name.
 */
const ROUTE_MARKER_SUFFIXES = ["號線", "号线", "路線", "路线", "號", "号", "線", "綫", "线"];

const CONNECTOR_SUFFIXES = [...DIRECTION_SUFFIXES, ...ROUTE_MARKER_SUFFIXES];

/** Whether this suffix may be peeled off `word`: direction words always, route markers with a number. */
function peelsOff(word: string, suffix: string): boolean {
  if (word.length <= suffix.length) return false;
  return DIRECTION_SUFFIXES.includes(suffix) || /\d/.test(word);
}

/** One word with its connector peeled away; empty when the word was only a connector. */
function withoutConnectors(token: string): string {
  let word = token;
  for (const prefix of CONNECTOR_PREFIXES) {
    if (word.length > prefix.length && word.startsWith(prefix)) {
      word = word.slice(prefix.length);
      break;
    }
  }
  for (const suffix of CONNECTOR_SUFFIXES) {
    if (word.endsWith(suffix) && peelsOff(word, suffix)) {
      word = word.slice(0, -suffix.length);
      break;
    }
  }
  return CONNECTOR_WORDS.has(word) ? "" : word;
}

/**
 * A company typed straight onto the number: "kmb5c", "citybus10", "minibus69", "九巴5C".
 *
 * The company words are matched as whole words, so a rider who did not put a space between the
 * company and the number used to get one word that was neither: "kmb5c" was read as a number
 * called KMB5C. The number has to look like a number on its own before the word is split, so
 * "kmb" and a place called "citybus..." are left alone.
 */
const GLUED_COMPANY_PREFIXES = ["longwin", "citybus", "minibus", "kmb", "lwb", "ctb", "nlb", "gmb"];

/**
 * The same for Chinese, which has no spaces: "九巴5C", "城巴10號線", "九龍小巴69".
 *
 * Only the company names that are written as one Chinese word take part, and only when the rest
 * of the word still carries a number — "九巴" alone is a filter, not a prefix to peel.
 */
const GLUED_CJK_COMPANY_PREFIXES: readonly string[] = [
  ...new Set(
    COMPANY_PHRASES.flatMap((phrase) => {
      const word = phrase.tokens.length === 1 ? phrase.tokens[0]! : "";
      return /^[\u3400-\u9fff]+$/.test(word) ? [word] : [];
    }),
  ),
].sort((a, b) => b.length - a.length);

/**
 * A route number written straight onto a Chinese place: "中環5C", "尖沙咀碼頭5".
 *
 * The number has to be the tail of the word, so a place whose own name holds a number keeps it:
 * "中環3號碼頭" and "維港1號" are names, not a number with a place around it.
 */
const GLUED_CJK_NUMBER = /^([\u3400-\u9fff]+?)(\d+[a-z][a-z0-9]*|\d+)$/;

function splitGluedToken(token: string): string[] {
  const latin = GLUED_COMPANY_PREFIXES.find(
    (candidate) => token.startsWith(candidate) && isRouteNumberToken(token.slice(candidate.length)),
  );
  if (latin) return [latin, token.slice(latin.length)];

  const out: string[] = [];
  let rest = token;
  let peeled = true;
  while (peeled && /\d/.test(rest)) {
    peeled = false;
    for (const prefix of GLUED_CJK_COMPANY_PREFIXES) {
      if (rest.length > prefix.length && rest.startsWith(prefix)) {
        out.push(prefix);
        rest = rest.slice(prefix.length);
        peeled = true;
        break;
      }
    }
  }

  // A number written at the front of the place it goes to: "10堅尼地城", "城巴10堅尼地城".
  // A Chinese name that counts its piers keeps its own number ("3號碼頭"), so a word whose
  // Chinese part starts with 號 is read as a name and left whole.
  const leading = /^(\d{1,4})([\u3400-\u9fff]+)$/.exec(rest);
  if (leading && isRouteNumberToken(leading[1]!) && !/^[號号]/.test(leading[2]!)) {
    out.push(leading[1]!, leading[2]!);
    return out;
  }

  const number = GLUED_CJK_NUMBER.exec(rest);
  if (number) {
    out.push(number[1]!, number[2]!);
  } else if (rest.length > 0) {
    out.push(rest);
  }
  return out;
}

function splitGluedTokens(tokens: readonly string[]): string[] {
  return tokens.flatMap(splitGluedToken);
}

/** A minibus region named on its own, for "GMB NT 69" as well as "NT GMB 69". */
const REGION_PHRASES: readonly { tokens: readonly string[]; region: GmbRegion }[] = [
  { tokens: ["hong", "kong", "island"], region: "HKI" },
  { tokens: ["hk", "island"], region: "HKI" },
  { tokens: ["hki"], region: "HKI" },
  { tokens: ["香港島"], region: "HKI" },
  { tokens: ["港島區"], region: "HKI" },
  { tokens: ["港島"], region: "HKI" },

  { tokens: ["new", "territories"], region: "NT" },
  { tokens: ["n", "t"], region: "NT" },
  { tokens: ["nt"], region: "NT" },
  { tokens: ["新界區"], region: "NT" },
  { tokens: ["新界"], region: "NT" },

  { tokens: ["kln"], region: "KLN" },
  { tokens: ["kowloon"], region: "KLN" },
  { tokens: ["九龍區"], region: "KLN" },
  { tokens: ["九龍"], region: "KLN" },
  { tokens: ["九龙区"], region: "KLN" },
  { tokens: ["九龙"], region: "KLN" },
];

/** Longest first, so "hong kong island" is read before "island" or "hong". */
const REGION_PHRASES_LONGEST_FIRST = [...REGION_PHRASES].sort(
  (a, b) => b.tokens.length - a.tokens.length,
);

/** The region phrase that starts at `index`, if any. */
function regionPhraseAt(
  tokens: readonly string[],
  index: number,
): { region: GmbRegion; length: number } | null {
  for (const phrase of REGION_PHRASES_LONGEST_FIRST) {
    if (phrase.tokens.length > tokens.length - index) continue;
    let matches = true;
    for (let i = 0; i < phrase.tokens.length && matches; i += 1) {
      matches = tokens[index + i] === phrase.tokens[i];
    }
    if (matches) return { region: phrase.region, length: phrase.tokens.length };
  }
  return null;
}

/**
 * Does this word look like a printed route number — "5", "5C", "N21A", "970X", "69"?
 *
 * Hong Kong numbers are digits with at most a short letter group on either side, so a word
 * outside that shape is a name, not a number. The test is deliberately generous about what a
 * *number* may look like: rejecting one the catalogue does publish would make it unreachable,
 * while accepting a name as a number only ever widens the stricter reading below.
 */
function isRouteNumberToken(value: string): boolean {
  if (value.length > 6) return false;
  return /^[a-z]{0,3}\d{1,4}[a-z]{0,2}$/.test(value.toLowerCase());
}

/** A word that can be a piece of a number typed with spaces: "5 C" is 5C, "N 21" is N21. */
function isCodeFragment(value: string): boolean {
  return isRouteNumberToken(value) || /^[a-z]$/.test(value);
}

/**
 * Read a route query into the company, number and destination it names.
 *
 * The reading is additive rather than exclusive: "5C Tsim Sha Tsui" names a number *and* a place,
 * "NT GMB 69" a region, a company and a number. What is left after the company words is then read
 * twice — once with the number taken out (the strict reading, where every part must hold) and
 * once whole (`literal`, so a terminus that itself contains a number still answers). The search
 * applies both, which is why "Central Pier 3" can be a destination and a number 3 at once without
 * either reading suppressing the other.
 */
/** One Chinese character, used wherever Chinese text has to be told apart from Latin text. */
const CJK = /[\u3400-\u9fff]/;

export function parseRouteQuery(rawQuery: string): ParsedRouteQuery {
  const norm = normalize(rawQuery)
    // Chinese is written without spaces, so "中環5C" arrives as one word. A Latin letter beside a
    // Chinese character is always a word boundary to the reader; a digit is not — "3號碼頭" is a
    // pier, so the digits stay with the Chinese name until `splitGluedToken` has looked at them.
    .replace(/([\u3400-\u9fff])(?=[a-z])/g, "$1 ")
    .replace(/([a-z])(?=[\u3400-\u9fff])/g, "$1 ");
  const tokens = splitGluedTokens(norm ? norm.split(" ") : []);
  const consumed: boolean[] = new Array(tokens.length).fill(false);
  const operators: Operator[] = [];
  let region: GmbRegion | null = null;

  for (let i = 0; i < tokens.length;) {
    const phrase = companyPhraseAt(tokens, i);
    if (!phrase) {
      i += 1;
      continue;
    }
    if (phrase.operator && !operators.includes(phrase.operator)) operators.push(phrase.operator);
    if (phrase.region) region = phrase.region;
    for (let j = 0; j < phrase.length; j += 1) consumed[i + j] = true;
    i += phrase.length;
  }

  // "GMB NT 69" names the same region as "NT GMB 69": the minibus word is what makes a place
  // name a region, and it may come first. The region word has to stand before the number on its
  // own — "GMB Kowloon Bay" is a place, not the Kowloon company.
  if (region === null && operators.includes("GMB")) {
    for (let i = 0; i < tokens.length && region === null; i += 1) {
      if (consumed[i]) continue;
      const found = regionPhraseAt(tokens, i);
      if (!found) continue;
      const next = i + found.length;
      if (next < tokens.length && !isRouteNumberToken(tokens[next]!)) continue;
      region = found.region;
      for (let j = 0; j < found.length; j += 1) consumed[i + j] = true;
    }
  }

  const remaining = tokens
    .filter((_, index) => !consumed[index])
    .map(withoutConnectors)
    .filter((token) => token.length > 0);
  const literal = remaining.join(" ");
  // A number reading only exists when what is left is a number: the digits inside a Chinese name
  // ("中環3號碼頭", "維港1號") belong to the place, so that query is read as a place, not as route 3.
  const compactCode = CJK.test(literal) ? "" : normalizeCode(literal);

  // A number typed apart — "5 C", "N 21" — is the whole of what is left, so read it as one.
  let code: string | null = null;
  let nameTokens = remaining;
  if (remaining.length > 0 && remaining.every(isCodeFragment)) {
    const joined = normalizeCode(remaining.join(""));
    if (isRouteNumberToken(joined)) {
      code = joined;
      nameTokens = [];
    }
  }

  // Otherwise take the number token, together with a stray letter beside it, and leave the rest
  // as the place. "5c tsim" is number 5C to Tsim; "tsz wan shan 5c" is the same question asked
  // the other way round.
  if (!code) {
    const at = remaining.findIndex(isRouteNumberToken);
    if (at >= 0) {
      let start = at;
      let end = at + 1;
      while (start > 0 && at - start < 2 && /^[a-z]$/.test(remaining[start - 1]!)) start -= 1;
      while (end < remaining.length && end - at < 3 && /^[a-z]$/.test(remaining[end]!)) end += 1;
      let joined = normalizeCode(remaining.slice(start, end).join(""));
      if (!isRouteNumberToken(joined)) {
        start = at;
        end = at + 1;
        joined = normalizeCode(remaining[at]!);
      }
      code = joined;
      nameTokens = remaining.filter((_, index) => index < start || index >= end);
    }
  }

  return { code, name: nameTokens.join(" "), literal, compactCode, operators, region };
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
 * Where the browser answers questions the catalogue cannot.
 *
 * `regionOf` is asked only for a query that names a minibus region, and only about a `GMB` row:
 * the catalogue carries the numeric ids the minibus feed accepts, not the region the department
 * publishes the route under. A row the resolver cannot place is not offered as evidence for a
 * region filter — the same rule as every other missing-data question here.
 */
export interface RouteSearchOptions {
  regionOf?: (entry: RouteEntry) => GmbRegion | null;
}

/**
 * Where a route number sits against a typed one. Lower is better; `Infinity` means no match.
 *
 * Exact beats prefix beats anywhere, the same ladder the whole-query search always used.
 */
function codeTier(routeCode: string, typed: string): number {
  if (routeCode === typed) return 0;
  if (routeCode.startsWith(typed)) return 1;
  if (routeCode.includes(typed)) return 2;
  return Number.POSITIVE_INFINITY;
}

/**
 * The loose "every query word appears somewhere in the name, in any order" tier of `scoreName`.
 *
 * Beside a number it is not evidence. "central pier" matches "Central (Ferry Piers)" word by word,
 * so reading "Central Pier 3" as number 3 plus the place "central pier" made every route whose
 * number contains a 3 appear under a query that was really the name of one terminus. A place that
 * has to narrow a number must be said in order.
 */
const LOOSE_NAME_TIER = 7;

/** The best tier one terminus answers in any of its published languages. */
function bestTerminusTier(names: readonly PreparedName[], query: PreparedQuery): number {
  let best = Number.POSITIVE_INFINITY;
  for (const name of names) {
    const score = scoreName(name, query);
    if (score < best) best = score;
  }
  return best;
}

/** The best name tier either published terminus answers, or `Infinity` for neither. */
function terminusTier(prepared: PreparedRoute, query: PreparedQuery): number {
  return Math.min(bestTerminusTier(prepared.dest, query), bestTerminusTier(prepared.orig, query));
}

/** One published route's reading of a prepared query, or null when it does not answer it. */
function readRoute(
  prepared: PreparedRoute,
  codeQueries: readonly string[],
  nameQuery: PreparedQuery | null,
  literalQuery: PreparedQuery | null,
): { score: number; match: "code" | "name" } | null {
  let score = Number.POSITIVE_INFINITY;
  for (const typed of codeQueries) {
    const tier = codeTier(prepared.code, typed);
    if (tier === Number.POSITIVE_INFINITY) continue;
    if (nameQuery) {
      // A number and a destination is one question: the number has to reach that destination,
      // not merely exist. Without this, "5C Tsim Sha Tsui" answered with every 5C and the rider
      // could not tell which one goes there.
      const place = terminusTier(prepared, nameQuery);
      if (place >= LOOSE_NAME_TIER) continue;
      // …and the number has to be the one typed, not a route that happens to contain it
      // somewhere: "Central Pier 3" is a place, not a request for every 307 in the catalogue.
      if (tier > 1) continue;
    }
    if (tier < score) score = tier;
  }
  if (score !== Number.POSITIVE_INFINITY) return { score, match: "code" };

  // The same words read as a place: "Central Pier 3" is a terminus whose number is part of its
  // name, and taking "3" out as a route number must not make the place unreachable.
  if (!literalQuery?.norm) return null;
  const best = terminusTier(prepared, literalQuery);
  if (best === Number.POSITIVE_INFINITY) return null;
  return { score: 3 + best * 0.1, match: "name" };
}

/** Is this row run by a company (and, for the minibus, in a region) the rider asked for? */
function matchesCompany(
  prepared: PreparedRoute,
  operators: ReadonlySet<Operator>,
  region: GmbRegion | null,
  options: RouteSearchOptions,
): boolean {
  const entry = prepared.entry;
  // The label the app prints decides: a Long Win number is painted LWB even though the catalogue
  // files it under KMB, so "LWB A41" must find it and "KMB A41" must not pretend it is red.
  if (operators.size > 0 && !operators.has(routeDisplayOperator(entry.operator, entry.code))) {
    return false;
  }
  if (region) {
    if (entry.operator !== "GMB") return false;
    if (!options.regionOf || options.regionOf(entry) !== region) return false;
  }
  return true;
}

/**
 * Find routes by number, by where they go, by company — or by any combination of the three.
 *
 * "5c" finds 5C at three operators; "tsz wan shan" finds everything that terminates there;
 * "KMB 5C Tsim Sha Tsui" finds the KMB 5C journeys that actually reach Tsim Sha Tsui, and
 * "NT GMB 69" the New Territories minibus 69 rather than the two other 69s. When a number and a
 * destination are both present the number is required rather than outranking: the destination
 * still has to hold, and the same words are also read whole as a place so a terminus that
 * contains a number stays reachable.
 *
 * A query with a company and nothing else is a filter waiting for a term, not a request for the
 * company's whole catalogue: it returns nothing until a number or a place is typed.
 */
export function searchRoutes(
  routes: readonly RouteEntry[],
  rawQuery: string,
  limit = 6,
  options: RouteSearchOptions = {},
): RouteSearchHit[] {
  const parsed = parseRouteQuery(rawQuery);
  // One number per query: the token the rider typed apart from the place ("5c tsim"), or — when
  // no token was taken out — the whole remaining text compacted ("5 C", and a code made only of
  // letters). The place words only constrain the first reading; in the second they *are* the
  // number, so requiring them of a terminus as well would leave the code unreachable.
  const codeQueries = parsed.code ? [parsed.code] : parsed.compactCode ? [parsed.compactCode] : [];
  const nameQuery = parsed.code && parsed.name ? prepareQuery(parsed.name) : null;
  const literalQuery = parsed.literal ? prepareQuery(parsed.literal) : null;
  if (codeQueries.length === 0 && !literalQuery) return [];

  const operators = new Set(parsed.operators);
  const hits: ScoredRoute[] = [];
  for (const prepared of prepareRoutes(routes)) {
    if (!matchesCompany(prepared, operators, parsed.region, options)) continue;
    const reading = readRoute(prepared, codeQueries, nameQuery, literalQuery);
    if (reading === null) continue;
    hits.push({
      entry: prepared.entry,
      score: reading.score,
      match: reading.match,
      code: prepared.code,
      // The plate and the "KMB + Citybus" label are the route table's answer, so a joint
      // number is painted joint even where only one company's row matched the query. In one
      // order, whatever row represents it: a plate that painted itself blue-then-red for
      // Citybus's copy of 104 and red-then-blue for KMB's would be two designs for one line.
      operators: jointOperatorsOf(prepared.entry.operator, prepared.entry.code).sort(
        (a, b) => OPERATOR_ORDER[a] - OPERATOR_ORDER[b],
      ),
    });
  }

  // Sorting used to re-normalise both codes inside every comparison — for a broad query
  // ("t" matches a third of the catalogue) that was thousands of regex passes on the main
  // thread. The prepared code is carried on the hit and compared directly.
  hits.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const byCode = compareCodes(a.code, b.code);
    if (byCode !== 0) return byCode;
    if (a.entry.operator !== b.entry.operator)
      return a.entry.operator.localeCompare(b.entry.operator);
    if (a.entry.direction !== b.entry.direction)
      return a.entry.direction.localeCompare(b.entry.direction);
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
  // The number the rider typed, not the whole query: "KMB 5C" asks about 5C, and its exact
  // journeys still have to lead the list.
  const typedCode = parsed.code ?? parsed.compactCode;
  const exact = typedCode ? merged.filter((hit) => hit.code === typedCode) : [];
  const rest = typedCode ? merged.filter((hit) => hit.code !== typedCode) : merged;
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
  // The number as the same parser reads it, so "KMB 5C" and "5 C" both keep 5C at the head.
  const parsed = parseRouteQuery(rawQuery);
  const typed = parsed.code ?? parsed.compactCode;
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
function operatorFairOrder<T extends { entry: RouteEntry }>(hits: readonly T[]): T[] {
  const queues = new Map<Operator, T[]>();
  for (const hit of hits) {
    const list = queues.get(hit.entry.operator) ?? [];
    list.push(hit);
    queues.set(hit.entry.operator, list);
  }
  for (const list of queues.values())
    list.sort(
      (a, b) =>
        (a.entry.variant ?? 0) - (b.entry.variant ?? 0) ||
        (a.entry.serviceType ?? 1) - (b.entry.serviceType ?? 1),
    );
  const result: T[] = [];
  while (result.length < hits.length)
    for (const list of queues.values()) {
      const hit = list.shift();
      if (hit) result.push(hit);
    }
  return result;
}

/** Pair two published rows only when their native pattern identities share official evidence. */
function pairsJointly(a: RouteEntry, b: RouteEntry): boolean {
  if (a.operator === b.operator) return false;
  if (!isFranchisedPair(a.operator, b.operator)) return false;
  if (a.code.trim().toUpperCase() !== b.code.trim().toUpperCase()) return false;
  if (!isJointRoute(a.code)) return false;
  return jointSameJourney(a.code, realisationKey(a), realisationKey(b));
}

/** A franchised pair is KMB/LWB with Citybus; a minibus never joins one. */
function isFranchisedPair(a: Operator, b: Operator): boolean {
  const franchise = (operator: Operator) =>
    operator === "KMB" || operator === "LWB" || operator === "CTB";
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
