import { placeKey } from "@hkbus/domain";
import { nlbRouteStops, nlbStopEta, nlbNativeEta } from "../schemas.js";
import { names } from "../normalize.js";
import type { Arrival, LocalizedNames, ServiceRef } from "../types.js";

/**
 * The list service, **version 2**.
 *
 * NLB publishes the same three calls under v1 and v2, and on 8 November 2026 v1's `stop.php`
 * began answering `{"stops": []}` for every journey — 66 routeIds, all empty — while v2 answered
 * the same request with 56 stops. The route screen then had nothing to draw and said so, which
 * is how it surfaced. v2 is the version the data.gov.hk dataset documents; the build has always
 * read it, so this only brings the app in line with the data it ships.
 */
export const NLB_BASE = "https://rt.data.gov.hk/v2/transport/nlb";

/**
 * The batch service, which is not NLB's own API but data.gov.hk's index in front of it.
 *
 * It answers every route at one pole in one call, in the Citybus envelope — the reason NLB
 * costs what KMB costs. It is published under v1 and stays there.
 */
const NLB_BATCH = "https://rt.data.gov.hk/v1/transport/batch";

/** One NLB journey, as the build recorded it: a routeId is a number **and** a direction. */
export interface NlbJourney {
  code: string;
  variant?: number;
  stops?: readonly string[];
  /** Final call only, with no earlier boarding visit at this same native stop. */
  endsHere?: boolean;
  direction: "O" | "I";
  orig: LocalizedNames;
  dest: LocalizedNames;
}

/**
 * New Lantao Bus.
 *
 * NLB is the odd one of the four: it publishes **no bound and no sequence** in its real-time
 * feed — `dir` and `seq` are null on every row — because a direction is not a property of the
 * bus but a separate `routeId` (`11` has four: Tai O → Tung Chung, Tai O from Shui Hau →
 * Tung Chung, Tung Chung → Tai O, Tai O from Sha Tsui → Tung Chung). The row only says which
 * number it is and where it is going.
 *
 * The destination resolves the bound against every journey at this pole, including final
 * arrival-only calls. Opened stop boards retain these calls with a label; callers retaining
 * legacy boarding-only behaviour may exclude them only after resolution. Otherwise a
 * terminating bus can be accidentally assigned to an opposing departure. Circular annotations
 * are not place names. An unmatched destination is retained only under an unambiguous bound,
 * without rewriting it as a catalogue terminus.
 *
 * `departed` means left the FIRST stop, not this stop. Keep downstream arrivals. A live time
 * requires an already-started trip with GPS; future trips and no-GPS times are scheduled.
 * Empty times and the repeated boilerplate remark never become predictions/announcements.
 */
export function parseNlbStopEta(
  payload: unknown,
  stopId: string,
  journeys: ReadonlyMap<number, NlbJourney>,
  atStop: readonly number[],
  options: { includeArrivalOnly?: boolean } = {},
): Arrival[] {
  const parsed = nlbStopEta.parse(payload);
  const arrivals: Arrival[] = [];

  for (const row of parsed.data) {
    if (row.stop && row.stop !== stopId) continue;

    const candidates = atStop
      .map((routeId) => ({ routeId, journey: journeys.get(routeId) }))
      .filter((c): c is { routeId: number; journey: NlbJourney } =>
        Boolean(c.journey) && c.journey!.code.toUpperCase() === row.route.trim().toUpperCase(),
      );

    // Destination resolves the bound. At a shared kerb, a batch row cannot distinguish two
    // same-terminus journeys: prefer the baseline and never label that bus an alternate.
    const destinationKey = placeKey(row.dest);
    const matched = destinationKey ? candidates.filter(c =>
      [c.journey.dest.en, c.journey.dest.tc, c.journey.dest.sc]
        .some(name => Boolean(placeKey(name)) && placeKey(name) === destinationKey)) : [];
    const resolved = matched.length ? matched : candidates;
    // A batch row gives no bound. Never guess between opposing journeys, even when one
    // of them ends here: filtering it first would make the wrong bound look unambiguous.
    if (new Set(resolved.map(c => c.journey.direction)).size !== 1) continue;
    const pool = resolved.filter(c => options.includeArrivalOnly || !c.journey.endsHere);
    const picked = pool.find(c => !c.journey.variant) ?? pool[0];
    if (!picked) continue;

    const service: ServiceRef = {
      kind: "nlb",
      operator: "NLB",
      route: picked.journey.code,
      direction: picked.journey.direction,
      routeId: picked.routeId,
    };

    const rawTime = row.eta?.trim();
    const time = rawTime && Number.isFinite(Date.parse(rawTime)) ? rawTime : null;
    const arrival: Arrival = {
      patternSource:"batch-compatibility",
      service,
      stop: { operator: "NLB", stopId },
      etaSeq: row.eta_seq ?? 1,
      etaIso: time,
      destination: matched.length || !row.dest?.trim()
        ? picked.journey.dest
        : names(row.dest, null, null),
      // A variant name is the operator's evidence about this bus, unlike timetable footnotes
      // which describe possible workings rather than identifying a particular arrival.
      routeDescription: row.routeVariantName?.trim() ? names(row.routeVariantName, null, null) : null,
      // Never the feed's own paragraph: it is the same caveat on every row.
      remark: null,
      state: time ? (row.departed === 1 && row.noGPS === 0 ? "live" : "scheduled") : "no-signal",
      seq: row.seq ?? null,
      dataTimestamp: row.data_timestamp ?? parsed.generated_timestamp ?? null,
    };
    if (resolved.length > 1) {
      arrival.alternatives = resolved.map(candidate => ({ ...arrival,
        service: { ...service, routeId: candidate.routeId }, destination: matched.length ? candidate.journey.dest : arrival.destination }));
      arrival.journeyAmbiguous = true;
    }
    arrivals.push(arrival);
  }

  return arrivals;
}

/** Parse Hong Kong wall-clock timestamps without depending on the browser's timezone. */
function nativeTime(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const text = value.trim();
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)
    ? text.replace(' ','T') + '+08:00' : text;
  return Number.isFinite(Date.parse(iso)) ? iso : null;
}
export function nlbVariantKey(value: string | null | undefined): string {
  return (value ?? '').replace(/\\u([0-9a-f]{4})/gi,(_whole,code:string)=>String.fromCharCode(parseInt(code,16))).trim().replace(/\s+/g,' ').toLowerCase();
}

/**
 * Native request context identifies the journey; never infer routeId from destination or time.
 * A stop appearing twice still has no unique call unless the feed identifies the occurrence.
 */
export function parseNlbNativeEta(payload: unknown, stopId: string, routeId: number, journey: NlbJourney): Arrival[] {
  const parsed = nlbNativeEta.parse(payload);
  const calls = journey.stops?.flatMap((id,i)=>id===stopId?[i+1]:[]) ?? [];
  if (journey.stops?.length && !calls.length) return [];
  return parsed.estimatedArrivals.map((row,i) => {
    const etaIso = nativeTime(row.estimatedArrivalTime);
    const description = row.routeVariantName?.replace(/\\u([0-9a-f]{4})/gi,(_whole,code:string)=>String.fromCharCode(parseInt(code,16))).trim();
    return {
      patternSource:'operator-native',
      service:{kind:'nlb',operator:'NLB',route:journey.code,direction:journey.direction,routeId},
      stop:{operator:'NLB',stopId},etaSeq:i+1,etaIso,
      destination:journey.dest,routeDescription:description ? names(description,null,null) : null,
      remark:null,state:etaIso ? row.departed===1 && row.noGPS===0 ? 'live' : 'scheduled' : 'no-signal',
      seq:calls.length===1?calls[0]!:null,dataTimestamp:nativeTime(row.generateTime),
      arrivalOnly:journey.endsHere===true,
    } satisfies Arrival;
  });
}

/**
 * One journey's stops, in call order.
 *
 * The sequence is the array's own order: NLB publishes no `seq` field on this endpoint (unlike
 * the real-time feed, where it is present and always null). The stop list is also the only
 * place a boarding fare exists per stop, which the build reads.
 */
export function parseNlbRouteStops(payload: unknown): Array<{ stopId: string; seq: number }> {
  return nlbRouteStops.parse(payload).stops.map((stop, index) => ({
    stopId: String(stop.stopId),
    seq: index + 1,
  }));
}

export const nlbUrls = {
  /** Routes, one row per published journey (a number has several). */
  routes: `${NLB_BASE}/route.php?action=list`,
  /** One journey's ordered stops, with the boarding fare at each. */
  stops: (routeId: number) => `${NLB_BASE}/stop.php?action=list&routeId=${routeId}`,
  /** Route-ID-scoped native ETA; request identity is retained with each parsed prediction. */
  nativeEta: (routeId: number, stopId: string) => `${NLB_BASE}/stop.php?action=estimatedArrivals&routeId=${routeId}&stopId=${encodeURIComponent(stopId)}&language=en`,
  /**
   * Compatibility batch feed only; production native detection does not infer identities here.
   * Every route at one stop, in one call.
   *
   * The batch service in front of NLB answers in the same envelope as Citybus's, which is why
   * NLB costs one request per pole rather than one per (route, stop) pair — the fan-out the
   * Worker exists for is not needed here. `lang` only affects `dest`; the screen takes names
   * from the catalogue, so English is requested and the string is used to match a journey.
   */
  stopEta: (stopId: string) => `${NLB_BATCH}/stop-eta/NLB/${stopId}?lang=en`,
};

/** Convenience for the rare caller that has names in hand rather than a catalogue map. */
export const nlbNames = names;
