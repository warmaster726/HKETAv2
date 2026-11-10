/**
 * The rows a stop screen shows, built in one place.
 *
 * The previous app built these four different ways — one for KMB, one for Citybus, one for the
 * saved board and a fourth inside a hook — so a rule fixed in one path was still wrong in the
 * other three. This is the single builder, and it is a pure function: give it departures and
 * what it needs to look up, get rows back.
 *
 * The rules, in the order they are applied:
 *
 *   1. copied presentation lists are reconciled, retaining every native observation.
 *   2. one row per line and destination; a native bound need not imply one passenger direction.
 *   3. two service types that end at the same place are one row to a rider (`mergeSameTerminus`).
 *   4. a joint line is one row with both companies on it (`joint.jointGroups`), whether the
 *      partner has a prediction or is only published at the kerb.
 *   5. a line that is published at the kerb with no prediction still gets a row.
 *   6. rows sort by the next bus, then by number — never by the order the feed happened to send.
 */

import { numberOf, patternKey, lineKey, type OperatorId, type ServiceLike } from "./identity.js";
import { jointGroups, isJointGroup, type JointTable } from "./joint.js";
import { isSpecialDeparture, sameDepartures } from "./specials.js";
import type { Names } from "./circular.js";

export interface DepartureLike {
  service: ServiceLike;
  stop: unknown;
  etaIso: string | null;
  state: string;
  destination: Names;
  routeDescription?: Names | null;
  remark?: Names | null;
  /** Optional stop-board annotation; never removes a call or changes its prediction. */
  arrivalOnly?: boolean;
  seq?: number | null;
  alternatives?: readonly DepartureLike[];
  /** Derived catalogue annotation: invalidate whenever native evidence is combined. */
  resolution?: unknown;
  journeyAmbiguous?: boolean;
  advertisementOverlap?: boolean;
}

/**
 * The names a feed carries, as that feed spells them.
 *
 * The package works on the shape, never on the concrete type, so the app's own `LocalizedNames`
 * and `ServiceRef` come back out exactly as they went in — a rule change here can never widen
 * or narrow what a view already reads.
 */
type NamesOf<D extends DepartureLike> = NonNullable<D["destination"]>;
type DescriptionOf<D extends DepartureLike> = NonNullable<D["routeDescription"]>;

export interface LineRow<D extends DepartureLike> {
  /** Stable identity of the row: line, terminus, and — for joint lines — nothing else. */
  key: string;
  service: D["service"];
  operator: OperatorId;
  /** The exact pole this row was published at — the departure's own stop, not a guess. */
  stop: D["stop"];
  destination: NamesOf<D> | null;
  description: DescriptionOf<D> | null;
  arrivals: D[];
  state: D["state"];
  operators: OperatorId[];
  /** True only when every represented native call is arrival-only. */
  arrivalOnly?: boolean;
}

/** Worst-to-best ordering of the feed's own states, overridable so a caller can add one. */
const STATE_RANK: Record<string, number> = {
  live: 0,
  scheduled: 1,
  "no-signal": 2,
  suspended: 3,
};

function bestState<D extends { state: string }>(departures: readonly D[]): D["state"] {
  let best = "no-signal";
  for (const departure of departures) {
    if ((STATE_RANK[departure.state] ?? 9) < (STATE_RANK[best] ?? 9)) best = departure.state;
  }
  return best as D["state"];
}

/** Three minutes of grace, shared with the public core expiry helper and every view. */
export const DEPARTURE_GRACE_MS = 3 * 60_000;

function timeOf(departure: { etaIso: string | null }): number {
  const time = departure.etaIso ? Date.parse(departure.etaIso) : NaN;
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
}

/** Reorder without hiding rows or changing feed identity; call again when the clock ticks. */
export function sortLinesByNextArrival<D extends DepartureLike>(
  lines: readonly LineRow<D>[],
  now = Number.NEGATIVE_INFINITY,
): LineRow<D>[] {
  const floor = now - DEPARTURE_GRACE_MS;
  const next = (line: LineRow<D>) => line.arrivals.reduce((best, arrival) => {
    const time = timeOf(arrival);
    return time >= floor ? Math.min(best, time) : best;
  }, Number.POSITIVE_INFINITY);
  const times = new Map(lines.map(line => [line, next(line)]));
  return [...lines].sort((a, b) => times.get(a)! - times.get(b)! ||
    numberOf(a.service).localeCompare(numberOf(b.service)) || a.key.localeCompare(b.key));
}

function sortDepartures<D extends { etaIso: string | null }>(departures: readonly D[]): D[] {
  return [...departures].sort((a, b) => timeOf(a) - timeOf(b));
}

/**
 * Reconcile copied KMB/LWB and NLB presentation lists without erasing possible native journeys.
 * The lowest native number is only the display representative, never proof of routing.
 */
/** Physical feed provenance. Never equate adjacent poles or opposite native calls. */
function poleKey(stop: unknown): string {
  if (!stop || typeof stop !== "object") return "";
  const pole = stop as { operator?: string; stopId?: string };
  return `${pole.operator ?? ""}:${pole.stopId ?? ""}`;
}
function destinationKey(departure: { destination?: Names | null }): string {
  return (departure.destination?.en || departure.destination?.tc || "").trim().toUpperCase();
}
function combineEvidence<D extends DepartureLike>(kept: D, copy: D): D {
  const observations = [...(kept.alternatives ?? [kept]), ...(copy.alternatives ?? [copy])];
  const unique = new Map(observations.map(observation => [
    `${patternKey(observation.service)}|${poleKey(observation.stop)}|${observation.seq ?? ""}|${observation.etaIso}|${destinationKey(observation)}`, observation,
  ]));
  const combined = { ...kept, alternatives: [...unique.values()],
    advertisementOverlap: kept.advertisementOverlap || copy.advertisementOverlap,
    journeyAmbiguous: kept.journeyAmbiguous || copy.journeyAmbiguous ||
      new Set(observations.map(observation => patternKey(observation.service))).size > 1 };
  delete combined.resolution;
  return combined;
}

export function dropCopies<D extends DepartureLike>(departures: readonly D[]): D[] {
  const byLine = new Map<string, D[]>();
  for (const departure of departures) {
    if (departure.service.kind !== "kmb" && departure.service.kind !== "nlb") continue;
    const key = `${lineKey(departure.service)}|${poleKey(departure.stop)}|${destinationKey(departure)}|${departure.arrivalOnly === true}|${departure.service.kind === "nlb" ? (departure.routeDescription?.en ?? "").trim().toLowerCase() : ""}`;
    byLine.set(key, [...(byLine.get(key) ?? []), departure]);
  }
  const dropped = new Set<D>();
  const replacements = new Map<D, D>();
  for (const list of byLine.values()) {
    const byPattern = new Map<string, D[]>();
    for (const departure of list) {
      const key = patternKey(departure.service);
      byPattern.set(key, [...(byPattern.get(key) ?? []), departure]);
    }
    const patterns = [...byPattern.values()].sort((a,b) =>
      (a[0]!.service.kind === "nlb" ? a[0]!.service.routeId ?? 0 : a[0]!.service.serviceType ?? 1) -
      (b[0]!.service.kind === "nlb" ? b[0]!.service.routeId ?? 0 : b[0]!.service.serviceType ?? 1));
    // A repeated native stop can have separate ETA windows for each visit. Without resolved
    // call roles, comparing whole mixed lists would destroy that distinction.
    if (patterns.length < 2 || patterns.some(rows => new Set(rows.map(row => row.seq ?? null)).size > 1)) continue;
    const representatives: D[][] = [];
    for (const rows of patterns) {
      const timed = sortDepartures(rows.filter(row => Number.isFinite(timeOf(row))));
      const primary = representatives.find(candidate =>
        sameDepartures(timed.map(timeOf), candidate.map(timeOf)));
      if (!primary) { representatives.push(timed); continue; }
      timed.forEach((copy,index) => {
        const kept = primary[index]!;
        replacements.set(kept, combineEvidence(replacements.get(kept) ?? kept, copy));
        dropped.add(copy);
      });
    }
  }
  return departures.filter(row => !dropped.has(row)).map(row => replacements.get(row) ?? row);
}

export interface ListedLine<S = unknown, N = Names> {
  service: ServiceLike;
  stop: S;
  destination: N | null;
  description?: N | null;
  arrivalOnly?: boolean;
}

export interface BuildOptions<D extends DepartureLike> {
  departures: readonly D[];
  /** Lines the operator publishes at this kerb that have no prediction right now. */
  listed?: readonly ListedLine<D["stop"], NamesOf<D>>[];
  /** Numbers run by more than one company; the caller owns the table. */
  jointTable?: JointTable;
}

const EMPTY_JOINT: JointTable = { has: () => false };

/** One row per line (and, for Citybus, per terminus), before joint pairs are considered. */
function rowsOf<D extends DepartureLike>(departures: readonly D[]): LineRow<D>[] {
  const map = new Map<string, D[]>();
  for (const departure of departures) {
    // Native bounds are not passenger directions. Different advertised destinations stay
    // separate for every operator, even when a bound letter is shared.
    const terminus =
      departure.destination?.en || departure.destination?.tc || "";
    const key = [`${lineKey(departure.service)}`, terminus].join("|");
    map.set(key, [...(map.get(key) ?? []), departure]);
  }
  return [...map.entries()].map(([key, list]) => {
    const arrivals = sortDepartures(list);
    const first = arrivals[0]!;
    const destination = first.destination?.en || first.destination?.tc ? first.destination : null;
    return {
      key,
      service: first.service,
      operator: first.service.operator,
      stop: first.stop,
      destination,
      description: first.routeDescription ?? null,
      arrivals,
      state: bestState(arrivals),
      operators: [first.service.operator],
      arrivalOnly: arrivals.every(arrival => arrival.arrivalOnly === true),
    };
  });
}

/**
 * Two service types of one number that end at the same place are one row.
 *
 * KMB lists the ordinary 5C and a second service type of it at the same terminus, sometimes for
 * the same bus. The stop screen still needs both *patterns* — that is what the variant filter
 * acts on — so the patterns stay in `arrivals` and only the row is merged.
 */
function mergeSameTerminus<D extends DepartureLike>(rows: readonly LineRow<D>[]): LineRow<D>[] {
  const out = new Map<string, LineRow<D>>();
  for (const row of rows) {
    const terminus = row.destination?.en || row.destination?.tc || "";
    const key = `${lineKey(row.service)}|${terminus}`;
    const existing = out.get(key);
    if (!existing) {
      out.set(key, row);
      continue;
    }
    const seen = new Set(
      existing.arrivals.map((a) => `${a.etaIso}|${a.state}|${patternKey(a.service)}|${poleKey(a.stop)}|${a.seq ?? ""}`),
    );
    const extra = row.arrivals.filter(
      (a) => !seen.has(`${a.etaIso}|${a.state}|${patternKey(a.service)}|${poleKey(a.stop)}|${a.seq ?? ""}`),
    );
    const arrivals = sortDepartures([...existing.arrivals, ...extra]);
    out.set(key, { ...existing, arrivals, state: bestState(arrivals),
      arrivalOnly: existing.arrivalOnly === true && row.arrivalOnly === true });
  }
  return [...out.values()];
}

export function buildLines<D extends DepartureLike>(options: BuildOptions<D>): LineRow<D>[] {
  const jointTable = options.jointTable ?? EMPTY_JOINT;
  const rows = mergeSameTerminus(rowsOf(dropCopies(options.departures)));

  // Lines published at the kerb with nothing coming still get a row: an empty row says "this
  // bus stops here and we have no prediction", which is different from the line being absent.
  // They are rows *before* the joint grouping, not after it: a joint number whose partner has
  // no prediction right now is still one line, and appending the empty row afterwards printed
  // it twice — the company with arrivals, and the company without, one under the other.
  const covered = new Set(rows.map((row) => lineKey(row.service)));
  const listed = (options.listed ?? [])
    .filter((line) => !covered.has(lineKey(line.service)))
    .map((line): LineRow<D> => ({
      key: lineKey(line.service),
      service: line.service,
      operator: line.service.operator,
      stop: line.stop,
      destination: line.destination,
      description: line.description ?? null,
      arrivals: [],
      state: "no-signal" as D["state"],
      operators: [line.service.operator],
      arrivalOnly: line.arrivalOnly === true,
    }));

  // A joint line is one row: both companies' arrivals, on one row, counted once each.
  const grouped = jointGroups([...rows, ...listed], jointTable);
  const merged = grouped.map((group): LineRow<D> => {
    if (group.length === 1 || !isJointGroup(group)) return group[0]!;
    const head = group[0]!;
    const seen = new Set<string>();
    const arrivals = sortDepartures(group.flatMap((row) => row.arrivals)).filter((arrival) => {
      const key = `${arrival.etaIso}|${arrival.state}|${arrival.service.operator}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return {
      ...head,
      arrivalOnly: group.every(row => row.arrivalOnly === true),
      arrivals,
      state: bestState(arrivals),
      operators: [...new Set(group.map((row) => row.operator))],
      // Whoever runs the next bus is the row's identity, so the badge and the pin point at a
      // service the rider can actually board.
      service: arrivals[0]?.service ?? head.service,
      operator: arrivals[0]?.service.operator ?? head.operator,
      stop: arrivals[0]?.stop ?? head.stop,
    };
  });

  return sortLinesByNextArrival(merged);
}

/** Re-exported so a caller can ask the same question the builder asks. */
export { isSpecialDeparture };

/**
 * Fold exact presentation copies only within the same native line, pole, call, destination,
 * rank and boarding role. Preserve possible journeys; equal timestamps are not vehicle IDs.
 */
export function onePerTime<D extends { etaIso: string | null; service: ServiceLike; stop?: unknown; seq?: number | null; etaSeq?: number; destination?: Names | null; arrivalOnly?: boolean; alternatives?: readonly unknown[]; journeyAmbiguous?: boolean; advertisementOverlap?: boolean; resolution?: unknown }>(
  departures: readonly D[],
): D[] {
  const byTime = new Map<string, D>();
  for (const departure of departures) {
    const key = departure.etaIso
      ? `${lineKey(departure.service)}|${poleKey(departure.stop)}|${destinationKey(departure)}|${departure.seq ?? ""}|${departure.etaSeq ?? ""}|${departure.arrivalOnly === true}|${departure.service.kind === "nlb" ? (departure as D & {routeDescription?:Names|null}).routeDescription?.en ?? "" : ""}|${departure.etaIso}`
      : `none:${byTime.size}`;
    const existing = byTime.get(key);
    if (!existing) { byTime.set(key, departure); continue; }
    const preferred = serviceTypeOf(existing.service) <= serviceTypeOf(departure.service) ? existing : departure;
    const other = preferred === existing ? departure : existing;
    // Preserve the evidence even when an exact duplicate is folded for presentation.
    const observations = [...(preferred.alternatives ?? [preferred]), ...(other.alternatives ?? [other])];
    const combined = { ...preferred, alternatives: observations,
      advertisementOverlap: preferred.advertisementOverlap || other.advertisementOverlap,
      journeyAmbiguous: preferred.journeyAmbiguous || other.journeyAmbiguous || patternKey(preferred.service) !== patternKey(other.service) };
    delete combined.resolution;
    byTime.set(key, combined);
  }
  return [...byTime.values()];
}

/** Presentation order only, never a classification of ordinary/special buses. */
function serviceTypeOf(service: ServiceLike): number {
  return service.kind === "kmb" ? (service.serviceType ?? 1) : 1;
}
