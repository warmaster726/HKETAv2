import { upcomingOnly } from "./normalize.js";
import { runtimeReferenceTables } from "./referenceData.js";
import type { LocalizedNames, Operator, ServiceRef } from "./types.js";

/* ------------------------------------------------------------- joint routes --- */

/**
 * Jointly operated routes.
 *
 * A handful of Hong Kong routes are run by two franchised companies together — the classic
 * case is a cross-harbour number that KMB and Citybus both publish, each with its own stop
 * id and its own arrivals feed. The two feeds are the same line to a rider, so the app has
 * to recognise them as one and print both company names on a single row.
 *
 * A route is joint only when official combined-agency route evidence crosswalks uniquely to both
 * operators' native patterns. The generated table records which native bounds map to the same
 * official TD GTFS route_id and direction_id. A matching route number, terminus name, or stop
 * geometry by itself never pairs rows; if the official correspondence is absent or ambiguous,
 * the partner relationship remains unknown.
 *
 * Minibuses are never paired — a green minibus that happens to share a number with a bus
 * is a different service in a different place, which is exactly the merge the user has
 * told us never to make.
 */

/**
 * Words the operators spell differently for the same place, mapped to one spelling.
 *
 * `CIRCULAR` is the odd one out: it is a trip shape, not a place, and only one of the two
 * feeds names it. LWB writes S1's airport end as "AIRPORT (CIRCULAR)" — S1 runs Tung Chung
 * Station to the airport and back — while Citybus writes "AIRPORT (PASSENGER TERMINAL 1 /
 * ASIAWORLD-EXPO)". Comparing the two names as written said these were different places, so
 * S1 — a route both companies run — was invisible to the joint-route builder. Dropping the
 * word leaves "AIRPORT", which the airport's other names contain, without accepting any pair
 * that merely shares a district.
 */
const TERMINUS_WORDS: Record<string, string> = {
  CIRCULAR: "",
  ST: "STREET",
  RD: "ROAD",
  AVE: "AVENUE",
  EST: "ESTATE",
  JCT: "JUNCTION",
  CTR: "CENTRE",
  CTRS: "CENTRES",
  INT: "INTERCHANGE",
  BAY: "BAY",
};

/**
 * Compare terminus names the way the two operators write them.
 *
 * KMB publishes "SHAM SHUI PO (PAK TIN ESTATE)" where Citybus writes "Pak Tin Estate", and
 * "KOWLOON CITY FERRY" where Citybus says "Kowloon City Ferry Pier". So: case-fold, expand
 * the usual abbreviations, drop punctuation to spaces, then accept an equality or a
 * whole-word containment in either direction. Padding with spaces keeps the containment on
 * word boundaries, so "CENTRAL" can never match "CENTRAL EXCHANGE SQUARE".
 */
export function normalizeTerminus(name: LocalizedNames | null | undefined): string {
  const raw = name?.en || name?.tc || "";
  return (
    raw
      .toUpperCase()
      .replace(/[().,\-/]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => TERMINUS_WORDS[word] ?? word)
      // After the mapping, not before: a word that maps to nothing is a word that is not part
      // of the name ("CIRCULAR"), and leaving its empty string in place would leave the
      // trailing space that made the comparison below fail.
      .filter(Boolean)
      .join(" ")
  );
}

export function terminusCompatible(
  a: LocalizedNames | null | undefined,
  b: LocalizedNames | null | undefined,
): boolean {
  const left = normalizeTerminus(a);
  const right = normalizeTerminus(b);
  if (!left || !right) return false;
  if (left === right) return true;
  return ` ${left} `.includes(` ${right} `) || ` ${right} `.includes(` ${left} `);
}

/**
 * Which bound of the other company is the same journey as this one.
 *
 * The two companies letter their directions independently — KMB's outbound 101 is Citybus's
 * inbound. The generated table records the native bounds that share one official GTFS
 * route_id/direction_id after both have a unique ordered-stop crosswalk. `null` means the
 * official evidence does not establish one unique partner bound.
 */
export function jointPartnerBound(
  route: string | null | undefined,
  operator: Operator,
  direction: "O" | "I",
): "O" | "I" | null {
  if (!route) return null;
  const pairs = runtimeReferenceTables().jointBounds.get(route.toUpperCase());
  if (!pairs) return null;
  const kmbSide = operator === "KMB" || operator === "LWB";
  if (!kmbSide && operator !== "CTB") return null;
  const partners = new Set(
    pairs.flatMap(([kmbBound, ctbBound]) =>
      direction === (kmbSide ? kmbBound : ctbBound) ? [kmbSide ? ctbBound : kmbBound] : [],
    ),
  );
  return partners.size === 1 ? [...partners][0]! : null;
}

/**
 * Are these two rows the same line, published by different companies?
 *
 * Only a unique official route_id/direction_id correspondence joins the rows. Terminus wording
 * and route-number coincidence are display evidence at most and never identify the same journey.
 */
export function sameJointLine(
  a: { service: ServiceRef; destination: LocalizedNames | null },
  b: { service: ServiceRef; destination: LocalizedNames | null },
): boolean {
  if (a.service.kind === "gmb" || b.service.kind === "gmb") return false;
  if (a.service.operator === b.service.operator) return false;
  const route = a.service.route.toUpperCase();
  if (route !== b.service.route.toUpperCase()) return false;

  const partner = jointPartnerBound(route, a.service.operator, a.service.direction);
  return partner !== null && partner === b.service.direction;
}

/**
 * Group lines that are the same jointly operated route.
 *
 * Groups come back in first-seen order, singletons included, so a caller can rebuild the
 * list without changing its order. A group only counts as joint if it spans more than one
 * company — two rows from the same company (a normal bus and a short-working, say) are not
 * a joint service.
 */
export function jointGroups<T extends { service: ServiceRef; destination: LocalizedNames | null }>(
  lines: readonly T[],
): T[][] {
  const groups: T[][] = [];

  for (const line of lines) {
    const group = groups.find((g) => g.some((other) => sameJointLine(other, line)));
    if (group) group.push(line);
    else groups.push([line]);
  }

  return groups;
}

/** Does this group actually span more than one company? */
export function isJointGroup(lines: readonly { service: ServiceRef }[]): boolean {
  return new Set(lines.map((l) => l.service.operator)).size > 1;
}

/**
 * The companies that run a route jointly.
 *
 * Pairing two rows only works when both companies' stops are in the same cluster. A rider
 * standing at a Citybus pole of 104 is still standing on a route KMB runs, so the route
 * number is also checked against the generated joint-route table.
 */
export function jointOperatorsForRoute(route: string | null | undefined): Operator[] {
  if (!route) return [];
  return runtimeReferenceTables().jointRoutes.has(route.toUpperCase()) ? ["KMB", "CTB"] : [];
}

/**
 * Every company that runs a route number, starting with the one the row already knows.
 *
 * The joint-route table is the authority on *jointness*, because a number can be joint even
 * where the partner's pole is nowhere near the one the rider is standing at: a 104 is KMB's and
 * Citybus's whoever's stop this is. The table names KMB and Citybus; an LWB row is KMB's sister
 * company publishing the same airport number, so the company the row already knows is kept and
 * KMB is only added when the row is neither. A minibus is never joined to anything.
 *
 * This is what a route plate, an operator label and the line page all read, so the two rows a
 * joint number used to appear on cannot disagree about who runs it.
 */
export function jointOperatorsOf(operator: Operator, route: string | null | undefined): Operator[] {
  const known = jointOperatorsForRoute(route);
  if (known.length === 0) return [operator];
  if (operator !== "KMB" && operator !== "LWB" && operator !== "CTB") return [operator];
  const kmbFamily = operator === "KMB" || operator === "LWB";
  return [
    operator,
    ...known.filter((found) => found !== operator && !(kmbFamily && found === "KMB")),
  ];
}

/** Is this route number jointly operated? */
export function isJointRoute(route: string | null | undefined): boolean {
  return jointOperatorsForRoute(route).length > 0;
}

/**
 * The company a single departure belongs to, when the feed says so.
 *
 * In a jointly operated route's list, Citybus marks the buses KMB is running with a remark
 * like "KMB Cycle". That is the only per-departure attribution available, so it is read
 * here rather than shown as unexplained text on the row.
 */
export function operatedByRemark(remark: LocalizedNames | null | undefined): Operator | null {
  const en = remark?.en ?? "";
  if (!en) return null;
  if (/\bkmb\b/i.test(en)) return "KMB";
  if (/\bctb\b|citybus/i.test(en)) return "CTB";
  return null;
}

/**
 * Which company actually runs this departure.
 *
 * A row in a jointly operated route's list comes from one company's feed, but the feed
 * knows when the bus itself belongs to the partner — Citybus marks KMB's buses
 * "KMB Cycle". Where that remark exists it wins; otherwise the feed's own operator is the
 * operator of the bus, because each company publishes its own vehicles.
 */
export function runnerOf(arrival: {
  service: { operator: Operator };
  remark?: LocalizedNames | null;
}): Operator {
  return operatedByRemark(arrival.remark) ?? arrival.service.operator;
}

/**
 * Whose operating cycle is on the road now — the company a joint number's plate is painted for.
 *
 * A cross-harbour number is worked in cycles: KMB runs a stretch of the timetable, then Citybus
 * does, and the feeds say which by marking the other company's buses ("KMB Cycle" on Citybus's
 * rows). The plate takes that company's colour, so the row answers "whose bus am I waiting for"
 * at a glance rather than only in words.
 *
 * `arrivals` is expected in time order, which is how every list in the app is built. The first
 * bus with a time is the current cycle; when the final bus has gone and nothing carries a time,
 * the last bus listed is the one that just left, and its company is the last cycle. With no
 * arrivals at all there is nothing to read, so the row's own company stands.
 */
export function cycleOperator<
  T extends {
    service: { operator: Operator };
    remark?: LocalizedNames | null;
    etaIso?: string | null;
  },
>(arrivals: readonly T[], fallback: Operator): Operator {
  if (arrivals.length === 0) return fallback;
  const next = arrivals.find((arrival) => arrival.etaIso) ?? arrivals[arrivals.length - 1]!;
  return runnerOf(next);
}

/** Operators in the order their first arrival appears, for labelling a joint row. */
export function orderedOperators(operators: readonly Operator[]): Operator[] {
  return [...new Set(operators)];
}

/** Both companies' own next buses; missing predictions never borrow the partner's answer. */
export function nextOperatorDepartures<
  T extends {
    service: { operator: Operator };
    remark?: LocalizedNames | null;
    etaIso: string | null;
  },
>(
  arrivals: readonly T[],
  operators: readonly Operator[],
  now: number,
): Array<{ operator: Operator; arrival: T | null }> {
  const future = upcomingOnly(arrivals, now).sort(
    (a, b) =>
      (a.etaIso ? Date.parse(a.etaIso) : Infinity) - (b.etaIso ? Date.parse(b.etaIso) : Infinity),
  );
  return [...new Set(operators)].map((operator) => ({
    operator,
    arrival: future.find((arrival) => runnerOf(arrival) === operator) ?? null,
  }));
}
