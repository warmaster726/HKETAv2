/**
 * Preparatory native GMB origin/destination fare lookup.
 *
 * The app does not call this yet. Its current fare UI remains on the existing final-stop
 * projection. This helper is for a future custom origin/alighting-stop section and reads only
 * exact TD FARE_GMB ON_SEQ/OFF_SEQ cells—no fare is interpolated between stops or sections.
 */
export interface GmbOdFareTable {
  /** Native TD stop IDs ordered by 1-based sequence number. */
  ids: string[];
  /** Exact TD cells: [1-based ON_SEQ, 1-based OFF_SEQ, fare]. */
  fares: Array<[onSeq: number, offSeq: number, fare: number]>;
}

export type GmbOdFareBook = Record<string, GmbOdFareTable>;

/** A stop may be named by its exact native sequence or by its stop ID. */
export type GmbOdEndpoint = { seq: number } | { stopId: string; occurrence?: number };

export interface GmbOdFareRequest {
  routeId: number;
  routeSeq: number;
  boarding: GmbOdEndpoint;
  alighting: GmbOdEndpoint;
}

export type GmbOdFareResult =
  | {
      status: "priced";
      fare: number;
      routeId: number;
      routeSeq: number;
      onSeq: number;
      offSeq: number;
      boardingStopId: string;
      alightingStopId: string;
    }
  | {
      status: "ambiguous-stop";
      endpoint: "boarding" | "alighting";
      stopId: string;
      candidateSeqs: number[];
    }
  | {
      status: "unavailable";
      reason:
        | "journey-not-found"
        | "invalid-endpoint"
        | "stop-not-found"
        | "wrong-sequence-order"
        | "no-published-cell";
    };

function resolveSequence(
  endpoint: GmbOdEndpoint,
  ids: readonly string[],
):
  | { sequence: number }
  | { error: "invalid-endpoint" | "stop-not-found" }
  | { ambiguous: number[]; stopId: string } {
  if ("seq" in endpoint) {
    if (!Number.isSafeInteger(endpoint.seq) || endpoint.seq < 1 || endpoint.seq > ids.length) {
      return { error: "invalid-endpoint" };
    }
    return { sequence: endpoint.seq };
  }
  if (
    typeof endpoint.stopId !== "string" ||
    endpoint.stopId.length === 0 ||
    (endpoint.occurrence !== undefined &&
      (!Number.isSafeInteger(endpoint.occurrence) || endpoint.occurrence < 1))
  ) {
    return { error: "invalid-endpoint" };
  }
  const candidates: number[] = [];
  ids.forEach((id, index) => {
    if (id === endpoint.stopId) candidates.push(index + 1);
  });
  if (candidates.length === 0) return { error: "stop-not-found" };
  if (endpoint.occurrence !== undefined) {
    const sequence = candidates[endpoint.occurrence - 1];
    return sequence === undefined ? { error: "stop-not-found" } : { sequence };
  }
  if (candidates.length > 1) return { ambiguous: candidates, stopId: endpoint.stopId };
  return { sequence: candidates[0]! };
}

/** Query one exact boarding/alighting pair from the TD-native fare matrix. */
export function queryGmbOdFare(
  book: GmbOdFareBook | undefined,
  request: GmbOdFareRequest,
): GmbOdFareResult {
  if (
    !Number.isSafeInteger(request.routeId) ||
    request.routeId <= 0 ||
    !Number.isSafeInteger(request.routeSeq) ||
    request.routeSeq <= 0
  ) {
    return { status: "unavailable", reason: "invalid-endpoint" };
  }
  const key = `${request.routeId}|${request.routeSeq}`;
  const table = book?.[key];
  if (!table) return { status: "unavailable", reason: "journey-not-found" };
  if (!Array.isArray(table.ids) || !Array.isArray(table.fares)) {
    return { status: "unavailable", reason: "no-published-cell" };
  }

  const boarding = resolveSequence(request.boarding, table.ids);
  if ("ambiguous" in boarding) {
    return {
      status: "ambiguous-stop",
      endpoint: "boarding",
      stopId: boarding.stopId,
      candidateSeqs: boarding.ambiguous,
    };
  }
  if ("error" in boarding) return { status: "unavailable", reason: boarding.error };
  const alighting = resolveSequence(request.alighting, table.ids);
  if ("ambiguous" in alighting) {
    return {
      status: "ambiguous-stop",
      endpoint: "alighting",
      stopId: alighting.stopId,
      candidateSeqs: alighting.ambiguous,
    };
  }
  if ("error" in alighting) return { status: "unavailable", reason: alighting.error };
  const onSeq = boarding.sequence;
  const offSeq = alighting.sequence;
  if (onSeq >= offSeq) return { status: "unavailable", reason: "wrong-sequence-order" };

  const cell = table.fares.find(
    (row) => Array.isArray(row) && row.length === 3 && row[0] === onSeq && row[1] === offSeq,
  );
  if (!cell || !Number.isFinite(cell[2]) || cell[2] < 0) {
    return { status: "unavailable", reason: "no-published-cell" };
  }
  return {
    status: "priced",
    fare: cell[2],
    routeId: request.routeId,
    routeSeq: request.routeSeq,
    onSeq,
    offSeq,
    boardingStopId: table.ids[onSeq - 1]!,
    alightingStopId: table.ids[offSeq - 1]!,
  };
}
