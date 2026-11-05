import { JOINT_ROUTES } from "./data/jointRoutes.js";
import { serviceKey } from "./normalize.js";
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
 * Two rows belong together when the route number matches and the termini are the same
 * place. The bound is *not* compared: the two companies number the directions
 * independently (KMB's "outbound" for 102 runs to Mei Foo, Citybus's runs to Shau Kei Wan),
 * so comparing it would split exactly the pairs we are trying to join — and a route cannot
 * terminate at the same place in both directions, so the terminus already carries it.
 *
 * Minibuses are never paired — a green minibus that happens to share a number with a bus
 * is a different service in a different place, which is exactly the merge the user has
 * told us never to make.
 */

/** Words the operators abbreviate differently for the same place. */
const TERMINUS_WORDS: Record<string, string> = {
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
  return raw
    .toUpperCase()
    .replace(/[().,\-/]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => TERMINUS_WORDS[word] ?? word)
    .join(" ");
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

/** Are these two rows the same line, published by different companies? */
export function sameJointLine(
  a: { service: ServiceRef; destination: LocalizedNames | null },
  b: { service: ServiceRef; destination: LocalizedNames | null },
): boolean {
  if (a.service.kind === "gmb" || b.service.kind === "gmb") return false;
  if (a.service.operator === b.service.operator) return false;
  const route = a.service.route.toUpperCase();
  if (route !== b.service.route.toUpperCase()) return false;
  if (!terminusCompatible(a.destination, b.destination)) return false;

  // Containment is a judgement call ("Central" inside "Central (Exchange Square)"
  // describes a district, not the same stop), so it is trusted only for route numbers the
  // generated table already knows are joint. Anything else must agree word for word.
  if (isJointRoute(route)) return true;
  return normalizeTerminus(a.destination) === normalizeTerminus(b.destination);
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
  return JOINT_ROUTES.has(route.toUpperCase()) ? ["KMB", "CTB"] : [];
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

/** Operators in the order their first arrival appears, for labelling a joint row. */
export function orderedOperators(operators: readonly Operator[]): Operator[] {
  return [...new Set(operators)];
}

/**
 * The row a saved line points at, jointly operated routes included.
 *
 * A saved line remembers the service it was saved from — one company's row. A joint route's
 * row is not that company's row: the two companies publish separate feeds, and the merged
 * row takes its identity from whichever bus is next, so a KMB-bought pin and a Citybus-bought
 * pin point at the same line whose key changes every time the other company's bus comes
 * round. Matching on the service key alone therefore made a saved joint line read "no
 * prediction" for exactly half the day, with the feed answering normally.
 *
 * So: the exact service first, because that is the pinned service itself. Failing that — and
 * only for a route the joint table knows two companies run — a row that carries the pinned
 * company and the same number, with a compatible terminus, because the bound cannot be
 * compared across the two feeds (they number the directions independently) and the terminus
 * already says which way the bus is going.
 */
export function findPinnedLine<
  T extends {
    service: ServiceRef;
    destination?: LocalizedNames | null;
    operators?: readonly Operator[];
  },
>(lines: readonly T[], pin: { service: ServiceRef; destination?: LocalizedNames | null }): T | null {
  const wanted = serviceKey(pin.service);
  const exact = lines.find((line) => serviceKey(line.service) === wanted);
  if (exact) return exact;

  // A minibus that shares a number with a franchised bus is a different service in a
  // different place, and is never paired.
  if (pin.service.kind === "gmb") return null;
  const route = pin.service.route.toUpperCase();
  if (!isJointRoute(route)) return null;

  const candidates = lines.filter(
    (line) =>
      line.service.kind !== "gmb" &&
      line.service.route.toUpperCase() === route &&
      (line.operators?.includes(pin.service.operator) ?? line.service.operator === pin.service.operator),
  );
  if (candidates.length === 0) return null;

  // A short-working of the same number is a different destination, so the terminus decides.
  // A pin that remembers where it goes is held to it — handing it a row bound the other way
  // would be a guess about which bus the rider saved. A pin with no terminus at all can only
  // be matched when the candidates agree on one, for the same reason.
  if (pin.destination) {
    return candidates.find((line) => terminusCompatible(line.destination, pin.destination)) ?? null;
  }
  const termini = new Set(candidates.map((line) => normalizeTerminus(line.destination)).filter(Boolean));
  return termini.size === 1 ? candidates[0] ?? null : null;
}
