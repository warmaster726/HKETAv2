import { nlbRouteStops, nlbStopEta } from "../schemas.js";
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
 * So the destination is the whole answer, and the catalogue is what turns it into a direction:
 * a row's `dest` is matched against the endpoint names the build recorded for that number's
 * journeys. Without that match the row still belongs on the screen — the number and the
 * destination are true — so it is filed under the number's first journey rather than dropped.
 *
 * Two details of the feed that must not leak to the screen: `eta` is an **empty string** rather
 * than null when there is no prediction, and `rmk` is not a remark at all but the same
 * paragraph of boilerplate on every row ("Actual arrival time can be affected by traffic
 * conditions…"). The boilerplate is dropped; `noGPS` is what distinguishes a timetable time
 * from a prediction, and `departed: 1` is a bus that has already gone.
 */
export function parseNlbStopEta(
  payload: unknown,
  stopId: string,
  journeys: ReadonlyMap<number, NlbJourney>,
  atStop: readonly number[],
): Arrival[] {
  const parsed = nlbStopEta.parse(payload);
  const arrivals: Arrival[] = [];

  for (const row of parsed.data) {
    // The bus has left the stop; its time is history, not a departure.
    if (row.departed === 1) continue;

    const candidates = atStop
      .map((routeId) => ({ routeId, journey: journeys.get(routeId) }))
      .filter((c): c is { routeId: number; journey: NlbJourney } =>
        Boolean(c.journey) && c.journey!.code.toUpperCase() === row.route.trim().toUpperCase(),
      );

    // Destination resolves the bound. At a shared kerb, a batch row cannot distinguish two
    // same-terminus journeys: prefer the baseline and never label that bus an alternate.
    const matched = candidates.filter(c => [c.journey.dest.en, c.journey.dest.tc, c.journey.dest.sc]
      .some(name => name?.trim().toLowerCase() === (row.dest ?? "").trim().toLowerCase()));
    const pool = matched.length ? matched : candidates;
    const picked = pool.find(c => !c.journey.variant) ?? pool[0];
    if (!picked) continue;

    const service: ServiceRef = {
      kind: "nlb",
      operator: "NLB",
      route: picked.journey.code,
      direction: picked.journey.direction,
      routeId: picked.routeId,
    };

    const time = row.eta && row.eta.trim() ? row.eta : null;
    arrivals.push({
      service,
      stop: { operator: "NLB", stopId },
      etaSeq: row.eta_seq ?? 1,
      etaIso: time,
      destination: picked.journey.dest,
      // A variant name is the operator's evidence about this bus, unlike timetable footnotes
      // which describe possible workings rather than identifying a particular arrival.
      routeDescription: row.routeVariantName?.trim() ? names(row.routeVariantName, null, null) : null,
      // Never the feed's own paragraph: it is the same caveat on every row.
      remark: null,
      state: time ? (row.noGPS === 1 ? "scheduled" : "live") : "no-signal",
      seq: row.seq ?? null,
      dataTimestamp: row.data_timestamp ?? parsed.generated_timestamp ?? null,
    });
  }

  return arrivals;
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
  /**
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
