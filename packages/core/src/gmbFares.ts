/**
 * Green minibus fares, as the Transport Department publishes them.
 *
 * Two publications carry a minibus fare, and they say different things:
 *
 *   `JSON_GMB.json`   one number per route variant (`fullFare`). This is what
 *                     `data/stops.index.json` ships as a route's fare.
 *
 *   the route page      `h2-app-rr.hkemobility.gov.hk/ris_page/get_gmb_detail.php` prints the
 *                     operator's *fare table*: sections down one side, the fares between them
 *                     in a triangular matrix. Some of those tables are flat — every pair of
 *                     sections costs the same — and some are not: 69 charges $14.5 from
 *                     Cyberport and $7.0 from Java Road for the same ride.
 *
 * The table is the only per-boarding-point evidence there is. It is *not* a per-stop table:
 * its rows are fare sections — "Central", "Queensway", "After Aberdeen Tunnel" — and the page
 * never says which stop each section starts at, so anchoring a section to a stop would be a
 * guess: of forty sectional routes sampled, seven had every section match a stop in order and
 * the rest named things like "After Aberdeen Tunnel" that no stop is called. What the table
 * does prove, without any guessing, is when the fare does not depend on where the rider
 * boards: if every cell holds one number, every stop of that route costs that number, whatever
 * the section. That is the case this module certifies — and the other case, where a single
 * per-stop number would be a claim the operator never made, it leaves alone: the stop row then
 * carries no price, and the route keeps its own "full fare" and "from" figures.
 *
 * Where the page and the route record disagree, the higher number is the fare. Two teams write
 * the two files and one of them lags, so neither is wrong on its face; a rider who is quoted
 * the cheaper of two official prices can be charged more at the kerb, and a rider quoted the
 * dearer one cannot. Where the page is the only publication — a special departure the route
 * record leaves unpriced — its number is used on its own.
 *
 * The HTML is parsed with a scanner rather than a DOM because this runs at build time in
 * plain node and the markup is a handful of `<table>/<tr>/<td>` rows with fixed classes.
 */

/** A fare section as the operator names it. Section 1 is the route's first boarding point. */
export interface GmbFareSection {
  /** 1-based position in the operator's own numbering. */
  index: number;
  /** The section's name as the operator prints it, or null when the page leaves it blank. */
  name: string | null;
}

/** One printed row: the fares *from* each earlier section *to* one section. */
export interface GmbFareRow {
  /** The section the row's fares lead to (the row is printed under `to - 1`). */
  to: number;
  /**
   * What boarding costs, in origin order: `fares[0]` is the fare from section 1, and `null`
   * is a cell the operator prints as "-" — a journey that is not sold.
   */
  fares: Array<number | null>;
}

export interface GmbFareTable {
  /** Every section, in order: one more than the number of printed rows. */
  sections: GmbFareSection[];
  rows: GmbFareRow[];
}

/** `<td …>content</td>`, with or without the page's fixed class attributes on the cell. */
const CELL = /<td([^>]*)>([\s\S]*?)<\/td>/g;

const classOf = (attributes: string) => /class\s*=\s*['"]([^'"]*)['"]/.exec(attributes)?.[1] ?? "";

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/**
 * Read the fare table out of a route page.
 *
 * Every row of the table is `<td>n</td>` (the section number), one `fareCell` per origin
 * before it, and a trailing name cell — which is the name of the section the row's fares lead
 * to, not of the row's own number. The first section's name is printed in the header row
 * instead (`<td>Section</td><td>Cyberport</td>`), which is why it is read separately.
 *
 * Returns null when the page has no fare table at all, which some routes really do not.
 */
export function parseGmbFareTable(html: string): GmbFareTable | null {
  let headerName: string | null = null;
  const rows: GmbFareRow[] = [];
  const rowNames: Array<Map<number, string | null>> = [];

  for (const row of html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1]!.matchAll(CELL)].map((m) => ({
      cls: classOf(m[1]!),
      value: text(m[2]!),
    }));
    if (cells.length === 0) continue;

    if (cells.length >= 2 && cells[0]!.value === "Section") {
      headerName = cells[1]!.value || null;
      continue;
    }

    const number = cells[0]!.value;
    if (!/^\d+$/.test(number)) continue;
    if (!cells.some((cell) => cell.cls.includes("fareCell"))) continue;

    const last = cells[cells.length - 1]!;
    // The row's last cell names the section its fares lead to. Without it the row belongs to
    // some other table on the page, and guessing which section it is exactly what this parser
    // must not do.
    if (!last.cls.includes("whiteSpaceNoWrap")) continue;

    const fares = cells
      .filter((cell) => cell.cls.includes("fareCell"))
      .map((cell) => (/^\d+(\.\d+)?$/.test(cell.value) ? Number(cell.value) : null));

    const names = new Map<number, string | null>();
    names.set(Number(number) + 1, last.value || null);
    rows.push({ to: Number(number) + 1, fares });
    rowNames.push(names);
  }

  if (rows.length === 0) return null;

  // Section 1 is named by the header; each row names the section its fares lead to. A page
  // that leaves a name blank keeps it blank rather than borrowing a neighbour's.
  const sections: GmbFareSection[] = [];
  const nameOf = new Map<number, string | null>();
  nameOf.set(1, headerName);
  for (const names of rowNames) for (const [index, name] of names) nameOf.set(index, name);
  for (let index = 1; index <= rows.length + 1; index += 1) {
    sections.push({ index, name: nameOf.get(index) ?? null });
  }
  return { sections, rows };
}

/** What the table says about boarding at an arbitrary stop of the route. */
export type GmbFareKind =
  /**
   * One number for every origin and destination. `basis` records how it was arrived at:
   * `agrees` (both publications say it), `table-only` (the route record publishes no fare —
   * a special departure — so the operator's page is the only price there is) or `higher`
   * (the two publications differ, and the dearer one is the fare).
   */
  | {
      kind: "flat";
      fare: number;
      basis: "agrees" | "table-only" | "higher";
      table: number;
      published: number | null;
    }
  | { kind: "sectioned"; low: number; high: number; sections: number; published: number | null }
  | { kind: "none" };

const sameFare = (a: number, b: number) => Math.abs(a - b) < 0.005;

/**
 * Decide whether this route's fare can be stated per stop.
 *
 * Flat is the only safe answer: one number for every origin and destination in the operator's
 * own table means the fare does not depend on where you board, so every stop costs it. Where
 * the table lists more than one price, the fare depends on the journey and the page never
 * says which section a stop belongs to — so nothing is claimed, and the caller keeps showing
 * the route price it already had.
 *
 * The two publications are compared where they can be: `fullFare` in `JSON_GMB.json` and the
 * table on the route page are written by different teams and for a handful of routes they
 * differ (N51S: table $5.6, `fullFare` $5.2). Neither is a mistake on its face, so the dearer
 * of the two is the fare — the rider is never quoted less than they can be charged. A route
 * whose record carries no fare at all is priced from the page alone.
 */
export function classifyGmbFares(
  table: GmbFareTable | null,
  published: number | null | undefined,
): GmbFareKind {
  if (!table || table.rows.length === 0) return { kind: "none" };
  const values = table.rows.flatMap((row) =>
    row.fares.filter((fare): fare is number => typeof fare === "number"),
  );
  if (values.length === 0) return { kind: "none" };

  const low = Math.min(...values);
  const high = Math.max(...values);
  const recorded = typeof published === "number" && published > 0 ? published : null;
  if (!sameFare(low, high)) {
    return { kind: "sectioned", low, high, sections: table.sections.length, published: recorded };
  }
  if (recorded === null) {
    return { kind: "flat", fare: low, basis: "table-only", table: low, published: null };
  }
  if (!sameFare(low, recorded)) {
    return { kind: "flat", fare: Math.max(low, recorded), basis: "higher", table: low, published: recorded };
  }
  return { kind: "flat", fare: low, basis: "agrees", table: low, published: recorded };
}

/**
 * The whole-route price, as the operator's own page prints it.
 *
 * The dearest cell of the table: what it costs to ride the route end to end from its first
 * section, which is the figure a route header prints and the only one there is for a special
 * departure the route record leaves unpriced. Where the route record gives a dearer number,
 * that one wins, on the same rule as above.
 */
export function gmbFullFareOf(
  kind: GmbFareKind,
  published: number | null | undefined,
): number | null {
  const recorded = typeof published === "number" && published > 0 ? published : null;
  const fromTable =
    kind.kind === "sectioned" ? kind.high : kind.kind === "flat" ? kind.table : null;
  if (fromTable === null) return recorded;
  return recorded === null ? fromTable : Math.max(fromTable, recorded);
}

/**
 * Flat minibus fares, keyed by `routeId|routeSeq`: what boarding costs at any stop of the route.
 *
 * Keyed by the operator's numeric route identity rather than the printed number: "69" is run
 * by more than one region's operator, and the ids are what tell them apart.
 */
export type GmbFlatFares = Record<string, number>;

/** Whole-route minibus fares, keyed the same way — the figure the route header prints. */
export type GmbFullFares = Record<string, number>;

export const gmbFareKey = (routeId: number, routeSeq: number): string => `${routeId}|${routeSeq}`;

/** The flat fare for one minibus route, or null when its fare is not flat (or not known). */
export function gmbFlatFare(
  fares: GmbFlatFares | undefined,
  routeId: number | undefined,
  routeSeq: number | undefined,
): number | null {
  if (!fares || routeId === undefined || routeSeq === undefined) return null;
  const value = fares[gmbFareKey(routeId, routeSeq)];
  return typeof value === "number" && value > 0 ? value : null;
}

/** The whole-route fare for one minibus route, or null when no publication carries one. */
export function gmbFullFare(
  fares: GmbFullFares | undefined,
  routeId: number | undefined,
  routeSeq: number | undefined,
): number | null {
  if (!fares || routeId === undefined || routeSeq === undefined) return null;
  const value = fares[gmbFareKey(routeId, routeSeq)];
  return typeof value === "number" && value > 0 ? value : null;
}
