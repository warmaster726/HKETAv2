import type { GmbFareTable } from "./gmbFares.js";

export interface GmbStopFareTable {
  /** TD GeoJSON stop ids, in route order. */
  ids: string[];
  /** Fare to the route's final section from each boarding stop; null means no fare is stated. */
  f: Array<number | null>;
  /** Auditable TD name-to-stop boundary matches, in fare-section order. */
  sections: Array<{ name: string; stopId: string }>;
}

export interface GmbFareSectionStop {
  stopId: string;
  name: string;
}

const cell = /<td([^>]*)>([\s\S]*?)<\/td>/gi;
const cleanText = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/\s+/g, " ").trim();

/**
 * Parse each faretable independently. A TD route page can contain separate tables for the two
 * directions, and combining their triangular matrices would silently attach fares to the
 * wrong routeSeq.
 */
export function parseGmbFareTables(html: string): Array<{ table: GmbFareTable; header: string }> {
  const out: Array<{ table: GmbFareTable; header: string }> = [];
  let current: { header: string | null; sections: Array<{ index: number; name: string | null }>; rows: GmbFareTable["rows"] } | null = null;
  const flush = () => {
    if (!current || current.rows.length === 0) return;
    const names = new Map<number, string | null>();
    names.set(1, current.header);
    for (const section of current.sections) names.set(section.index, section.name);
    const sections = Array.from({ length: current.rows.length + 1 }, (_, i) => ({
      index: i + 1,
      name: names.get(i + 1) ?? null,
    }));
    out.push({ header: current.header ?? "", table: { sections, rows: current.rows } });
  };

  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1]!.matchAll(cell)].map((match) => ({
      className: /class\s*=\s*['"]([^'"]*)['"]/i.exec(match[1]!)?.[1] ?? "",
      value: cleanText(match[2]!),
    }));
    if (cells.length === 0) continue;
    if (cells[0]!.value === "Section" && cells.length >= 2) {
      flush();
      current = { header: cells[1]!.value || null, sections: [], rows: [] };
      continue;
    }
    if (!current || !/^\d+$/.test(cells[0]!.value) || !cells.some((item) => item.className.includes("fareCell"))) continue;
    const final = cells[cells.length - 1]!;
    if (!final.className.includes("whiteSpaceNoWrap")) continue;
    const sectionNo = Number(cells[0]!.value) + 1;
    const fares = cells.filter((item) => item.className.includes("fareCell")).map((item) =>
      /^\d+(?:\.\d+)?$/.test(item.value) ? Number(item.value) : null,
    );
    current.sections.push({ index: sectionNo, name: final.value || null });
    current.rows.push({ to: sectionNo, fares });
  }
  flush();
  return out;
}

const GENERIC = new Set([
  "at", "near", "outside", "opposite", "road", "street", "avenue", "drive", "lane", "path",
  "junction", "roundabout", "stop", "bus", "terminus", "station", "mtr", "public", "transport",
  "interchange", "estate", "court", "house", "block", "tower", "building", "centre", "center",
  "no", "the", "and", "to", "of", "access", "bound", "towards", "toward",
]);

function tokens(value: string): Set<string> {
  const normalized = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ");
  return new Set(normalized.split(/\s+/).filter((word) => word.length > 1 && !GENERIC.has(word)));
}

/**
 * Require every meaningful word in the TD section label to appear in the stop name. This is
 * deliberately one-way containment, not fuzzy similarity: "Wo Yi Hop Road" can match many
 * stops on that road, and must not be resolved to whichever stop happens to score highest.
 */
function labelFits(label: string, stop: string): boolean {
  const labelWords = tokens(label);
  const stopWords = tokens(stop);
  return labelWords.size > 0 && [...labelWords].every((word) => stopWords.has(word));
}

function placeScore(section: string, stop: string): number {
  const a = tokens(section);
  const b = tokens(stop);
  if (a.size === 0 || b.size === 0 || ![...a].every((word) => b.has(word))) return 0;
  return a.size / b.size;
}

interface Match { index: number; score: number }

/**
 * Find a single monotone alignment for every TD fare section to the matching native stop
 * sequence. Both endpoints must match the route's actual first and last stop; ambiguous or
 * missing section names leave the whole route unpriced rather than shifting a tariff boundary.
 */
function alignSections(sections: GmbFareTable["sections"], stops: readonly GmbFareSectionStop[]): Match[] | null {
  if (sections.length < 2 || stops.length < 2) return null;
  const candidates = sections.map((section, sectionIndex): Match[] => {
    const all = stops.map((stop, index) => ({
      index,
      score: labelFits(section.name ?? "", stop.name) ? placeScore(section.name ?? "", stop.name) : 0,
    })).filter((item) => item.score > 0);
    if (sectionIndex === 0) return all.filter((item) => item.index === 0);
    if (sectionIndex === sections.length - 1) return all.filter((item) => item.index === stops.length - 1);
    // Broad and repeated place labels are not section boundaries unless exactly one stop in
    // this direction contains the complete label. Ordered DP must not break a name-match tie.
    return all.length === 1 ? all : [];
  });
  if (candidates.some((list) => list.length !== 1)) return null;

  // Dynamic programming retains the best and runner-up alignments. A close tie means the
  // fare-section boundary could land at more than one stop, so it is not safe to publish.
  let states = new Map<number, Array<{ score: number; path: Match[] }>>();
  for (const candidate of candidates[0]!) states.set(candidate.index, [{ score: candidate.score, path: [candidate] }]);
  for (let i = 1; i < candidates.length; i += 1) {
    const next = new Map<number, Array<{ score: number; path: Match[] }>>();
    for (const candidate of candidates[i]!) {
      const options: Array<{ score: number; path: Match[] }> = [];
      for (const [previousIndex, paths] of states) {
        if (previousIndex >= candidate.index) continue;
        for (const path of paths) options.push({ score: path.score + candidate.score, path: [...path.path, candidate] });
      }
      options.sort((a, b) => b.score - a.score);
      if (options.length) next.set(candidate.index, options.slice(0, 2));
    }
    states = next;
  }
  const ranked = [...states.values()].flat().sort((a, b) => b.score - a.score);
  if (ranked.length === 0) return null;
  if (ranked.length > 1 && ranked[0]!.score - ranked[1]!.score < 0.15) return null;
  return ranked[0]!.path;
}

/**
 * Convert the operator's OD matrix into a scalar fare per boarding stop, but only when every
 * fare-section boundary can be aligned to its native TD stop sequence. The destination is the
 * last section; the corresponding final matrix row gives the fare from each boarding section.
 */
export function mapGmbStopFareTable(
  stops: readonly GmbFareSectionStop[],
  table: GmbFareTable,
  publishedFare: number | null,
): GmbStopFareTable | null {
  const aligned = alignSections(table.sections, stops);
  const finalRow = table.rows.at(-1);
  if (!aligned || !finalRow || finalRow.fares.length !== table.sections.length - 1) return null;

  const fares: Array<number | null> = [];
  let sectionIndex = 0;
  for (let stopIndex = 0; stopIndex < stops.length; stopIndex += 1) {
    while (sectionIndex + 1 < aligned.length && aligned[sectionIndex + 1]!.index <= stopIndex) sectionIndex += 1;
    let fare = sectionIndex < table.sections.length - 1 ? finalRow.fares[sectionIndex] ?? null : null;
    // For circular routes TD's matrix omits the fare from the starting section back to the
    // same named terminus. The published route fullFare is the authoritative fare for that
    // complete loop; use it only for that first-section dash, never to fill an arbitrary gap.
    if (sectionIndex === 0 && fare === null && publishedFare !== null && publishedFare > 0) fare = publishedFare;
    if (sectionIndex === 0 && fare !== null && publishedFare !== null && publishedFare > fare) fare = publishedFare;
    fares.push(fare);
  }
  return {
    ids: stops.map((stop) => stop.stopId),
    f: fares,
    sections: aligned.map((match, index) => ({
      name: table.sections[index]!.name!,
      stopId: stops[match.index]!.stopId,
    })),
  };
}

/** Select exactly one direction-specific table. Equal duplicates are harmless; ties are not. */
export function selectGmbFareTable(
  stops: readonly GmbFareSectionStop[],
  tables: readonly { table: GmbFareTable; header: string }[],
): GmbFareTable | null {
  if (stops.length === 0) return null;
  const candidates = tables.filter((item) => labelFits(item.header, stops[0]!.name));
  if (candidates.length === 0) return null;
  const distinct = new Map(candidates.map((item) => [JSON.stringify(item.table), item.table]));
  // Several different tables whose headings all fit the same first stop are directionally
  // ambiguous. Exact duplicate tables on the page are harmless.
  return distinct.size === 1 ? distinct.values().next().value ?? null : null;
}

/** One route-sequence fare table, keyed by native GMB identity and stop id. */
export type GmbStopFares = Record<string, GmbStopFareTable>;

export const gmbStopFareKey = (routeId: number, routeSeq: number) => `${routeId}|${routeSeq}`;

/** Undefined means no stop-level mapping exists; null means the matched route stop has no fare. */
export function gmbStopFare(
  fares: GmbStopFares | undefined,
  routeId: number | undefined,
  routeSeq: number | undefined,
  stopId: string,
): number | null | undefined {
  if (!fares || routeId === undefined || routeSeq === undefined) return undefined;
  const row = fares[gmbStopFareKey(routeId, routeSeq)];
  if (!row) return undefined;
  const index = row.ids.indexOf(stopId);
  if (index < 0 || index >= row.f.length) return undefined;
  const value = row.f[index];
  return typeof value === "number" && value > 0 ? value : null;
}
