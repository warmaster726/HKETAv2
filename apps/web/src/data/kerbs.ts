import { haversineMeters, type Operator, type StopInfo } from "@hkbus/core";
import type { LineGroup } from "./lines.js";

/**
 * The lines of one place, split by the kerb each one leaves from.
 *
 * A place is one screen — both companies stand at it, and folding the poles into one stop was
 * the point — but a place is not one kerb. Holford Garden on Mei Tin Road is KMB's stop (four
 * poles along six metres of pavement) and Citybus's nineteen metres further on, and Citybus's
 * 798P leaves from the far one. Mixed into one alphabet, the list told a rider nothing about
 * which stretch of pavement to stand on — the one question the row they tapped in the search had
 * just promised to answer.
 *
 * So the split is by company, which is the same distinction the search list makes because it is
 * the one a rider can act on, and the order is by distance from the pole that was opened: the
 * clustering starts there, so the first group is the stop that was chosen. A joint line is filed
 * under the kerb its next bus leaves from — `buildLines` already takes that from the next
 * arrival — so one line appears once in the list, whichever company is running the next one.
 *
 * `aside` is metres from the opened pole to the nearest pole of that kerb: 0 for the kerb you
 * are looking at, and the walking distance to the other one.
 *
 * It lives here rather than in `lines.ts` because it needs nothing but coordinates and the rows
 * already built: `lines.ts` pulls the stop index (and its build-time tags) in with the fetchers,
 * and a rule that can be tested without a browser should not drag a Worker binding with it.
 */
export function groupLinesByKerb(
  poles: readonly Pick<StopInfo, "operator" | "lat" | "lng">[],
  lines: readonly LineGroup[],
): Array<{ operator: Operator; lines: LineGroup[]; aside: number }> {
  // LWB is KMB under another name: one fleet, one kerb.
  const company = (operator: Operator): Operator => (operator === "LWB" ? "KMB" : operator);
  const anchor = poles[0];
  const groups = new Map<Operator, LineGroup[]>();
  for (const line of lines) {
    const key = company(line.stop.operator);
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const nearest = (operator: Operator): number => {
    if (!anchor) return Number.NaN;
    const own = poles.filter((pole) => company(pole.operator) === operator);
    return Math.min(...(own.length ? own : [anchor]).map((pole) => haversineMeters(anchor, pole)));
  };
  return [...groups.entries()]
    .map(([operator, group]) => ({ operator, lines: group, aside: nearest(operator) }))
    .sort((a, b) => a.aside - b.aside);
}
