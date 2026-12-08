/** GMB identity comes from TD's native journey, never a shared route number or terminus. */
export function isGmbVariant(row) {
  return (
    row !== null &&
    typeof row === "object" &&
    Number.isSafeInteger(row.routeId) &&
    row.routeId > 0 &&
    Number.isSafeInteger(row.routeSeq) &&
    row.routeSeq > 0 &&
    ["HKI", "KLN", "NT"].includes(row.region) &&
    typeof row.code === "string" &&
    row.code.trim().length > 0
  );
}

/** Fail loudly on contaminated/invalid input, rather than emitting unusable minibus rows. */
export function validatedGmbRoutes(routes) {
  if (!Array.isArray(routes)) throw new Error("GMB variants must be an array");
  const keys = new Set();
  for (const row of routes) {
    if (!isGmbVariant(row)) {
      throw new Error(
        `Invalid GMB variant: ${JSON.stringify(row)} — native routeId, routeSeq, region and code required`,
      );
    }
    const key = `${row.routeId}:${row.routeSeq}`;
    if (keys.has(key)) throw new Error(`Duplicate GMB journey: ${key}`);
    keys.add(key);
  }
  return routes;
}

/** Other builders also return `routes`. Only the explicitly GMB-owned collection may enter. */
export function collectGmbRoutes(sources) {
  return validatedGmbRoutes(
    sources.flatMap((source) => {
      if (source.gmbRoutes === undefined) return [];
      if (!Array.isArray(source.gmbRoutes)) throw new Error("GMB variants must be an array");
      return source.gmbRoutes;
    }),
  );
}
