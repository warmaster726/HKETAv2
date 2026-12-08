import { isJointRoute, jointOperatorsOf } from "../joint.js";
import { jointSameJourney, realisationKey } from "../jointLedger.js";
import { routeDisplayOperator } from "../operators.js";
import type { GmbRegion, Operator, RouteEntry } from "../types.js";
import { normalizeCode, parseRouteQuery } from "./routeQuery.js";
import { prepareName, prepareQuery, scoreName } from "./stopSearch.js";
import type { PreparedName, PreparedQuery } from "./stopSearch.js";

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

const preparedRoutes = new WeakMap<readonly RouteEntry[], PreparedRoute[]>();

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

export function warmRouteSearchIndex(routes: readonly RouteEntry[]): void {
  prepareRoutes(routes);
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
