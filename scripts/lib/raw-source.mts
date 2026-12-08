import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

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
  fetchImpl?: typeof fetch;
  forbiddenMessage?: string;
}

const DEFAULT_SNAPSHOT_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".cache",
  "operator-raw",
);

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

/** Fetch and snapshot the unmodified response body and its capture metadata. */
export async function fetchRawSourceTextWithMetadata(
  sourceUrl: string,
  options: FetchRawSourceOptions = {},
): Promise<{ text: string; metadata: RawSourceMetadata } | null> {
  const retries = options.retries ?? 3;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = {
    accept: "application/json",
    "user-agent": options.userAgent ?? "hkbus-eta-widget/0.1",
    ...options.headers,
  };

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
      return { text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(body), metadata };
    } catch (error) {
      if (attempt >= retries) {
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
