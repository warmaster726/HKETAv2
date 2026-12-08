import type { GmbRegion, Operator } from "../types.js";
import { normalizeSearchText } from "./normalize.js";

/* ------------------------------------------------------------- route search -- */

/** Route codes are printed without spaces or punctuation: "5C", "N21A", "69X". */
export function normalizeCode(value: string): string {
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
  const norm = normalizeSearchText(rawQuery)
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
