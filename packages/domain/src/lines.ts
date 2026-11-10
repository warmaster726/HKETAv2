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
 *   1. copies go. A variant that publishes the same buses as the ordinary service is that
 *      service listed twice, not a second row (`specials.dropCopies`).
 *   2. one row per line — plus, for Citybus, per terminus, because Citybus has no variant field
 *      and a short-working to another terminus is the only variant it publishes.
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
 * Drop patterns that publish the same buses as their own ordinary service.
 *
 * The survivor is the ordinary one: a rider looking for "the next 2F" wants the row they can
 * board, and the operator's exception list is only interesting when it differs.
 */
export function dropCopies<D extends DepartureLike>(departures: readonly D[]): D[] {
  const byLine = new Map<string, D[]>();
  for (const departure of departures) {
    // A proven arrival-only call is not a copy of a through/unknown boarding call,
    // even when their published times coincide. Preserve both for row-label consensus.
    const key = `${lineKey(departure.service)}|${departure.arrivalOnly === true}`;
    byLine.set(key, [...(byLine.get(key) ?? []), departure]);
  }
  const dropped = new Set<D>();
  for (const list of byLine.values()) {
    const byPattern = new Map<string, D[]>();
    for (const departure of list) {
      const key = patternKey(departure.service);
      byPattern.set(key, [...(byPattern.get(key) ?? []), departure]);
    }
    if (byPattern.size < 2) continue;
    const patterns = [...byPattern.entries()].sort(
      ([, a], [, b]) => (a[0]!.service.serviceType ?? 1) - (b[0]!.service.serviceType ?? 1),
    );
    const [ordinaryKey, ordinaryList] = patterns[0]!;
    const ordinaryTimes = ordinaryList
      .map((departure) => timeOf(departure))
      .filter((at) => Number.isFinite(at));
    for (const [key, list] of patterns.slice(1)) {
      if (key === ordinaryKey) continue;
      const times = list.map((departure) => timeOf(departure)).filter((at) => Number.isFinite(at));
      if (sameDepartures(times, ordinaryTimes)) for (const departure of list) dropped.add(departure);
    }
  }
  return departures.filter((departure) => !dropped.has(departure));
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
    // Citybus publishes no variant field; its only variant is the terminus a departure is
    // actually going to, so a short-working stays a row of its own.
    const terminus =
      departure.service.kind === "ctb"
        ? departure.destination?.en || departure.destination?.tc || ""
        : "";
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
      existing.arrivals.map((a) => `${a.etaIso}|${a.state}|${patternKey(a.service)}`),
    );
    const extra = row.arrivals.filter(
      (a) => !seen.has(`${a.etaIso}|${a.state}|${patternKey(a.service)}`),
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
 * One row per arrival time: the same bus published twice is one bus.
 *
 * KMB lists a vehicle under each service type it could be counted as — 5C at Star Ferry answers
 * service_type 1 and 2 with identical times — and a screen that prints both reads "20:38,
 * 20:38". Where two departures land on the same minute the ordinary one wins the slot: it is
 * the bus a rider can board without asking which journey it is. Two genuinely different buses
 * on the same minute are a rarity at a kerb, and showing one of them is a smaller error than
 * showing the same one twice.
 *
 * Operators never collide: KMB and Citybus at the same time are two buses.
 * Departures with no prediction keep their own place (there is no time to collide on), so a
 * "final bus, no prediction" line is not swallowed by another one.
 */
export function onePerTime<D extends { etaIso: string | null; service: ServiceLike }>(
  departures: readonly D[],
): D[] {
  const byTime = new Map<string, D>();
  for (const departure of departures) {
    const key = departure.etaIso ? `${departure.service.operator}:${departure.etaIso}` : `none:${byTime.size}`;
    const existing = byTime.get(key);
    const isOrdinary = (row: D) => serviceTypeOf(row.service) === 1;
    if (!existing || (!isOrdinary(existing) && isOrdinary(departure))) byTime.set(key, departure);
  }
  return [...byTime.values()];
}

/** KMB/LWB's split of a number; 1 is the all-day service, and every other operator has one. */
function serviceTypeOf(service: ServiceLike): number {
  return service.kind === "kmb" ? (service.serviceType ?? 1) : 1;
}
