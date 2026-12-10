/** Published native call order, never fare values or terminus-name matching. */
export function endCall(ids) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.some((id) => typeof id !== "string" || !id))
    return undefined;
  const last = ids.at(-1);
  return [last, ids.slice(0, -1).includes(last), ids.length];
}

function routeIdentity(row) {
  return [row.o, row.code, row.dir, row.o === "KMB" ? (row.st ?? 1) : "", row.v ?? ""].join("|");
}

/**
 * Reuse the published native sequences already shipped with the fare tables, irrespective
 * of whether any prices exist. Fetch only missing native sequences at build time, not
 * during ETA polling. Citybus needs full pattern membership; KMB needs only its final call.
 *
 * `previousRows` is the last published catalogue. A refresh that cannot obtain a route's
 * native sequence must not erase the order the app already has; when the fresh source is
 * empty or unavailable, the same route key's previously published order is retained. Fresh
 * sequences always win. Unknown order for a genuinely new route remains unknown.
 */
export async function withBoardingEndpoints(routes, tables, fetchSequence, previousRows = []) {
  const previous = new Map(previousRows.map((row) => [routeIdentity(row), row]));
  return Promise.all(
    routes.map(async (row) => {
      if (row.o !== "KMB" && row.o !== "CTB") return row;
      if (row.o === "CTB" && row.stops?.length) return row;
      const key = [row.code, row.dir, ...(row.o === "KMB" ? [row.st ?? 1] : [])].join("|");
      let ids = tables[row.o.toLowerCase()]?.[key]?.ids;
      if (!endCall(ids)) {
        try {
          ids = await fetchSequence(row);
        } catch (error) {
          console.warn(`Boarding order unavailable: ${row.o} ${key}: ${error.message}`);
        }
      }
      const end = endCall(ids);
      if (end) return row.o === "CTB" ? { ...row, stops: ids } : { ...row, end };

      const prior = previous.get(routeIdentity(row));
      if (row.o === "CTB" && endCall(prior?.stops)) {
        console.warn(`Boarding order unavailable: CTB ${key}; keeping published stop order`);
        return { ...row, stops: [...prior.stops] };
      }
      if (
        row.o === "KMB" &&
        Array.isArray(prior?.end) &&
        typeof prior.end[0] === "string" &&
        typeof prior.end[1] === "boolean"
      ) {
        console.warn(`Boarding order unavailable: KMB ${key}; keeping published final call`);
        return { ...row, end: [...prior.end] };
      }
      return row;
    }),
  );
}
