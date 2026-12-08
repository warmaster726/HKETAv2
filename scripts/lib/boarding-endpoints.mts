/** Published native call order, never fare values or terminus-name matching. */
export function endCall(ids) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.some((id) => typeof id !== "string" || !id))
    return undefined;
  const last = ids.at(-1);
  return [last, ids.slice(0, -1).includes(last), ids.length];
}

/**
 * Reuse the published native sequences already shipped with the fare tables, irrespective
 * of whether any prices exist. Fetch only missing native sequences at build time, not
 * during ETA polling. Citybus needs full pattern membership; KMB needs only its final call.
 * Unknown/unavailable order is deliberately left unknown.
 */
export async function withBoardingEndpoints(routes, tables, fetchSequence) {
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
      if (!end) return row;
      return row.o === "CTB" ? { ...row, stops: ids } : { ...row, end };
    }),
  );
}
