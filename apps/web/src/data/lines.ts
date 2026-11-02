import {
  ctbUrls,
  dropShadowVariants,
  gmbUrls,
  kmbUrls,
  names,
  parseCtbStopEta,
  parseGmbStopEta,
  parseKmbStopEta,
  serviceKey,
  sortArrivals,
  byRouteDirection,
  jointGroups,
  isJointGroup,
  jointOperatorsForRoute,
  type Arrival,
  type ArrivalState,
  type LocalizedNames,
  type Operator,
  type ServiceRef,
  type StopCluster,
  type StopRef,
} from "@hkbus/core";
import { getJson, relayBase } from "../api.js";
import { gmbResolver, type StopIndex } from "./stopIndex.js";

/** One route at one stop, with every upcoming departure the operator publishes. */
export interface LineGroup {
  key: string;
  service: ServiceRef;
  /** GMB only: the operator's name for this variant ("Busy Hour"), when it has one. */
  description: LocalizedNames | null;
  operator: Operator;
  /**
   * The exact pole this line was published at. At a busy kerb one operator runs several
   * poles a few metres apart, so a pin must remember the right one — pinning the nearest
   * pole would show "no prediction" for a bus that is arriving at the one next door.
   */
  stop: StopRef;
  destination: LocalizedNames | null;
  /** Sorted, soonest first. Empty means "listed, but no prediction right now". */
  arrivals: Arrival[];
  /** Best available state across the arrivals. */
  state: ArrivalState;
  /**
   * Every operator that runs this line from this stop.
   *
   * Cross-harbour routes (102, 104, 106, 112, 118, 171 …) are jointly operated by KMB and
   * Citybus, so the same number arrives from two companies at the same kerb. They are one
   * line to a rider — one row, with both names on it — while each departure keeps the
   * operator that actually runs it.
   */
  operators: Operator[];
}

const STATE_RANK: Record<ArrivalState, number> = {
  live: 0,
  scheduled: 1,
  "no-signal": 2,
  suspended: 3,
};

function bestState(arrivals: Arrival[]): ArrivalState {
  let best: ArrivalState = "no-signal";
  for (const a of arrivals) {
    if (STATE_RANK[a.state] < STATE_RANK[best]) best = a.state;
  }
  return best;
}

/** Group raw arrivals into one entry per service. */
function groupArrivals(raw: Arrival[]): LineGroup[] {
  // A service type that publishes the same buses as the ordinary service is that service
  // listed twice (KMB does it for 60 of its 288 special variants). Fold it in before the
  // rows are built, so a rider sees one row — the normal departure — not two identical ones.
  const arrivals = dropShadowVariants(raw);
  const map = new Map<string, Arrival[]>();
  for (const a of arrivals) {
    // Citybus has no service types at all: the only variant its feed publishes is the
    // destination each departure is actually going to, so a short-working would otherwise
    // be folded into the row for the full-length trip. KMB and the minibuses carry their
    // variant in `service_type` / route id instead, and are left alone.
    const key =
      a.service.kind === "ctb"
        ? `${serviceKey(a.service)}|${a.destination.en || a.destination.tc || ""}`
        : serviceKey(a.service);
    const list = map.get(key);
    if (list) list.push(a);
    else map.set(key, [a]);
  }

  return [...map.entries()].map(([key, list]) => {
    const sorted = sortArrivals(list);
    const first = sorted[0]!;
    return {
      key,
      service: first.service,
      operator: first.service.operator,
      stop: first.stop,
      destination: first.destination.en || first.destination.tc ? first.destination : null,
      description: first.routeDescription ?? null,
      arrivals: sorted,
      state: bestState(sorted),
      operators: [first.service.operator],
    };
  });
}

/**
 * Two KMB service types can both be published for one route at one stop, with
 * identical times (route 5C at TST Star Ferry lists service_type 1 AND 2). They are
 * one line to a waiting passenger, so merge them: same operator, route, direction and
 * terminus. Different termini stay separate, which is what distinguishes real
 * variants (e.g. a short-working that ends early).
 */
function mergeKeyOf(line: LineGroup): string {
  const direction = "direction" in line.service ? line.service.direction : String(line.service.routeSeq);
  const route = line.service.kind === "gmb" ? (line.service.routeCode ?? "") : line.service.route;
  const dest = (line.destination?.en || line.destination?.tc || "").toUpperCase();
  // A minibus number can belong to several operators' routes with the *same* terminus — 54
  // runs Central–Queen Mary Hospital as a normal service, a busy-hour service and a night
  // service, each under its own route id. Collapsing them because the terminus now reads
  // the same would hide which one is which, so the route id stays part of the identity.
  const variant = line.service.kind === "gmb" ? line.service.routeId : "";
  return `${line.operator}|${route}|${direction}|${dest}|${variant}`;
}

function mergeDuplicateLines(lines: readonly LineGroup[]): LineGroup[] {
  const out = new Map<string, LineGroup>();
  for (const line of lines) {
    const key = mergeKeyOf(line);
    const existing = out.get(key);
    if (!existing) {
      out.set(key, line);
      continue;
    }
    // Two service types of one route can publish the same bus at the same minute. Both
    // rows are kept here — the stop screen needs them to be able to filter by variant —
    // and the duplicate is collapsed only when the list is drawn.
    const seen = new Set(existing.arrivals.map((a) => `${a.etaIso}|${a.state}|${serviceKey(a.service)}`));
    const extra = line.arrivals.filter((a) => !seen.has(`${a.etaIso}|${a.state}|${serviceKey(a.service)}`));
    const arrivals = sortArrivals([...existing.arrivals, ...extra]);
    out.set(key, {
      ...existing,
      arrivals,
      state: bestState(arrivals),
      operators: existing.operators,
    });
  }
  return [...out.values()];
}

/**
 * Collapse jointly operated routes into one row per line.
 *
 * KMB and Citybus share a number of cross-harbour routes and publish separate rows for
 * them, which used to read as two different buses at the same minute. One row per
 * (number, direction, terminus), listing every operator that runs it — but only among the
 * franchised buses: a minibus that happens to share a number is a different service.
 */
function mergeJointLines(lines: readonly LineGroup[]): LineGroup[] {
  const out: LineGroup[] = [];

  // The pairing rule itself lives in core (jointLineKey) so it can be tested; this only
  // rebuilds the rows that rule says are the same line.
  // A route both companies run is joint even where only one company's pole is in reach.
  const labelled = lines.map((line) => {
    const route = line.service.kind === "gmb" ? null : line.service.route;
    // The joint-route table names KMB, but on the KMB feed "KMB" may really be LWB (the
    // airport "A"/"B" routes). Name the company this row already knows, not a guess.
    const shared = jointOperatorsForRoute(route).filter(
      (op) => op !== "KMB" || !line.operators.some((o) => o === "KMB" || o === "LWB"),
    );
    return shared.length
      ? { ...line, operators: [...new Set([...line.operators, ...shared])] }
      : line;
  });

  for (const group of jointGroups(labelled)) {
    if (group.length === 1 || !isJointGroup(group)) {
      out.push(...group);
      continue;
    }

    const [head, ...rest] = group;
    const arrivals = sortArrivals([
      ...head!.arrivals,
      ...rest.flatMap((line) => line.arrivals),
    ]).filter(
      // The same bus can appear twice when both companies relay the other's data.
      (a, i, all) =>
        all.findIndex(
          (b) => b.etaIso === a.etaIso && b.state === a.state && b.service.operator === a.service.operator,
        ) === i,
    );

    out.push({
      ...head!,
      arrivals,
      state: bestState(arrivals),
      operators: [...new Set(group.map((line) => line.operator))],
      // Whichever company runs the next bus becomes the row's primary identity, so the
      // badge, the saved line and the pin all point at a service you could actually board.
      service: arrivals[0]?.service ?? head!.service,
      operator: arrivals[0]?.service.operator ?? head!.operator,
      stop: arrivals[0]?.stop ?? head!.stop,
    });
  }

  return out;
}

/** Sort lines so the ones you can actually catch come first. */
function sortLines(lines: LineGroup[]): LineGroup[] {
  return [...lines].sort((a, b) => {
    const ta = a.arrivals[0]?.etaIso ? Date.parse(a.arrivals[0].etaIso) : Number.POSITIVE_INFINITY;
    const tb = b.arrivals[0]?.etaIso ? Date.parse(b.arrivals[0].etaIso) : Number.POSITIVE_INFINITY;
    if (ta !== tb) return ta - tb;
    const ra = a.service.kind === "gmb" ? (a.service.routeCode ?? "") : a.service.route;
    const rb = b.service.kind === "gmb" ? (b.service.routeCode ?? "") : b.service.route;
    return ra.localeCompare(rb);
  });
}

/* ------------------------------------------------------------------ per stop -- */

/**
 * Every line serving one operator's stop.
 *
 * KMB and GMB publish "all routes at this stop" in a single call. Citybus does not,
 * and previously we capped it at 8 routes — which silently hid 7-9 real lines per
 * stop in Central. Now every route in the reverse index is requested (batched
 * server-side by the Worker), so the list is complete.
 */
async function fetchStopLines(
  stop: StopRef,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<LineGroup[]> {
  switch (stop.operator) {
    case "KMB":
    case "LWB": {
      const payload = await getJson(kmbUrls.stopEta(stop.stopId), signal);
      return mergeJointLines(mergeDuplicateLines(groupArrivals(parseKmbStopEta(payload, stop.stopId))));
    }

    case "GMB": {
      const payload = await getJson(gmbUrls.stopEta(stop.stopId), signal);
      return mergeDuplicateLines(groupArrivals(parseGmbStopEta(payload, stop.stopId, gmbResolver(index))));
    }

    case "CTB": {
      const pairs = index.ctbStopRoutes[stop.stopId] ?? [];
      if (pairs.length === 0) return [];

      // One request for every route at this stop, served by the Worker so we never
      // open a connection per route from the browser.
      const routes = [...new Set(pairs.map((p) => p.route))];
      const payload = await getJson<{ data?: unknown[] }>(
        `${relayBase()}/api/stop-eta?stop=${stop.stopId}&routes=${encodeURIComponent(routes.join(","))}`,
        signal,
      );

      // The batch response flattens every route's rows into one array.
      const rows = parseCtbStopEta(
        {
          type: "ETA",
          version: "2.0",
          generated_timestamp: new Date().toISOString(),
          data: payload.data ?? [],
        },
        stop.stopId,
        "",
      );

      const allowed = new Set(pairs.map((p) => `${p.route}:${p.dir}`));
      const arrivals = rows.filter((a) => {
        if (a.service.kind !== "ctb") return false;
        return allowed.has(`${a.service.route}:${a.service.direction}`);
      });

      // Group the arrivals by (route, direction) — and only by that.
      //
      // `groupArrivals` keys a Citybus row by service *and destination*, because that is the
      // only variant its feed publishes (a short-working to a different terminus is a
      // different row). Indexing by `LineGroup.key` here therefore meant the lookup below
      // never matched, and since that key gained the destination every Citybus line at every
      // stop read "No prediction" — with the feed answering normally. Same function on both
      // sides now: `serviceKey` is the route-and-direction identity, the destination split
      // stays inside the group.
      const running = byRouteDirection(groupArrivals(arrivals));

      // Lines that are listed but have no prediction still get a row, with the
      // destination taken from the route catalogue — otherwise the stop looks like
      // it is missing lines.
      const seen = new Set<string>();
      const lines = pairs.flatMap((pair): LineGroup[] => {
        const key = `CTB:${pair.route}:${pair.dir}`;
        if (seen.has(key)) return [];
        seen.add(key);

        const line = running.get(key);
        if (line && line.length > 0) return line;

        const catalogue = index.ctbByRoute.get(pair.route);
        // "I" runs towards the route's origin, "O" towards its destination.
        const end = pair.dir === "I" ? catalogue?.orig : catalogue?.dest;
        const service: ServiceRef = {
          kind: "ctb",
          operator: "CTB",
          route: pair.route,
          direction: pair.dir,
        };
        return [
          {
            key,
            service,
            operator: "CTB" as const,
            stop: { operator: "CTB", stopId: stop.stopId },
            destination: end ? names(end[0], end[1], end[2] || null) : null,
            description: null,
            arrivals: [],
            state: "no-signal" as const,
            operators: ["CTB" as const],
          },
        ];
      });

      return sortLines(mergeJointLines(lines));
    }
  }
}

/**
 * Every line at a physical stop, across all operators serving that kerb.
 * One query unit for the stop-detail screen.
 */
/**
 * Every pole at this kerb.
 *
 * One operator can run several poles a few metres apart and each serves different routes
 * (see StopCluster.poles), so a "stop" is really N requests. They are exposed one at a
 * time so the screen can fill in row by row instead of waiting for the slowest pole.
 */
export function clusterPoles(cluster: StopCluster): StopRef[] {
  return cluster.poles?.length ? cluster.poles : cluster.members;
}

/** Lines at one pole, never throwing — a dead pole must not blank the whole kerb. */
export async function fetchPoleLines(
  pole: StopRef,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<LineGroup[]> {
  return fetchStopLines(pole, index, signal).catch(() => [] as LineGroup[]);
}

export async function fetchClusterLines(
  cluster: StopCluster,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<LineGroup[]> {
  const perMember = await Promise.all(
    clusterPoles(cluster).map((pole) => fetchPoleLines(pole, index, signal)),
  );
  return mergePoleLines(perMember);
}

/** Fold per-pole line lists into one list for the kerb. */
export function mergePoleLines(perMember: LineGroup[][]): LineGroup[] {
  // The same route can serve two members of one cluster; keep the soonest copy.
  const merged = new Map<string, LineGroup>();
  for (const line of perMember.flat()) {
    const existing = merged.get(line.key);
    if (!existing) {
      merged.set(line.key, line);
      continue;
    }
    const combined = [...existing.arrivals, ...line.arrivals];
    const deduped = [
      ...new Map(combined.map((a) => [`${a.etaIso}|${serviceKey(a.service)}`, a])).values(),
    ];
    const sorted = sortArrivals(deduped);
    merged.set(line.key, {
      ...existing,
      arrivals: sorted,
      destination: existing.destination ?? line.destination,
      state: bestState(sorted),
    });
  }

  return sortLines(mergeJointLines(mergeDuplicateLines([...merged.values()])));
}

/** A single pinned line at its own stop (used by the Saved section). */
export async function fetchLineAtStop(
  stop: StopRef,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<LineGroup[]> {
  return fetchStopLines(stop, index, signal);
}
