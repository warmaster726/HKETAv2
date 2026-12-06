import {createHash} from "node:crypto";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/** Build a validated, self-describing OD-only payload for the isolated staging KV key. */
export function createGmbOdStagingValue(source) {
  if (!source || typeof source !== "object" || Array.isArray(source) ||
      !source.od || typeof source.od !== "object" || Array.isArray(source.od)) {
    throw new Error("GMB fare source has no OD matrix object");
  }

  const entries = Object.entries(source.od);
  let fareRows = 0;
  for (const [key, table] of entries) {
    if (!/^[1-9]\d*\|[1-9]\d*$/.test(key) || !table || typeof table !== "object" ||
        !Array.isArray(table.ids) || table.ids.length < 2 ||
        !table.ids.every((id) => typeof id === "string" && id.length > 0) ||
        !Array.isArray(table.fares) || table.fares.length === 0) {
      throw new Error(`Malformed GMB OD table ${key}`);
    }
    const seen = new Set();
    for (const cell of table.fares) {
      if (!Array.isArray(cell) || cell.length !== 3) throw new Error(`Malformed GMB OD cell in ${key}`);
      const [on, off, price] = cell;
      if (!Number.isSafeInteger(on) || !Number.isSafeInteger(off) || on < 1 || off <= on ||
          off > table.ids.length || typeof price !== "number" || !Number.isFinite(price) || price < 0) {
        throw new Error(`Out-of-range GMB OD cell in ${key}`);
      }
      const pair = `${on}|${off}`;
      if (seen.has(pair)) throw new Error(`Duplicate GMB OD cell ${key} ${pair}`);
      seen.add(pair);
    }
    fareRows += table.fares.length;
  }

  if (entries.length === 0 || source.counts?.variants !== entries.length ||
      source.counts?.fareRows !== fareRows) {
    throw new Error(`GMB OD counts do not match the matrix (${entries.length} variants, ${fareRows} cells)`);
  }

  const odSha256 = sha256(JSON.stringify(source.od));
  const value = {
    schemaVersion: 1,
    source: "TD GMB ROUTE_GMB.xml + RSTOP_GMB.xml + FARE_GMB.xml",
    sourceGeneratedAt: typeof source.generatedAt === "string" ? source.generatedAt : null,
    sourceMetadata: source.sources ?? null,
    counts: {variants: entries.length, fareRows},
    odSha256,
    od: source.od,
  };
  const bytes = Buffer.from(JSON.stringify(value));
  return {value, bytes, sha256: sha256(bytes), odSha256};
}
