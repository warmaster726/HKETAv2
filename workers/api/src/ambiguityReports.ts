import {
  normalizeRuntimeAmbiguityReport,
  type RuntimeAmbiguityReport,
} from "../../../packages/core/src/runtimeAmbiguity.js";

export interface AmbiguityReportBindings {
  /** Cloudflare Durable Object used for strong, server-side signature/hour deduplication. */
  AMBIGUITY_REPORTS?: DurableObjectNamespace;
  /** Set with `wrangler secret put`; never bundled into the browser or checked into source. */
  AMBIGUITY_REPORT_ADMIN_TOKEN?: string;
}

interface StoredAggregate {
  report: RuntimeAmbiguityReport;
  firstSeenDay: string;
  lastSeenDay: string;
  /** One count per distinct UTC hour in which this signature was reported, not per request. */
  activeHourBuckets: number;
  /** Deduplication cursor; only an hour bucket, never an exact request timestamp. */
  lastSeenHour: string;
}

export type AuditSource = "kmb-variants" | "ctb-patterns" | "joint-ledger";

export interface PatternAuditFinding {
  fingerprint: string;
  title: string;
  summary: string;
}

interface PatternAuditSourceSnapshot {
  source: AuditSource;
  complete: boolean;
  findings: PatternAuditFinding[];
}

interface PatternAuditRun {
  runId: string;
  sources: PatternAuditSourceSnapshot[];
}

interface AuditStreak {
  finding: PatternAuditFinding;
  consecutiveRuns: number;
  lastSuccessDay: string;
}

interface AuditLatestSnapshot {
  day: string;
  fingerprints: string[];
}

interface StoredAuditDay {
  runId: string;
  day: string;
  eligible: Array<PatternAuditFinding & { source: AuditSource; consecutiveRuns: number }>;
}

const STORE_NAME = "runtime-ambiguity-report-store-v1";
const REPORT_PREFIX = "report:";
const SIGNATURE_COUNT_KEY = "meta:signature-count";
const MAX_BODY_BYTES = 8 * 1024;
const MAX_AUDIT_BODY_BYTES = 256 * 1024;
const MAX_SIGNATURES = 10_000;
const LIST_PAGE_SIZE = 1_000;
const MAX_ADMIN_ENTRIES = 100;
const RETENTION_DAYS = 90;
const AUDIT_SOURCES: readonly AuditSource[] = ["kmb-variants", "ctb-patterns", "joint-ledger"];
const AUDIT_DAY_PREFIX = "audit:day:";
const AUDIT_FINDING_PREFIX = "audit:finding:";
const AUDIT_LATEST_PREFIX = "audit:latest:";
const MAX_AUDIT_FINDINGS_PER_SOURCE = 500;
const MAX_AUDIT_CONSECUTIVE_RUNS = 3650;

function json(body: unknown, status: number, extra: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}

type ParsedBody = { ok: true; value: unknown } | { ok: false; status: 400 | 413 };

/** Read a small JSON request with a streaming byte limit, including chunked requests. */
async function readJsonLimited(request: Request, maxBytes = MAX_BODY_BYTES): Promise<ParsedBody> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) return { ok: false, status: 400 };
    if (Number(declared) > maxBytes) return { ok: false, status: 413 };
  }
  if (!request.body) return { ok: false, status: 400 };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return { ok: false, status: 400 };
  }
}

function sameOrigin(request: Request): boolean {
  return request.headers.get("origin") === new URL(request.url).origin;
}

function authorized(request: Request, token: string | undefined): boolean {
  if (!token || token.length < 32) return false;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${token}`;
  let mismatch = supplied.length ^ expected.length;
  const length = Math.max(supplied.length, expected.length);
  for (let index = 0; index < length; index++) {
    mismatch |= (supplied.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  }
  return mismatch === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && keys.every((key, index) => key === [...expected].sort()[index]);
}

function normalizePatternAuditRun(value: unknown): PatternAuditRun | null {
  if (!isRecord(value) || !exactKeys(value, ["runId", "sources"])) return null;
  if (typeof value.runId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.runId)) return null;
  if (!Array.isArray(value.sources) || value.sources.length !== AUDIT_SOURCES.length) return null;

  const seenSources = new Set<string>();
  const sources: PatternAuditSourceSnapshot[] = [];
  for (const raw of value.sources) {
    if (!isRecord(raw) || !exactKeys(raw, ["source", "complete", "findings"])) return null;
    if (!AUDIT_SOURCES.includes(raw.source as AuditSource) || seenSources.has(String(raw.source))) return null;
    if (typeof raw.complete !== "boolean" || !Array.isArray(raw.findings)) return null;
    if (raw.findings.length > MAX_AUDIT_FINDINGS_PER_SOURCE) return null;
    if (!raw.complete && raw.findings.length !== 0) return null;

    const fingerprints = new Set<string>();
    const findings: PatternAuditFinding[] = [];
    for (const rawFinding of raw.findings) {
      if (!isRecord(rawFinding) || !exactKeys(rawFinding, ["fingerprint", "title", "summary"])) return null;
      if (typeof rawFinding.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(rawFinding.fingerprint)) return null;
      if (fingerprints.has(rawFinding.fingerprint)) return null;
      if (typeof rawFinding.title !== "string" || rawFinding.title.length < 1 || rawFinding.title.length > 240) return null;
      if (typeof rawFinding.summary !== "string" || rawFinding.summary.length < 1 || rawFinding.summary.length > 2_000) return null;
      fingerprints.add(rawFinding.fingerprint);
      findings.push({
        fingerprint: rawFinding.fingerprint,
        title: rawFinding.title,
        summary: rawFinding.summary,
      });
    }

    seenSources.add(String(raw.source));
    sources.push({
      source: raw.source as AuditSource,
      complete: raw.complete,
      findings,
    });
  }
  if (AUDIT_SOURCES.some((source) => !seenSources.has(source))) return null;
  sources.sort((a, b) => AUDIT_SOURCES.indexOf(a.source) - AUDIT_SOURCES.indexOf(b.source));
  return { runId: value.runId, sources };
}

function storeStub(env: AmbiguityReportBindings): DurableObjectStub | null {
  const namespace = env.AMBIGUITY_REPORTS;
  return namespace ? namespace.get(namespace.idFromName(STORE_NAME)) : null;
}

/** Same-origin public intake. The Worker region gate is applied before this handler. */
export async function handleAmbiguityReport(
  request: Request,
  env: AmbiguityReportBindings,
): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
  if (!sameOrigin(request)) return json({ error: "origin_not_allowed" }, 403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return json({ error: "json_required" }, 415);
  }

  const parsed = await readJsonLimited(request);
  if (!parsed.ok) return json({ error: parsed.status === 413 ? "payload_too_large" : "invalid_json" }, parsed.status);
  const report = normalizeRuntimeAmbiguityReport(parsed.value);
  if (!report) return json({ error: "invalid_report" }, 400);

  const stub = storeStub(env);
  if (!stub) return json({ error: "report_store_unavailable" }, 503);
  try {
    const stored = await stub.fetch(new Request("https://ambiguity-report.internal/report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
    }));
    if (!stored.ok) return json({ error: stored.status === 503 ? "report_store_full" : "report_store_unavailable" }, 503);
    return json({ accepted: true }, 202);
  } catch {
    return json({ error: "report_store_unavailable" }, 503);
  }
}

/** Secret-protected aggregate review endpoint. It does not expose request-level events. */
export async function handleAmbiguityReportSummary(
  request: Request,
  env: AmbiguityReportBindings,
): Promise<Response> {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
  if (!authorized(request, env.AMBIGUITY_REPORT_ADMIN_TOKEN)) return json({ error: "not_found" }, 404);
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) return json({ error: "origin_not_allowed" }, 403);

  const params = new URL(request.url).searchParams;
  const rawLimit = params.get("limit");
  const rawOffset = params.get("offset");
  const limit = rawLimit === null ? 25 : Number(rawLimit);
  const offset = rawOffset === null ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ADMIN_ENTRIES) {
    return json({ error: "invalid_limit", max: MAX_ADMIN_ENTRIES }, 400);
  }
  if (!Number.isInteger(offset) || offset < 0 || offset >= MAX_SIGNATURES) {
    return json({ error: "invalid_offset", max: MAX_SIGNATURES - 1 }, 400);
  }

  const stub = storeStub(env);
  if (!stub) return json({ error: "report_store_unavailable" }, 503);
  try {
    return await stub.fetch(new Request(`https://ambiguity-report.internal/summary?limit=${limit}&offset=${offset}`, {
      method: "GET",
      headers: { accept: "application/json" },
    }));
  } catch {
    return json({ error: "report_store_unavailable" }, 503);
  }
}

/** Authenticated, bounded ingestion of a daily data-source audit run. */
export async function handlePatternAuditRun(
  request: Request,
  env: AmbiguityReportBindings,
): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
  if (!authorized(request, env.AMBIGUITY_REPORT_ADMIN_TOKEN)) return json({ error: "not_found" }, 404);
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) return json({ error: "origin_not_allowed" }, 403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return json({ error: "json_required" }, 415);
  }

  const parsed = await readJsonLimited(request, MAX_AUDIT_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.status === 413 ? "payload_too_large" : "invalid_json" }, parsed.status);
  const run = normalizePatternAuditRun(parsed.value);
  if (!run) return json({ error: "invalid_audit_run" }, 400);

  const stub = storeStub(env);
  if (!stub) return json({ error: "report_store_unavailable" }, 503);
  try {
    const stored = await stub.fetch(new Request("https://ambiguity-report.internal/audit-run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(run),
    }));
    if (!stored.ok) return json({ error: "audit_store_unavailable" }, 503);
    return stored;
  } catch {
    return json({ error: "audit_store_unavailable" }, 503);
  }
}

async function reportStorageKey(report: RuntimeAmbiguityReport): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(report));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${REPORT_PREFIX}${hex}`;
}

function utcBuckets(now = new Date()): { day: string; hour: string } {
  const iso = now.toISOString();
  return { day: iso.slice(0, 10), hour: iso.slice(0, 13) };
}

function previousUtcDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function listAggregateEntries(storage: DurableObjectStorage): Promise<Array<[string, StoredAggregate]>> {
  const records: Array<[string, StoredAggregate]> = [];
  let startAfter: string | undefined;
  while (records.length < MAX_SIGNATURES) {
    const remaining = MAX_SIGNATURES - records.length;
    const limit = Math.min(LIST_PAGE_SIZE, remaining);
    const page = await storage.list<StoredAggregate>({
      prefix: REPORT_PREFIX,
      limit,
      ...(startAfter ? { startAfter } : {}),
    });
    if (!page.size) break;
    records.push(...page.entries());
    if (page.size < limit) break;
    startAfter = [...page.keys()].at(-1);
    if (!startAfter) break;
  }
  return records;
}

function nextCleanupAlarm(now = new Date()): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 15);
}

function retentionCutoff(now = new Date()): string {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - RETENTION_DAYS);
  return cutoff.toISOString().slice(0, 10);
}

/**
 * One strongly consistent Cloudflare Durable Object aggregates all reports. Its single key per
 * canonical signature deduplicates across tabs and riders, while each signature counts at most
 * once per UTC hour. No IP, stop, ETA, or per-device key is read or stored.
 */
export class RuntimeAmbiguityReportStore {
  constructor(
    private readonly state: DurableObjectState,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/report" && request.method === "POST") return this.accept(request);
    if (url.pathname === "/summary" && request.method === "GET") return this.summary(url);
    if (url.pathname === "/audit-run" && request.method === "POST") return this.acceptAuditRun(request);
    return json({ error: "not_found" }, 404);
  }

  private async ensureCleanupAlarm(): Promise<void> {
    try {
      const alarm = await this.state.storage.getAlarm();
      if (alarm === null || alarm <= this.now().getTime()) {
        await this.state.storage.setAlarm(nextCleanupAlarm(this.now()));
      }
    } catch {
      // A later intake retries scheduling; the persisted data remains valid.
    }
  }

  private async accept(request: Request): Promise<Response> {
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return json({ error: "json_required" }, 415);
    }
    const parsed = await readJsonLimited(request);
    if (!parsed.ok) return json({ error: "invalid_report" }, parsed.status);
    const report = normalizeRuntimeAmbiguityReport(parsed.value);
    if (!report) return json({ error: "invalid_report" }, 400);

    const key = await reportStorageKey(report);
    const { day, hour } = utcBuckets(this.now());
    const outcome = await this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get<StoredAggregate>(key);
      if (existing) {
        if (existing.lastSeenHour === hour) return "duplicate" as const;
        await transaction.put(key, {
          ...existing,
          lastSeenDay: day,
          lastSeenHour: hour,
          activeHourBuckets: Math.min(existing.activeHourBuckets + 1, Number.MAX_SAFE_INTEGER),
        });
        return "updated" as const;
      }

      const count = await transaction.get<number>(SIGNATURE_COUNT_KEY) ?? 0;
      if (count >= MAX_SIGNATURES) return "full" as const;
      const record: StoredAggregate = {
        report,
        firstSeenDay: day,
        lastSeenDay: day,
        activeHourBuckets: 1,
        lastSeenHour: hour,
      };
      await transaction.put(key, record);
      await transaction.put(SIGNATURE_COUNT_KEY, count + 1);
      return "inserted" as const;
    });

    if (outcome === "full") return json({ error: "report_store_full" }, 503);
    await this.ensureCleanupAlarm();
    return json({ accepted: true }, 202);
  }

  private async acceptAuditRun(request: Request): Promise<Response> {
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return json({ error: "json_required" }, 415);
    }
    const parsed = await readJsonLimited(request, MAX_AUDIT_BODY_BYTES);
    if (!parsed.ok) return json({ error: "invalid_audit_run" }, parsed.status);
    const run = normalizePatternAuditRun(parsed.value);
    if (!run) return json({ error: "invalid_audit_run" }, 400);

    const day = this.now().toISOString().slice(0, 10);
    const sources = [];
    try {
      for (const snapshot of run.sources) {
        if (!snapshot.complete) {
          sources.push({ source: snapshot.source, complete: false, eligible: [] });
          continue;
        }
        sources.push(await this.recordAuditSource(run.runId, day, snapshot));
      }
    } catch {
      return json({ error: "audit_store_unavailable" }, 503);
    }

    await this.ensureCleanupAlarm();
    const eligible = sources.flatMap((source) => source.eligible);
    return json({ runId: run.runId, observedDay: day, sources, eligible }, 202);
  }

  private async recordAuditSource(
    runId: string,
    day: string,
    snapshot: PatternAuditSourceSnapshot,
  ): Promise<{
    source: AuditSource;
    complete: true;
    duplicate: boolean;
    eligible: Array<PatternAuditFinding & { source: AuditSource; consecutiveRuns: number }>;
  }> {
    const dayKey = `${AUDIT_DAY_PREFIX}${snapshot.source}:${day}`;
    const latestKey = `${AUDIT_LATEST_PREFIX}${snapshot.source}`;
    const priorDay = previousUtcDay(day);
    return this.state.storage.transaction(async (transaction) => {
      const alreadyRecorded = await transaction.get<StoredAuditDay>(dayKey);
      if (alreadyRecorded) {
        return {
          source: snapshot.source,
          complete: true as const,
          duplicate: true,
          eligible: alreadyRecorded.eligible,
        };
      }

      const latest = await transaction.get<AuditLatestSnapshot>(latestKey);
      const consecutiveCalendarDay = latest?.day === priorDay;
      const currentFingerprints = new Set(snapshot.findings.map((finding) => finding.fingerprint));

      // A successful complete snapshot that no longer contains a prior finding breaks its streak.
      if (latest) {
        for (const oldFingerprint of latest.fingerprints) {
          if (!currentFingerprints.has(oldFingerprint)) {
            await transaction.delete(`${AUDIT_FINDING_PREFIX}${snapshot.source}:${oldFingerprint}`);
          }
        }
      }

      const eligible: Array<PatternAuditFinding & { source: AuditSource; consecutiveRuns: number }> = [];
      for (const finding of snapshot.findings) {
        const findingKey = `${AUDIT_FINDING_PREFIX}${snapshot.source}:${finding.fingerprint}`;
        const previous = await transaction.get<AuditStreak>(findingKey);
        const consecutiveRuns = consecutiveCalendarDay && previous?.lastSuccessDay === priorDay
          ? Math.min(previous.consecutiveRuns + 1, MAX_AUDIT_CONSECUTIVE_RUNS)
          : 1;
        await transaction.put(findingKey, {
          finding,
          consecutiveRuns,
          lastSuccessDay: day,
        } satisfies AuditStreak);
        if (consecutiveRuns >= 2) eligible.push({ ...finding, source: snapshot.source, consecutiveRuns });
      }

      await transaction.put(latestKey, {
        day,
        fingerprints: [...currentFingerprints].sort(),
      } satisfies AuditLatestSnapshot);
      await transaction.put(dayKey, { runId, day, eligible } satisfies StoredAuditDay);
      return { source: snapshot.source, complete: true as const, duplicate: false, eligible };
    });
  }

  async alarm(): Promise<void> {
    const cutoff = retentionCutoff(this.now());
    const entries = await listAggregateEntries(this.state.storage);
    for (const [key, record] of entries) {
      if (record.lastSeenDay >= cutoff) continue;
      await this.state.storage.transaction(async (transaction) => {
        const current = await transaction.get<StoredAggregate>(key);
        if (!current || current.lastSeenDay >= cutoff) return;
        await transaction.delete(key);
        const count = await transaction.get<number>(SIGNATURE_COUNT_KEY) ?? 0;
        await transaction.put(SIGNATURE_COUNT_KEY, Math.max(0, count - 1));
      });
    }

    const auditDays = await this.state.storage.list<StoredAuditDay>({ prefix: AUDIT_DAY_PREFIX, limit: 1_000 });
    for (const [key, record] of auditDays) {
      if (record.day < cutoff) await this.state.storage.delete(key);
    }
    const auditLatest = await this.state.storage.list<AuditLatestSnapshot>({ prefix: AUDIT_LATEST_PREFIX, limit: AUDIT_SOURCES.length });
    for (const [key, record] of auditLatest) {
      if (record.day < cutoff) await this.state.storage.delete(key);
    }
    const auditFindings = await this.state.storage.list<AuditStreak>({ prefix: AUDIT_FINDING_PREFIX, limit: AUDIT_SOURCES.length * MAX_AUDIT_FINDINGS_PER_SOURCE });
    for (const [key, record] of auditFindings) {
      if (record.lastSuccessDay < cutoff) await this.state.storage.delete(key);
    }

    const remainingReports = await this.state.storage.get<number>(SIGNATURE_COUNT_KEY) ?? 0;
    const remainingAuditDays = await this.state.storage.list<StoredAuditDay>({ prefix: AUDIT_DAY_PREFIX, limit: 1 });
    if (remainingReports > 0 || remainingAuditDays.size > 0) {
      await this.state.storage.setAlarm(nextCleanupAlarm(this.now()));
    } else {
      await this.state.storage.deleteAlarm();
    }
  }

  private async summary(url: URL): Promise<Response> {
    const rawLimit = Number(url.searchParams.get("limit") ?? "25");
    const rawOffset = Number(url.searchParams.get("offset") ?? "0");
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > MAX_ADMIN_ENTRIES) {
      return json({ error: "invalid_limit" }, 400);
    }
    if (!Number.isInteger(rawOffset) || rawOffset < 0 || rawOffset >= MAX_SIGNATURES) {
      return json({ error: "invalid_offset" }, 400);
    }

    const records = (await listAggregateEntries(this.state.storage)).map(([, record]) => record);
    const grouped = new Map<string, { signatures: number; signatureHourBuckets: number }>();
    let signatureHourBuckets = 0;
    for (const record of records) {
      signatureHourBuckets += record.activeHourBuckets;
      const group = grouped.get(record.report.operator) ?? { signatures: 0, signatureHourBuckets: 0 };
      group.signatures += 1;
      group.signatureHourBuckets += record.activeHourBuckets;
      grouped.set(record.report.operator, group);
    }
    const sorted = records.map((record) => ({
      ...record.report,
      firstSeenDay: record.firstSeenDay,
      lastSeenDay: record.lastSeenDay,
      activeHourBuckets: record.activeHourBuckets,
    })).sort((a, b) =>
      b.activeHourBuckets - a.activeHourBuckets ||
      b.lastSeenDay.localeCompare(a.lastSeenDay) ||
      a.operator.localeCompare(b.operator) ||
      a.route.localeCompare(b.route),
    );

    return json({
      uniqueSignatures: records.length,
      signatureHourBuckets,
      byOperator: Object.fromEntries([...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))),
      entries: sorted.slice(rawOffset, rawOffset + rawLimit),
    }, 200);
  }
}
