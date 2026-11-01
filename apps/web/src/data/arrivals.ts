import {
  ctbUrls,
  gmbUrls,
  kmbUrls,
  parseCtbStopEta,
  parseGmbStopEta,
  parseKmbStopEta,
  serviceKey,
  sortArrivals,
  type Arrival,
  type LocalizedNames,
  type Pin,
  type StopInfo,
} from "@hkbus/core";
import { getJson, getRelayedJson } from "../api.js";
import { gmbResolver, type StopIndex } from "./stopIndex.js";

export interface Departure {
  arrival: Arrival;
  stopName: LocalizedNames;
  distanceM: number | null;
  /** Present for nearby rows (needed to create a pin); absent for existing pins. */
  stopInfo?: StopInfo;
}

/**
 * Citybus has no "everything at this stop" endpoint: its ETA API is
 * `/eta/CTB/{stop}/{route}`, one request per route. So a nearby board has to fan
 * out, and we cap it to keep a 30-second refresh cycle reasonable.
 *
 * This cap is the honest trade-off of the Citybus API shape. The scalable answer is
 * the Cloudflare relay batching these server-side behind one edge-cached request —
 * pinned routes are never capped, so your own lines are always exact.
 */
const CTB_MAX_PAIRS_PER_STOP = 8;
const CTB_CONCURRENCY = 4;

/** Last Citybus error, so a total failure can be re-thrown with its cause. */
let lastCtbError: unknown = null;

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next++;
      const item = items[i];
      if (item === undefined) return;
      out[i] = await fn(item);
    }
  });
  await Promise.all(runners);
  return out;
}

/** Every arrival at one nearby stop, across whichever operator publishes it. */
export async function fetchStopDepartures(
  stop: StopInfo & { distanceM: number },
  index: StopIndex,
  signal?: AbortSignal,
): Promise<Departure[]> {
  const wrap = (arrivals: Arrival[]): Departure[] =>
    sortArrivals(arrivals).map((arrival) => ({
      arrival,
      stopName: stop.name,
      distanceM: stop.distanceM,
      stopInfo: stop,
    }));

  switch (stop.operator) {
    case "KMB":
    case "LWB": {
      const payload = await getJson(kmbUrls.stopEta(stop.stopId), signal);
      return wrap(parseKmbStopEta(payload, stop.stopId));
    }

    case "GMB": {
      const payload = await getJson(gmbUrls.stopEta(stop.stopId), signal);
      return wrap(parseGmbStopEta(payload, stop.stopId, gmbResolver(index)));
    }

    case "CTB": {
      const pairs = (index.ctbStopRoutes[stop.stopId] ?? []).slice(0, CTB_MAX_PAIRS_PER_STOP);
      let failures = 0;
      const batches = await mapLimit(pairs, CTB_CONCURRENCY, async (pair) => {
        try {
          // Must be relayed — see getRelayedJson for why.
          const payload = await getRelayedJson(ctbUrls.eta(stop.stopId, pair.route), signal);
          // The payload returns both direction letters; keep only the one that
          // actually serves this stop in that direction.
          return parseCtbStopEta(payload, stop.stopId, pair.route).filter(
            (a) => a.service.kind !== "ctb" || a.service.direction === pair.dir,
          );
        } catch (err) {
          failures += 1;
          lastCtbError = err;
          return [];
        }
      });
      // One dead route must not blank the stop, but a total failure must surface —
      // otherwise a CORS/relay misconfiguration looks identical to "no buses".
      if (pairs.length > 0 && failures === pairs.length) {
        throw lastCtbError ?? new Error(`Citybus ETA unavailable for stop ${stop.stopId}`);
      }
      return wrap(batches.flat());
    }
  }
}

/** A pinned route at its pinned stop — never capped, never approximated. */
export async function fetchPinDepartures(
  pin: Pin,
  index: StopIndex,
  signal?: AbortSignal,
): Promise<Departure[]> {
  const service = pin.service;
  const stopId = pin.stop.stopId;
  const wrap = (arrivals: Arrival[]): Departure[] =>
    sortArrivals(arrivals)
      .filter((a) => a.service.kind === service.kind)
      .map((arrival) => ({ arrival, stopName: pin.stopName, distanceM: null }));

  switch (service.kind) {
    case "kmb": {
      const payload = await getJson(kmbUrls.stopEta(stopId), signal);
      const key = serviceKey(service);
      return wrap(parseKmbStopEta(payload, stopId).filter((a) => serviceKey(a.service) === key));
    }

    case "ctb": {
      const payload = await getRelayedJson(ctbUrls.eta(stopId, service.route), signal);
      const key = serviceKey(service);
      return wrap(parseCtbStopEta(payload, stopId, service.route).filter((a) => serviceKey(a.service) === key));
    }

    case "gmb": {
      const payload = await getJson(gmbUrls.stopEta(stopId), signal);
      const key = serviceKey(service);
      return wrap(
        parseGmbStopEta(payload, stopId, gmbResolver(index)).filter(
          (a) => serviceKey(a.service) === key,
        ),
      );
    }
  }
}
