const ROUTE_FIELDS = [
  // TD's published GeoJSON schema names the English route field routeNameE.
  "routeNameE",
  "routeName",
  "routeNameEn",
  "routeNameEN",
  "routeCode",
  "routeNo",
  "routeNumber",
  "route",
  "route_name",
  "route_code",
  "route_no",
  "ROUTE_NAME",
  "ROUTE_NO",
  "code",
] as const;
const COMPANY_FIELDS = ["companyCode", "company_code", "company"] as const;
const CONTAINER_FIELDS = ["features", "data", "routes", "items", "records"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function companyCodeOf(row: Record<string, unknown>): string {
  for (const field of COMPANY_FIELDS) {
    const value = row[field];
    if (typeof value === "string") return value.toUpperCase();
    if (Array.isArray(value) && value.every((part) => typeof part === "string")) {
      return value.join("+").toUpperCase();
    }
  }
  return "";
}

function routeCodeOf(row: Record<string, unknown>): string | null {
  for (const field of ROUTE_FIELDS) {
    const value = row[field];
    if (typeof value !== "string" && typeof value !== "number") continue;
    const code = String(value).trim().toUpperCase();
    if (/^[A-Z0-9]+$/.test(code)) return code;
  }
  return null;
}

/** Parse the TD GeoJSON without treating geometry, IDs or localized labels as route numbers. */
export function lwbRouteCodesFrom(source: unknown): string[] {
  const found = new Set<string>();
  const visited = new Set<object>();
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 12 || value === null || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const row = value as Record<string, unknown>;
    const properties = isRecord(row.properties) ? row.properties : null;
    const effective = properties ? { ...row, ...properties } : row;
    const companyCode = companyCodeOf(effective);
    if (companyCode.includes("LWB")) {
      const code = routeCodeOf(effective);
      if (!code)
        throw new Error(
          "TD JSON_BUS has an LWB-owned feature without a recognized route code field",
        );
      found.add(code);
    }

    let traversedContainer = false;
    for (const field of CONTAINER_FIELDS) {
      const child = row[field];
      if (Array.isArray(child)) {
        traversedContainer = true;
        visit(child, depth + 1);
      }
    }
    if (properties && !traversedContainer && companyCode === "") visit(properties, depth + 1);
  };
  visit(source);

  const codes = [...found].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (codes.length < 30 || codes.length > 200) {
    throw new Error(
      `TD JSON_BUS produced an implausible LWB ownership list (${codes.length} route codes)`,
    );
  }
  return codes;
}
