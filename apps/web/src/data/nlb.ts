import {nlbUrls, parseNlbNativeEta, pool, type Arrival} from '@hkbus/core';
import {getJson} from '../api.js';
import {nlbJourneysAt, type StopIndex} from './stopIndex.js';

/** Native request context, bounded fan-out, no destination-inferred route IDs. */
export async function fetchNlbStopArrivals(
  stopId: string, index: StopIndex, signal?: AbortSignal, read: typeof getJson = getJson,
  includeArrivalOnly = true,
): Promise<Arrival[]> {
  const journeys = [...nlbJourneysAt(index,stopId)].filter(([,j])=>includeArrivalOnly || !j.endsHere);
  const answers = new Map<number,Arrival[]>();
  await pool(journeys,6,async ([routeId,journey])=>{
    signal?.throwIfAborted();
    try {
      const payload = await read(nlbUrls.nativeEta(routeId,stopId),signal);
      answers.set(routeId,parseNlbNativeEta(payload,stopId,routeId,journey));
    } catch (error) {
      signal?.throwIfAborted();
      // Preserve healthy native journeys. Saved-feed reads separately track failures for retry.
      answers.set(routeId,[]);
    }
  });
  return journeys.flatMap(([id])=>answers.get(id) ?? []);
}
