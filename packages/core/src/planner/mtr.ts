/**
 * The MTR heavy-rail network for the planner.
 *
 * Line station order and the fare matrix are adapted from hk.eta (MIT License, Copyright
 * (c) 2026-2027 Lewis (scmlewis)); see `src/data/mtr-network.json` for its attribution.
 * Coordinates are not in that file: they come from the official Lands Department index the
 * browser already loads (`data/rail-stations.index.json`), passed in by the caller.
 */
import network from "../data/mtr-network.json" with { type: "json" };
import type { Bilingual, PlanNode, PlanPattern } from "./types.js";
import { MTR_MIN_PER_SEGMENT, MTR_WAIT_MIN } from "./model.js";

export interface MtrLineInfo {
  code: string;
  name: Bilingual;
  color: string;
  stations: readonly string[];
}

export const MTR_LINES: readonly MtrLineInfo[] = network.lines.map((line) => ({
  code: line.code,
  name: { en: line.name.en, tc: line.name.tc },
  color: line.color,
  stations: line.stations,
}));

/** Walking links that are a paid in-system change, not an exit-and-re-enter. */
export const MTR_LINK_PAIRS: readonly (readonly [string, string])[] = network.linkPairs.flatMap(
  ([a, b]): Array<readonly [string, string]> => (a && b ? [[a, b] as const] : []),
);

const fareStations = network.fares.stations.map((code) => code.toUpperCase());
const fareIndex = new Map(fareStations.map((code, index) => [code, index]));

export function mtrCodeOf(nodeId: string): string {
  return nodeId.startsWith("MTR:") ? nodeId.slice(4) : nodeId;
}

/** Adult fare between two stations from the published matrix, or null when it is not there. */
export function mtrFareHkd(fromCode: string, toCode: string): number | null {
  const i = fareIndex.get(fromCode.toUpperCase());
  const j = fareIndex.get(toCode.toUpperCase());
  if (i === undefined || j === undefined) return null;
  const value = network.fares.fares[i]?.[j];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function isMtrLink(a: string, b: string): boolean {
  const x = mtrCodeOf(a);
  const y = mtrCodeOf(b);
  return MTR_LINK_PAIRS.some(([p, q]) => (p === x && q === y) || (p === y && q === x));
}

/** The station nodes a line can run through: those with known coordinates. */
export function mtrNodes(
  stations: ReadonlyMap<string, { lat: number; lng: number; name: Bilingual }>,
): PlanNode[] {
  const out: PlanNode[] = [];
  const seen = new Set<string>();
  for (const line of MTR_LINES) {
    for (const code of line.stations) {
      if (seen.has(code)) continue;
      seen.add(code);
      const station = stations.get(code);
      if (!station) continue;
      out.push({
        id: `MTR:${code}`,
        kind: "mtr",
        lat: station.lat,
        lng: station.lng,
        name: station.name,
      });
    }
  }
  return out;
}

/**
 * One pattern per line direction, split into runs wherever a station has no coordinates.
 *
 * A station missing from the coordinate index (Racecourse, today) must not become a fake link
 * between its two neighbours, so the line is broken there instead of skipping over it.
 */
export function mtrPatterns(
  stations: ReadonlyMap<string, { lat: number; lng: number; name: Bilingual }>,
): PlanPattern[] {
  const patterns: PlanPattern[] = [];
  for (const line of MTR_LINES) {
    let run: string[] = [];
    const flush = () => {
      if (run.length >= 2) patterns.push(...directionalPatterns(line, run, stations));
      run = [];
    };
    for (const code of line.stations) {
      if (stations.has(code)) run.push(code);
      else flush();
    }
    flush();
  }
  return patterns;
}

function directionalPatterns(
  line: MtrLineInfo,
  codes: readonly string[],
  stations: ReadonlyMap<string, { name: Bilingual }>,
): PlanPattern[] {
  const make = (ordered: readonly string[], direction: "up" | "down"): PlanPattern => {
    const stops = ordered.map((code) => `MTR:${code}`);
    const last = ordered[ordered.length - 1] ?? "";
    return {
      id: `MTR:${line.code}:${direction}:${ordered[0]}-${last}`,
      mode: "mtr",
      operator: "MTR",
      label: line.code,
      destination: stations.get(last)?.name ?? { en: last, tc: last },
      stops,
      cumMin: stops.map((_, i) => i * MTR_MIN_PER_SEGMENT),
      fareHkd: null,
      waitMin: MTR_WAIT_MIN,
    };
  };
  return [make(codes, "down"), make([...codes].reverse(), "up")];
}
