import {
  MAX_REFERENCE_DATASET_BYTES,
  MAX_REFERENCE_MANIFEST_BYTES,
  MAX_REFERENCE_SNAPSHOT_BYTES,
  REFERENCE_DATASET_NAMES,
  REFERENCE_SCHEMA_VERSIONS,
  referenceRevisionMaterial,
  type ReferenceDatasetName,
} from "../../../../packages/core/src/referenceSnapshot.js";
import type { ReferenceRelationshipsDataset } from "../../../../packages/core/src/referenceData.js";
import { isRailStationIndex } from "./railSchema.js";

export {
  MAX_REFERENCE_DATASET_BYTES,
  MAX_REFERENCE_MANIFEST_BYTES,
  MAX_REFERENCE_SNAPSHOT_BYTES,
  REFERENCE_DATASET_NAMES,
  REFERENCE_SCHEMA_VERSIONS,
  type ReferenceDatasetName,
};

export interface HolidayCalendarDataset {
  schemaVersion: 1;
  source: string;
  capturedAt: string | null;
  holidays: string[];
}

export interface ReferenceDatasetDescriptor {
  schemaVersion: number;
  sha256: string;
  byteLength: number;
}

export interface ReferenceManifest {
  manifestSchema: 1;
  /** Hash of all five exact dataset byte streams; independent from the JavaScript build id. */
  revision: string;
  publishedAt: string;
  /** Reader contract this release supports. Behavior/schema changes require a code deploy. */
  clientContract: 1;
  sources: Record<string, unknown>;
  datasets: Record<ReferenceDatasetName, ReferenceDatasetDescriptor>;
}

export interface RawReferenceSnapshot {
  manifest: ReferenceManifest;
  revision: string;
  datasets: {
    stops: unknown;
    routes: unknown;
    rail: unknown;
    relationships: ReferenceRelationshipsDataset;
    holidays: HolidayCalendarDataset;
  };
}

const OPERATORS = new Set(["KMB", "LWB", "CTB", "NLB", "GMB"]);
const MIN_STOP_ROWS = 5_000;
const MAX_STOP_ROWS = 50_000;
const MIN_ROUTE_ROWS = 1_000;
const MAX_ROUTE_ROWS = 20_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isoTimestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function isoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function localizedTuple(value: unknown): value is string[] {
  return Array.isArray(value) && value.length === 3 && value.every((name) => typeof name === "string") &&
    value[0]!.trim().length > 0 && value[1]!.trim().length > 0;
}

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function nonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function validStopRows(value: unknown): boolean {
  if (!Array.isArray(value) || value.length < MIN_STOP_ROWS || value.length > MAX_STOP_ROWS) return false;
  const identities = new Set<string>();
  for (const stop of value) {
    if (!isRecord(stop) || !OPERATORS.has(String(stop.o)) || !nonEmptyString(stop.id) ||
        !localizedTuple(stop.n) || typeof stop.lat !== "number" || !Number.isFinite(stop.lat) ||
        typeof stop.lng !== "number" || !Number.isFinite(stop.lng) ||
        stop.lat < 21 || stop.lat > 24 || stop.lng < 112 || stop.lng > 116 ||
        (stop.p !== undefined && !isRecord(stop.p))) return false;
    const key = `${stop.o}:${stop.id}`;
    if (identities.has(key)) return false;
    identities.add(key);
  }
  return true;
}

function validGmbRoute(value: unknown): boolean {
  return isRecord(value) && positiveInteger(value.routeId) && positiveInteger(value.routeSeq) &&
    ["HKI", "KLN", "NT"].includes(String(value.region)) && nonEmptyString(value.code) &&
    localizedTuple(value.dest);
}

function validCtbRoute(value: unknown): boolean {
  return isRecord(value) && nonEmptyString(value.code) && localizedTuple(value.orig) && localizedTuple(value.dest);
}

function validNlbJourney(value: unknown): boolean {
  return isRecord(value) && positiveInteger(value.routeId) && nonEmptyString(value.code) &&
    (value.dir === "O" || value.dir === "I") && localizedTuple(value.orig) && localizedTuple(value.dest) &&
    (value.stops === undefined || (Array.isArray(value.stops) && value.stops.every(nonEmptyString)));
}

function validStopIndex(value: unknown): boolean {
  if (!isRecord(value) || value.version !== 6 || !isoTimestamp(value.generatedAt) || !isRecord(value.counts) ||
      !validStopRows(value.stops) || !Array.isArray(value.gmbRoutes) || value.gmbRoutes.length === 0 ||
      !value.gmbRoutes.every(validGmbRoute) || !isRecord(value.ctbStopRoutes) ||
      Object.keys(value.ctbStopRoutes).length === 0 || !Array.isArray(value.ctbRoutes) ||
      value.ctbRoutes.length === 0 || !value.ctbRoutes.every(validCtbRoute) ||
      !isRecord(value.nlbStopRoutes) || Object.keys(value.nlbStopRoutes).length === 0 ||
      !Array.isArray(value.nlbJourneys) || value.nlbJourneys.length === 0 || !value.nlbJourneys.every(validNlbJourney)) return false;

  const expectedCounts = new Map<string, number>();
  for (const stop of value.stops as Array<{ o: string }>) {
    expectedCounts.set(stop.o, (expectedCounts.get(stop.o) ?? 0) + 1);
  }
  if (Object.keys(value.counts).length !== expectedCounts.size) return false;
  for (const [operator, count] of expectedCounts) {
    if (value.counts[operator] !== count) return false;
  }

  for (const [stopId, routes] of Object.entries(value.ctbStopRoutes)) {
    if (!nonEmptyString(stopId) || !Array.isArray(routes) || routes.length === 0 ||
        !routes.every((route) => isRecord(route) && nonEmptyString(route.route) &&
          (route.dir === "O" || route.dir === "I"))) return false;
  }
  for (const [stopId, routeIds] of Object.entries(value.nlbStopRoutes)) {
    if (!nonEmptyString(stopId) || !Array.isArray(routeIds) ||
        !routeIds.every(positiveInteger)) return false;
  }
  return true;
}

function validFareTable(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.full !== undefined && !nonNegativeNumber(value.full)) return false;
  if (value.cheap !== undefined && (!isRecord(value.cheap) || !Object.values(value.cheap).every(nonNegativeNumber))) return false;
  if (value.holiday !== undefined && (!isRecord(value.holiday) || !Object.values(value.holiday).every(nonNegativeNumber))) return false;
  if (value.priced !== undefined && (!Array.isArray(value.priced) || !value.priced.every(nonEmptyString))) return false;
  if (value.noboard !== undefined && (!Array.isArray(value.noboard) || !value.noboard.every(nonEmptyString))) return false;
  return true;
}

function validNumericMap(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every(nonNegativeNumber);
}

function validGmbFareBook(value: unknown): boolean {
  if (!isRecord(value) || !validNumericMap(value.flat) || !validNumericMap(value.lowest) ||
      !validNumericMap(value.full) || !isRecord(value.byStop)) return false;
  return Object.values(value.byStop).every((table) =>
    isRecord(table) && Array.isArray(table.ids) && table.ids.length >= 2 && table.ids.every(nonEmptyString) &&
    Array.isArray(table.f) && table.f.length === table.ids.length &&
    table.f.every((fare) => fare === null || nonNegativeNumber(fare)),
  );
}

function validRouteRow(value: unknown): boolean {
  if (!isRecord(value) || !OPERATORS.has(String(value.o)) || !nonEmptyString(value.code) ||
      (value.dir !== "O" && value.dir !== "I") || !localizedTuple(value.orig) || !localizedTuple(value.dest)) return false;
  for (const field of ["st", "rid", "rseq", "v"] as const) {
    if (value[field] !== undefined && !positiveInteger(value[field])) return false;
  }
  if (value.fare !== undefined && !nonNegativeNumber(value.fare)) return false;
  if (value.end !== undefined && (!Array.isArray(value.end) || value.end.length < 2 ||
      !nonEmptyString(value.end[0]) || typeof value.end[1] !== "boolean" ||
      (value.end[2] !== undefined && !positiveInteger(value.end[2])))) return false;
  for (const field of ["stops", "onlyStops", "optionalStops"] as const) {
    if (value[field] !== undefined && (!Array.isArray(value[field]) || !value[field].every(nonEmptyString))) return false;
  }
  if (value.patterns !== undefined && (!Array.isArray(value.patterns) || !value.patterns.every((pattern) =>
    isRecord(pattern) && typeof pattern.note === "string" &&
    (pattern.noteTc === undefined || typeof pattern.noteTc === "string") &&
    (pattern.fare === undefined || nonNegativeNumber(pattern.fare))))) return false;
  return true;
}

function validRouteIndex(value: unknown): boolean {
  if (!isRecord(value) || value.version !== 2 || !isoTimestamp(value.generatedAt) ||
      !Array.isArray(value.routes) || value.routes.length < MIN_ROUTE_ROWS || value.routes.length > MAX_ROUTE_ROWS ||
      !value.routes.every(validRouteRow) || !isRecord(value.stopFares) || !isRecord(value.gmbFares) ||
      !validGmbFareBook(value.gmbFares)) return false;

  // Every shipped GMB route/direction must have its native stop-fare projection. A syntactically
  // valid but empty fare book would otherwise pass schema validation and silently remove fares.
  const gmbRows = value.routes.filter((row) => isRecord(row) && row.o === "GMB");
  const gmbKeys = gmbRows.map((row) => {
    if (!isRecord(row) || !positiveInteger(row.rid) || !positiveInteger(row.rseq)) return null;
    return `${row.rid}|${row.rseq}`;
  });
  if (gmbKeys.some((key) => key === null) || new Set(gmbKeys).size !== gmbKeys.length) return false;
  const gmbFareBook = value.gmbFares as {
    byStop: Record<string, unknown>;
    flat: Record<string, unknown>;
    lowest: Record<string, unknown>;
    full: Record<string, unknown>;
  };
  const fareKeys = Object.keys(gmbFareBook.byStop);
  if (fareKeys.length !== gmbKeys.length || gmbKeys.some((key) => !Object.hasOwn(gmbFareBook.byStop, key!))) return false;
  const nativeKeys = new Set(gmbKeys as string[]);
  for (const field of ["flat", "lowest", "full"] as const) {
    if (Object.keys(gmbFareBook[field]).some((key) => !nativeKeys.has(key))) return false;
  }

  const identities = new Set<string>();
  for (const row of value.routes) {
    const key = [row.o, row.code.toUpperCase(), row.dir, row.st ?? "", row.rid ?? "", row.rseq ?? "", row.v ?? ""].join("|");
    if (identities.has(key)) return false;
    identities.add(key);
  }
  return Object.values(value.stopFares).every(validFareTable);
}

function validRelationships(value: unknown): value is ReferenceRelationshipsDataset {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.jointRoutes) ||
      value.jointRoutes.length === 0 || value.jointRoutes.length > 1_000 ||
      !value.jointRoutes.every((route) => typeof route === "string" && /^[A-Z0-9]+$/.test(route)) ||
      new Set(value.jointRoutes).size !== value.jointRoutes.length || !isRecord(value.jointBounds) ||
      !isRecord(value.jointJourneyPairs) || !Array.isArray(value.lwbRouteCodes) ||
      value.lwbRouteCodes.length === 0 || value.lwbRouteCodes.length > 500 ||
      !value.lwbRouteCodes.every((route) => typeof route === "string" && /^[A-Z0-9]+$/.test(route)) ||
      new Set(value.lwbRouteCodes).size !== value.lwbRouteCodes.length) return false;

  const jointRoutes = new Set(value.jointRoutes);
  if (Object.keys(value.jointBounds).length === 0 || Object.keys(value.jointJourneyPairs).length === 0) return false;
  for (const [route, pairs] of Object.entries(value.jointBounds)) {
    if (!jointRoutes.has(route) || !Array.isArray(pairs) || pairs.length === 0 ||
        !pairs.every((pair) => Array.isArray(pair) && pair.length === 2 &&
          (pair[0] === "O" || pair[0] === "I") && (pair[1] === "O" || pair[1] === "I"))) return false;
  }
  for (const [route, pairs] of Object.entries(value.jointJourneyPairs)) {
    if (!jointRoutes.has(route) || !Array.isArray(pairs) || pairs.length === 0 ||
        !pairs.every((pair) => Array.isArray(pair) && pair.length === 2 &&
          pair.every((key) => typeof key === "string" && /^(?:KMB|LWB|CTB):(O|I):(?:[1-9][0-9]*|v[1-9][0-9]*)$/.test(key)) &&
          pair[0] !== pair[1])) return false;
  }
  return true;
}

function validHolidayDates(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length < 30 || value.length > 500 ||
      !value.every(isoDate) || new Set(value).size !== value.length) return false;
  return value.every((day, index) => index === 0 || value[index - 1]! < day);
}

export function validReferenceDataset(name: ReferenceDatasetName, value: unknown): boolean {
  switch (name) {
    case "stops": return validStopIndex(value);
    case "routes": return validRouteIndex(value);
    case "rail": return isRailStationIndex(value);
    case "relationships": return validRelationships(value);
    case "holidays":
      return isRecord(value) && value.schemaVersion === 1 && nonEmptyString(value.source) &&
        (value.capturedAt === null || isoTimestamp(value.capturedAt)) && validHolidayDates(value.holidays);
  }
}

export function validReferenceSnapshotDatasets(value: RawReferenceSnapshot["datasets"]): boolean {
  if (!REFERENCE_DATASET_NAMES.every((name) => validReferenceDataset(name, value[name]))) return false;
  const relationships = value.relationships;
  const routeRows = (value.routes as { routes: Array<{ o: string; code: string }> }).routes;
  const operatorsByRoute = new Map<string, Set<string>>();
  for (const row of routeRows) {
    const operators = operatorsByRoute.get(row.code.toUpperCase()) ?? new Set<string>();
    operators.add(row.o);
    operatorsByRoute.set(row.code.toUpperCase(), operators);
  }
  for (const route of relationships.jointRoutes) {
    const operators = operatorsByRoute.get(route);
    if (!operators || !(operators.has("KMB") || operators.has("LWB")) || !operators.has("CTB")) return false;
  }
  for (const route of relationships.lwbRouteCodes) {
    const operators = operatorsByRoute.get(route);
    if (!operators || !(operators.has("KMB") || operators.has("LWB"))) return false;
  }
  return true;
}

function validateManifestShape(value: unknown): ReferenceManifest {
  if (!isRecord(value) || value.manifestSchema !== 1 || value.clientContract !== 1 ||
      typeof value.revision !== "string" || !/^[a-f0-9]{64}$/.test(value.revision) ||
      !isoTimestamp(value.publishedAt) || !isRecord(value.sources) || !isRecord(value.datasets)) {
    throw new Error("Reference-data manifest has an unsupported shape");
  }
  const datasets = value.datasets as Record<string, unknown>;
  const validated = {} as Record<ReferenceDatasetName, ReferenceDatasetDescriptor>;
  let totalBytes = 0;
  for (const name of REFERENCE_DATASET_NAMES) {
    const descriptor = datasets[name];
    if (!isRecord(descriptor) || descriptor.schemaVersion !== REFERENCE_SCHEMA_VERSIONS[name] ||
        typeof descriptor.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(descriptor.sha256) ||
        !Number.isSafeInteger(descriptor.byteLength) || (descriptor.byteLength as number) < 2 ||
        (descriptor.byteLength as number) > MAX_REFERENCE_DATASET_BYTES[name]) {
      throw new Error(`Reference-data manifest has an invalid ${name} descriptor`);
    }
    totalBytes += descriptor.byteLength as number;
    validated[name] = {
      schemaVersion: descriptor.schemaVersion as number,
      sha256: descriptor.sha256,
      byteLength: descriptor.byteLength as number,
    };
  }
  if (Object.keys(datasets).length !== REFERENCE_DATASET_NAMES.length || totalBytes > MAX_REFERENCE_SNAPSHOT_BYTES) {
    throw new Error("Reference-data manifest has an invalid dataset set or total size");
  }
  return {
    manifestSchema: 1,
    revision: value.revision,
    publishedAt: value.publishedAt,
    clientContract: 1,
    sources: value.sources,
    datasets: validated,
  };
}

export async function referenceSha256(bytes: Uint8Array): Promise<string> {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function referenceRevision(hashes: Record<ReferenceDatasetName, string>): Promise<string> {
  return referenceSha256(new TextEncoder().encode(referenceRevisionMaterial(hashes)));
}

export async function validateReferenceManifest(value: unknown): Promise<ReferenceManifest> {
  const manifest = validateManifestShape(value);
  const hashes = Object.fromEntries(REFERENCE_DATASET_NAMES.map((name) => [name, manifest.datasets[name].sha256])) as
    Record<ReferenceDatasetName, string>;
  if (await referenceRevision(hashes) !== manifest.revision) {
    throw new Error("Reference-data manifest revision does not match its dataset hashes");
  }
  return manifest;
}

export async function parseAndVerifyReferenceDataset(
  name: ReferenceDatasetName,
  descriptor: ReferenceDatasetDescriptor,
  bytes: Uint8Array,
): Promise<{ text: string; value: unknown }> {
  if (bytes.byteLength !== descriptor.byteLength || bytes.byteLength > MAX_REFERENCE_DATASET_BYTES[name]) {
    throw new Error(`${name} dataset length does not match the manifest`);
  }
  if (await referenceSha256(bytes) !== descriptor.sha256) {
    throw new Error(`${name} dataset hash does not match the manifest`);
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${name} dataset is not valid JSON`);
  }
  if (!validReferenceDataset(name, value)) throw new Error(`${name} dataset failed schema validation`);
  return { text, value };
}

/** Read with a hard cap even if the server omits Content-Length or sends a dishonest value. */
export async function readBoundedResponseBody(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) throw new Error("Reference-data response has no body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("reference-data size limit exceeded");
        throw new Error("Reference-data response exceeded its size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export const referenceSnapshotSchemaTesting = {
  validateManifestShape,
  validReferenceDataset,
  validReferenceSnapshotDatasets,
  parseAndVerifyReferenceDataset,
  readBoundedResponseBody,
  referenceRevision,
};
