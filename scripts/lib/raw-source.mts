import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createAdditionalCaFetch, type RawSourceFetch } from "./https-ca-fetch.mts";

export interface RawSourceMetadata {
  schemaVersion: 1;
  sourceUrl: string;
  fetchedAt: string;
  status: number;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
  sha256: string;
  byteLength: number;
  rawFile: string;
}

export interface FetchRawSourceOptions {
  retries?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  headers?: Record<string, string>;
  userAgent?: string;
  snapshotRoot?: string;
  fetchImpl?: RawSourceFetch;
  /**
   * Extra PEM CA certificates for a source with an incomplete TLS chain.
   * Normal trust roots and full certificate/hostname validation remain active.
   */
  additionalCaCertificates?: readonly string[];
  forbiddenMessage?: string;
  /** Opt-in shared HTTP cache. The publisher enables it through RAW_SOURCE_CACHE_DIR. */
  cacheDir?: string;
  /** Reuse a cached response without touching the upstream for this long. */
  maxCacheAgeMs?: number;
  /** After a transient failure, a cached response remains usable for this long. */
  maxStaleAgeMs?: number;
  /** Permit stale fallback only for transient network/server errors, never permanent refusals. */
  staleIfTransientError?: boolean;
  /** Ignore a fresh hit and fetch, while still retaining the stale fallback. */
  refreshCache?: boolean;
}

const DEFAULT_SNAPSHOT_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".cache",
  "operator-raw",
);
const DAY_MS = 24 * 60 * 60 * 1_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

/**
 * Describe a fetch failure including the underlying cause undici attaches.
 *
 * A bare `fetch failed` hides whether the upstream is down, the runner network
 * dropped, or the connection was reset — the real reason lives in `error.cause`
 * (message and code such as `ECONNRESET` or `UND_ERR_SOCKET`), so it is surfaced
 * here rather than discarded.
 */
function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [error.message];
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    parts.push(`cause: ${cause.message}${typeof code === "string" ? ` [${code}]` : ""}`);
  } else if (cause != null) {
    parts.push(`cause: ${String(cause)}`);
  }
  return parts.join(" — ");
}

/** Whether retrying can reasonably succeed. Permanent HTTP refusals must stay failures. */
export function isTransientSourceError(error: unknown): boolean {
  const pending: unknown[] = [error];
  const seen = new Set<unknown>();
  while (pending.length) {
    const current = pending.pop();
    if (!(current instanceof Error) || seen.has(current)) continue;
    seen.add(current);
    const coded = current as Error & { code?: unknown; cause?: unknown };
    if (
      typeof coded.code === "string" &&
      [
        "ECONNRESET",
        "ETIMEDOUT",
        "EAI_AGAIN",
        "ENETUNREACH",
        "UND_ERR_SOCKET",
        "UND_ERR_CONNECT_TIMEOUT",
        "UND_ERR_HEADERS_TIMEOUT",
        "UND_ERR_BODY_TIMEOUT",
      ].includes(coded.code)
    )
      return true;
    if (/\bHTTP (?:429|5\d\d)\b/.test(current.message)) return true;
    if (coded.cause != null) pending.push(coded.cause);
  }
  return false;
}

export function describeSourceError(error: unknown, seen = new Set<unknown>()): string {
  if (!(error instanceof Error)) return String(error);
  if (seen.has(error)) return error.message;
  seen.add(error);
  const coded = error as Error & { code?: unknown; cause?: unknown };
  const code = typeof coded.code === "string" ? ` [${coded.code}]` : "";
  return coded.cause == null
    ? `${error.message}${code}`
    : `${error.message}${code} — cause: ${describeSourceError(coded.cause, seen)}`;
}

/** Exponential backoff with jitter between attempts. */
function retryDelayMs(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  return backoff === 0 ? 0 : backoff + Math.floor(Math.random() * 250);
}

/**
 * Save the exact fetched body and its provenance sidecar before any source-specific parsing.
 *
 * Snapshots are content-addressed within a URL-specific directory so repeated identical
 * responses do not create duplicates, while a changed upstream response is retained as a
 * separate raw artifact. The cache is local build input, not a committed normalized dataset.
 */
export async function captureRawSource(
  sourceUrl: string,
  body: string | Uint8Array,
  response: Pick<Response, "status" | "headers">,
  options: { snapshotRoot?: string; fetchedAt?: string } = {},
): Promise<RawSourceMetadata> {
  const snapshotRoot = options.snapshotRoot ?? DEFAULT_SNAPSHOT_ROOT;
  const bodyHash = sha256(body);
  const urlHash = sha256(sourceUrl);
  const directory = join(snapshotRoot, urlHash.slice(0, 2), urlHash.slice(2, 34));
  const rawPath = join(directory, `${bodyHash}.body`);
  const metadataPath = join(directory, `${bodyHash}.json`);
  const metadata: RawSourceMetadata = {
    schemaVersion: 1,
    sourceUrl,
    fetchedAt: options.fetchedAt ?? new Date().toISOString(),
    status: response.status,
    contentType: response.headers.get("content-type"),
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
    sha256: bodyHash,
    byteLength: typeof body === "string" ? Buffer.byteLength(body) : body.byteLength,
    rawFile: relative(snapshotRoot, rawPath),
  };
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(rawPath, body),
    writeFile(metadataPath, `${JSON.stringify(metadata)}\n`),
  ]);
  return metadata;
}

interface RawCacheSettings {
  directory: string;
  maxAgeMs: number;
  maxStaleAgeMs: number;
  staleIfTransientError: boolean;
  refresh: boolean;
}

interface RawCacheEntry {
  schemaVersion: 1;
  sourceUrl: string;
  fetchedAt: string;
  sha256: string;
  byteLength: number;
  metadata: RawSourceMetadata;
}

interface CachedRawBody {
  body: Uint8Array;
  metadata: RawSourceMetadata;
  fetchedAtMs: number;
}

function environmentNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function rawCacheSettings(options: FetchRawSourceOptions): RawCacheSettings | null {
  const directory = options.cacheDir ?? process.env.RAW_SOURCE_CACHE_DIR;
  if (!directory) return null;
  return {
    directory,
    maxAgeMs:
      options.maxCacheAgeMs ?? environmentNumber("RAW_SOURCE_CACHE_MAX_AGE_MS", 14 * DAY_MS),
    maxStaleAgeMs:
      options.maxStaleAgeMs ?? environmentNumber("RAW_SOURCE_CACHE_MAX_STALE_MS", 45 * DAY_MS),
    staleIfTransientError:
      options.staleIfTransientError ?? process.env.RAW_SOURCE_CACHE_STALE !== "false",
    refresh: options.refreshCache ?? process.env.RAW_SOURCE_CACHE_REFRESH === "true",
  };
}

function rawCachePaths(directory: string, sourceUrl: string): { body: string; metadata: string } {
  const key = sha256(sourceUrl);
  return {
    body: join(directory, `${key}.body`),
    metadata: join(directory, `${key}.json`),
  };
}

async function readRawCache(
  settings: RawCacheSettings,
  sourceUrl: string,
): Promise<CachedRawBody | null> {
  const paths = rawCachePaths(settings.directory, sourceUrl);
  try {
    const [body, metadataText] = await Promise.all([
      readFile(paths.body),
      readFile(paths.metadata, "utf8"),
    ]);
    const entry = JSON.parse(metadataText) as Partial<RawCacheEntry>;
    if (
      entry.schemaVersion !== 1 ||
      entry.sourceUrl !== sourceUrl ||
      typeof entry.fetchedAt !== "string" ||
      typeof entry.sha256 !== "string" ||
      !Number.isSafeInteger(entry.byteLength) ||
      entry.sha256 !== sha256(body) ||
      entry.byteLength !== body.byteLength ||
      entry.metadata?.sourceUrl !== sourceUrl
    ) {
      return null;
    }
    const fetchedAtMs = Date.parse(entry.fetchedAt);
    if (!Number.isFinite(fetchedAtMs)) return null;
    return { body, metadata: entry.metadata, fetchedAtMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    // A truncated cache entry is a miss, not a reason to publish or fail with a parser error.
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

async function writeRawCache(
  settings: RawCacheSettings,
  sourceUrl: string,
  body: Uint8Array,
  metadata: RawSourceMetadata,
): Promise<void> {
  const paths = rawCachePaths(settings.directory, sourceUrl);
  const entry: RawCacheEntry = {
    schemaVersion: 1,
    sourceUrl,
    fetchedAt: metadata.fetchedAt,
    sha256: sha256(body),
    byteLength: body.byteLength,
    metadata,
  };
  await mkdir(settings.directory, { recursive: true });
  await Promise.all([
    writeFile(paths.body, body),
    writeFile(paths.metadata, `${JSON.stringify(entry)}\n`),
  ]);
}

/** Fetch and snapshot the unmodified response body and its capture metadata. */
export async function fetchRawSourceTextWithMetadata(
  sourceUrl: string,
  options: FetchRawSourceOptions = {},
): Promise<{ text: string; metadata: RawSourceMetadata } | null> {
  const retries = options.retries ?? 3;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const fetchImpl: RawSourceFetch =
    options.fetchImpl ??
    (options.additionalCaCertificates?.length
      ? createAdditionalCaFetch(options.additionalCaCertificates)
      : (fetch as RawSourceFetch));
  const headers = {
    accept: "application/json",
    "user-agent": options.userAgent ?? "hkbus-eta-widget/0.1",
    ...options.headers,
  };
  const cache = rawCacheSettings(options);
  const cached = cache ? await readRawCache(cache, sourceUrl) : null;
  const cachedAgeMs = cached ? Math.max(0, Date.now() - cached.fetchedAtMs) : 0;
  if (cached && !cache!.refresh && cachedAgeMs <= cache!.maxAgeMs) {
    return {
      text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(cached.body),
      metadata: cached.metadata,
    };
  }

  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetchImpl(sourceUrl, {
        signal: AbortSignal.timeout(timeoutMs),
        headers,
      });
      if (response.status === 429 || response.status >= 500) {
        throw new Error(`HTTP ${response.status}`);
      }
      if (response.status === 403) {
        throw new Error(options.forbiddenMessage ?? `HTTP 403 from upstream: ${sourceUrl}`);
      }
      if (!response.ok) return null;

      const body = new Uint8Array(await response.arrayBuffer());
      const metadata = await captureRawSource(sourceUrl, body, response, {
        snapshotRoot: options.snapshotRoot,
      });
      if (cache) await writeRawCache(cache, sourceUrl, body, metadata);
      return { text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(body), metadata };
    } catch (error) {
      if (attempt >= retries) {
        if (
          cache?.staleIfTransientError &&
          cached &&
          cachedAgeMs <= cache.maxStaleAgeMs &&
          isTransientSourceError(error)
        ) {
          return {
            text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(cached.body),
            metadata: cached.metadata,
          };
        }
        throw new Error(
          `${sourceUrl} failed after ${attempt} attempt(s): ${describeFetchError(error)}`,
          { cause: error },
        );
      }
      await wait(retryDelayMs(attempt, options.baseDelayMs ?? 400, options.maxDelayMs ?? 8_000));
    }
  }
}

/** Fetch and snapshot a text source, returning null for ordinary non-success status codes. */
export async function fetchRawSourceText(
  sourceUrl: string,
  options: FetchRawSourceOptions = {},
): Promise<string | null> {
  const result = await fetchRawSourceTextWithMetadata(sourceUrl, options);
  return result?.text ?? null;
}

/** Fetch a JSON source, preserving the raw body and removing only a leading UTF-8 BOM for parsing. */
export async function fetchRawSourceJson<T = unknown>(
  sourceUrl: string,
  options: FetchRawSourceOptions = {},
): Promise<T | null> {
  const body = await fetchRawSourceText(sourceUrl, options);
  if (body === null) return null;
  return JSON.parse(body.replace(/^\uFEFF/, "")) as T;
}
