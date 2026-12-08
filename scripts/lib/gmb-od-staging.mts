import { createHash } from "node:crypto";

const sha256 = (value: string | Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");

export type GmbOdCell = [onSeq: number, offSeq: number, price: number];

export interface GmbOdTable {
  ids: string[];
  fares: GmbOdCell[];
}

export interface GmbOdStagingPayload {
  schemaVersion: 1;
  source: "TD GMB ROUTE_GMB.xml + RSTOP_GMB.xml + FARE_GMB.xml";
  sourceGeneratedAt: string | null;
  sourceMetadata: unknown;
  counts: { variants: number; fareRows: number };
  odSha256: string;
  od: Record<string, GmbOdTable>;
}

export interface GmbOdStagingResult {
  value: GmbOdStagingPayload;
  bytes: Buffer;
  sha256: string;
  odSha256: string;
}

interface RawGmbOdSource {
  generatedAt?: unknown;
  sources?: unknown;
  counts?: { variants?: unknown; fareRows?: unknown };
  od?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Build a validated, self-describing OD-only payload for the isolated staging KV key. */
export function createGmbOdStagingValue(source: unknown): GmbOdStagingResult {
  if (!isRecord(source) || !isRecord(source.od)) {
    throw new Error("GMB fare source has no OD matrix object");
  }

  const rawSource = source as RawGmbOdSource;
  const entries = Object.entries(source.od);
  let fareRows = 0;
  const validatedOd: Record<string, GmbOdTable> = {};
  for (const [key, rawTable] of entries) {
    if (
      !/^[1-9]\d*\|[1-9]\d*$/.test(key) ||
      !isRecord(rawTable) ||
      !Array.isArray(rawTable.ids) ||
      rawTable.ids.length < 2 ||
      !rawTable.ids.every((id): id is string => typeof id === "string" && id.length > 0) ||
      !Array.isArray(rawTable.fares) ||
      rawTable.fares.length === 0
    ) {
      throw new Error(`Malformed GMB OD table ${key}`);
    }
    const seen = new Set<string>();
    const validatedFares: GmbOdCell[] = [];
    for (const cell of rawTable.fares) {
      if (!Array.isArray(cell) || cell.length !== 3)
        throw new Error(`Malformed GMB OD cell in ${key}`);
      const [on, off, price] = cell as [unknown, unknown, unknown];
      if (
        typeof on !== "number" ||
        typeof off !== "number" ||
        !Number.isSafeInteger(on) ||
        !Number.isSafeInteger(off) ||
        on < 1 ||
        off <= on ||
        off > rawTable.ids.length ||
        typeof price !== "number" ||
        !Number.isFinite(price) ||
        price < 0
      ) {
        throw new Error(`Out-of-range GMB OD cell in ${key}`);
      }
      const pair = `${on}|${off}`;
      if (seen.has(pair)) throw new Error(`Duplicate GMB OD cell ${key} ${pair}`);
      seen.add(pair);
      validatedFares.push([on, off, price]);
    }
    fareRows += validatedFares.length;
    validatedOd[key] = { ids: rawTable.ids, fares: validatedFares };
  }

  if (
    entries.length === 0 ||
    rawSource.counts?.variants !== entries.length ||
    rawSource.counts?.fareRows !== fareRows
  ) {
    throw new Error(
      `GMB OD counts do not match the matrix (${entries.length} variants, ${fareRows} cells)`,
    );
  }

  const odSha256 = sha256(JSON.stringify(source.od));
  const value: GmbOdStagingPayload = {
    schemaVersion: 1,
    source: "TD GMB ROUTE_GMB.xml + RSTOP_GMB.xml + FARE_GMB.xml",
    sourceGeneratedAt: typeof rawSource.generatedAt === "string" ? rawSource.generatedAt : null,
    sourceMetadata: rawSource.sources ?? null,
    counts: { variants: entries.length, fareRows },
    odSha256,
    od: validatedOd,
  };
  const bytes = Buffer.from(JSON.stringify(value));
  return { value, bytes, sha256: sha256(bytes), odSha256 };
}
