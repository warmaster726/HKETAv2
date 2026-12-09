import { readFile } from "node:fs/promises";

const API_ROOT = "https://api.cloudflare.com/client/v4";
const MAX_KV_VALUE_BYTES = 25 * 1024 * 1024;
const KEY_LIST_PAGE_SIZE = 1_000;
const BULK_DELETE_LIMIT = 10_000;

type JsonRecord = Record<string, unknown>;
type CloudflareApiEnvelope<T> = {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: T;
  result_info?: { cursor?: string };
};

/** Remove JSONC comments and trailing commas without changing quoted strings. */
export function parseJsonc(text: string): unknown {
  let stripped = "";
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    const next = text[index + 1];

    if (lineComment) {
      if (char === "\n" || char === "\r") {
        lineComment = false;
        stripped += char;
      } else {
        stripped += " ";
      }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        stripped += "  ";
        index += 1;
      } else {
        stripped += char === "\n" || char === "\r" ? char : " ";
      }
      continue;
    }
    if (inString) {
      stripped += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      stripped += char;
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      stripped += "  ";
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      stripped += "  ";
      index += 1;
      continue;
    }
    stripped += char;
  }

  let withoutTrailingCommas = "";
  inString = false;
  escaped = false;
  for (let index = 0; index < stripped.length; index += 1) {
    const char = stripped[index]!;
    if (inString) {
      withoutTrailingCommas += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      withoutTrailingCommas += char;
      continue;
    }
    if (char === ",") {
      let lookahead = index + 1;
      while (/\s/.test(stripped[lookahead] ?? "")) lookahead += 1;
      if (stripped[lookahead] === "}" || stripped[lookahead] === "]") continue;
    }
    withoutTrailingCommas += char;
  }

  return JSON.parse(withoutTrailingCommas) as unknown;
}

/** Read the production namespace id from the same Wrangler config used by deploys. */
export async function readReferenceNamespaceId(configPath: string): Promise<string> {
  const parsed = parseJsonc(await readFile(configPath, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Wrangler config must contain a JSON object");
  }
  const namespaces = (parsed as JsonRecord).kv_namespaces;
  if (!Array.isArray(namespaces)) throw new Error("Wrangler config has no kv_namespaces binding");
  const matches = namespaces.filter(
    (entry): entry is JsonRecord =>
      typeof entry === "object" &&
      entry !== null &&
      !Array.isArray(entry) &&
      (entry as JsonRecord).binding === "REFERENCE_DATA",
  );
  if (
    matches.length !== 1 ||
    typeof matches[0]?.id !== "string" ||
    !/^[a-f0-9]{32}$/i.test(matches[0].id)
  ) {
    throw new Error(
      "Wrangler config must have exactly one REFERENCE_DATA KV binding with a 32-character namespace id",
    );
  }
  return matches[0].id;
}

export interface CloudflareKvClientOptions {
  accountId: string;
  apiToken: string;
  namespaceId: string;
  fetcher?: typeof fetch;
  /** Retries for transient KV API/network failures. Writes are idempotent by key. */
  retries?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
}

export class CloudflareKvClient {
  private readonly baseUrl: string;
  private readonly authorization: string;
  private readonly fetcher: typeof fetch;
  private readonly retries: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;

  constructor({
    accountId,
    apiToken,
    namespaceId,
    fetcher = fetch,
    retries = 3,
    retryBaseMs = 250,
    retryMaxMs = 2_000,
  }: CloudflareKvClientOptions) {
    if (!/^[a-f0-9]{32}$/i.test(accountId))
      throw new Error("CLOUDFLARE_ACCOUNT_ID must be a 32-character hex id");
    if (!apiToken.trim()) throw new Error("CLOUDFLARE_API_TOKEN is required");
    if (!/^[a-f0-9]{32}$/i.test(namespaceId))
      throw new Error("REFERENCE_DATA namespace id must be a 32-character hex id");
    this.baseUrl = `${API_ROOT}/accounts/${accountId}/storage/kv/namespaces/${namespaceId}`;
    this.authorization = `Bearer ${apiToken}`;
    this.fetcher = fetcher;
    this.retries = Math.max(0, Math.min(10, retries));
    this.retryBaseMs = Math.max(0, retryBaseMs);
    this.retryMaxMs = Math.max(this.retryBaseMs, retryMaxMs);
  }

  private retryDelay(attempt: number, response?: Response): number {
    const retryAfter = Number(response?.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      return Math.min(this.retryMaxMs, retryAfter * 1_000);
    }
    return Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** (attempt - 1));
  }

  /** Retry transient Cloudflare API/network failures; never retry a permanent refusal. */
  private async request(url: string | URL, init: RequestInit): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.retries + 1; attempt += 1) {
      try {
        const response = await this.fetcher(url, init);
        if ((response.status === 429 || response.status >= 500) && attempt <= this.retries) {
          const delay = this.retryDelay(attempt, response);
          await response.body?.cancel();
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
        return response;
      } catch (error) {
        lastError = error;
        if (attempt > this.retries) break;
        await new Promise((resolve) => setTimeout(resolve, this.retryDelay(attempt)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private valueUrl(key: string): string {
    return `${this.baseUrl}/values/${encodeURIComponent(key)}`;
  }

  private async requestError(response: Response, action: string): Promise<Error> {
    const detail = (await response.text()).slice(0, 500);
    return new Error(
      `Cloudflare KV ${action} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    );
  }

  async get(key: string): Promise<Uint8Array | null> {
    const response = await this.request(this.valueUrl(key), {
      method: "GET",
      headers: { authorization: this.authorization },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw await this.requestError(response, `read of ${key}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  async put(key: string, value: Uint8Array, metadata?: JsonRecord): Promise<void> {
    if (value.byteLength > MAX_KV_VALUE_BYTES) {
      throw new Error(
        `KV value ${key} is ${value.byteLength} bytes; the 25 MiB KV value limit is ${MAX_KV_VALUE_BYTES}`,
      );
    }
    let body: Buffer | FormData;
    const headers: Record<string, string> = { authorization: this.authorization };
    if (metadata) {
      const metadataText = JSON.stringify(metadata);
      if (new TextEncoder().encode(metadataText).byteLength > 1_024) {
        throw new Error(`KV metadata for ${key} exceeds the 1 KiB metadata limit`);
      }
      const form = new FormData();
      form.set("value", new Blob([Buffer.from(value)], { type: "application/octet-stream" }));
      form.set("metadata", metadataText);
      body = form;
    } else {
      headers["content-type"] = "application/octet-stream";
      body = Buffer.from(value);
    }
    const response = await this.request(this.valueUrl(key), {
      method: "PUT",
      headers,
      body,
    });
    if (!response.ok) throw await this.requestError(response, `write of ${key}`);
    const text = await response.text();
    if (text) {
      let payload: CloudflareApiEnvelope<unknown>;
      try {
        payload = JSON.parse(text) as CloudflareApiEnvelope<unknown>;
      } catch {
        throw new Error(`Cloudflare KV write of ${key} returned an invalid API response`);
      }
      if (payload.success === false) {
        const messages = payload.errors
          ?.map((error) => error.message ?? String(error.code ?? "API error"))
          .join("; ");
        throw new Error(
          `Cloudflare KV write of ${key} was rejected${messages ? `: ${messages}` : ""}`,
        );
      }
    }
  }

  async list(prefix: string): Promise<string[]> {
    const names: string[] = [];
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    do {
      const url = new URL(`${this.baseUrl}/keys`);
      url.searchParams.set("prefix", prefix);
      url.searchParams.set("limit", String(KEY_LIST_PAGE_SIZE));
      if (cursor) url.searchParams.set("cursor", cursor);
      const response = await this.request(url, {
        method: "GET",
        headers: { authorization: this.authorization },
      });
      if (!response.ok) throw await this.requestError(response, `list of ${prefix}`);
      const payload = (await response.json()) as CloudflareApiEnvelope<Array<{ name?: unknown }>>;
      if (payload.success !== true || !Array.isArray(payload.result)) {
        throw new Error("Cloudflare KV key-list response had an unsupported shape");
      }
      for (const entry of payload.result) {
        if (typeof entry.name !== "string")
          throw new Error("Cloudflare KV key-list response included a key without a name");
        names.push(entry.name);
      }
      const nextCursor = payload.result_info?.cursor;
      if (typeof nextCursor !== "string" || nextCursor.length === 0) cursor = undefined;
      else {
        if (seenCursors.has(nextCursor))
          throw new Error("Cloudflare KV key listing repeated a pagination cursor");
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
    } while (cursor);
    return names;
  }

  async delete(keys: string[]): Promise<void> {
    for (let offset = 0; offset < keys.length; offset += BULK_DELETE_LIMIT) {
      const batch = keys.slice(offset, offset + BULK_DELETE_LIMIT);
      const response = await this.request(`${this.baseUrl}/bulk/delete`, {
        method: "POST",
        headers: {
          authorization: this.authorization,
          "content-type": "application/json",
        },
        body: JSON.stringify(batch),
      });
      if (!response.ok) throw await this.requestError(response, "bulk delete");
      const payload = (await response.json()) as CloudflareApiEnvelope<{
        successful_key_count?: number;
        unsuccessful_keys?: string[];
      }>;
      if (
        payload.success !== true ||
        payload.result?.successful_key_count !== batch.length ||
        (payload.result.unsuccessful_keys?.length ?? 0) > 0
      ) {
        throw new Error("Cloudflare KV bulk delete did not remove every requested key");
      }
    }
  }
}

/** Remove archived snapshots except the active release and the selected rollback release. */
export async function pruneReferenceSnapshots(
  kv: CloudflareKvClient,
  retainedRevisions: ReadonlySet<string>,
): Promise<string[]> {
  const keys = await kv.list("snapshots/");
  const obsolete = keys.filter((key) => {
    const match = /^snapshots\/([a-f0-9]{64})\//.exec(key);
    return match !== null && !retainedRevisions.has(match[1]!);
  });
  if (obsolete.length > 0) await kv.delete(obsolete);
  return obsolete;
}
