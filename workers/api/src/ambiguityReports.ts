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

const STORE_NAME = "runtime-ambiguity-report-store-v1";
const REPORT_PREFIX = "report:";
const SIGNATURE_COUNT_KEY = "meta:signature-count";
const MAX_BODY_BYTES = 8 * 1024;
const MAX_SIGNATURES = 10_000;
const LIST_PAGE_SIZE = 1_000;
const MAX_ADMIN_ENTRIES = 100;
const RETENTION_DAYS = 90;

function json(body:unknown,status:number,extra:HeadersInit={}):Response {
  return new Response(JSON.stringify(body),{
    status,
    headers:{
      "content-type":"application/json; charset=utf-8",
      "cache-control":"no-store",
      ...extra,
    },
  });
}

type ParsedBody = {ok:true; value:unknown}|{ok:false; status:400|413};

/** Read a small JSON request with a streaming byte limit, including chunked requests. */
async function readJsonLimited(request:Request):Promise<ParsedBody> {
  const declared = request.headers.get("content-length");
  if (declared!==null) {
    if (!/^\d+$/.test(declared)) return {ok:false,status:400};
    if (Number(declared)>MAX_BODY_BYTES) return {ok:false,status:413};
  }
  if (!request.body) return {ok:false,status:400};

  const reader = request.body.getReader();
  const chunks:Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size>MAX_BODY_BYTES) {
        await reader.cancel();
        return {ok:false,status:413};
      }
      chunks.push(value);
    }
  } catch {
    return {ok:false,status:400};
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk,offset);
    offset += chunk.byteLength;
  }
  try {
    return {ok:true,value:JSON.parse(new TextDecoder().decode(bytes)) as unknown};
  } catch {
    return {ok:false,status:400};
  }
}

function sameOrigin(request:Request):boolean {
  return request.headers.get("origin")===new URL(request.url).origin;
}

function authorized(request:Request,token:string|undefined):boolean {
  if (!token || token.length<32) return false;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${token}`;
  let mismatch = supplied.length ^ expected.length;
  const length = Math.max(supplied.length,expected.length);
  for (let index=0;index<length;index++) {
    mismatch |= (supplied.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  }
  return mismatch===0;
}

function storeStub(env:AmbiguityReportBindings):DurableObjectStub|null {
  const namespace = env.AMBIGUITY_REPORTS;
  return namespace
    ? namespace.get(namespace.idFromName(STORE_NAME))
    : null;
}

/** Same-origin public intake. The region gate is applied by the Worker before this handler. */
export async function handleAmbiguityReport(
  request:Request,
  env:AmbiguityReportBindings,
):Promise<Response> {
  if (request.method!=="POST") return json({error:"method_not_allowed"},405,{allow:"POST"});
  if (!sameOrigin(request)) return json({error:"origin_not_allowed"},403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json") {
    return json({error:"json_required"},415);
  }

  const parsed = await readJsonLimited(request);
  if (!parsed.ok) return json({error:parsed.status===413 ? "payload_too_large" : "invalid_json"},parsed.status);
  const report = normalizeRuntimeAmbiguityReport(parsed.value);
  if (!report) return json({error:"invalid_report"},400);

  const stub = storeStub(env);
  if (!stub) return json({error:"report_store_unavailable"},503);
  try {
    const stored = await stub.fetch(new Request("https://ambiguity-report.internal/report",{
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify(report),
    }));
    if (!stored.ok) return json({error:stored.status===503 ? "report_store_full" : "report_store_unavailable"},503);
    return json({accepted:true},202);
  } catch {
    return json({error:"report_store_unavailable"},503);
  }
}

/** Secret-protected aggregate review endpoint. It does not expose request-level events. */
export async function handleAmbiguityReportSummary(
  request:Request,
  env:AmbiguityReportBindings,
):Promise<Response> {
  if (request.method!=="GET") return json({error:"method_not_allowed"},405,{allow:"GET"});
  if (!authorized(request,env.AMBIGUITY_REPORT_ADMIN_TOKEN)) return json({error:"not_found"},404);
  const origin = request.headers.get("origin");
  if (origin!==null && origin!==new URL(request.url).origin) return json({error:"origin_not_allowed"},403);

  const rawLimit = new URL(request.url).searchParams.get("limit");
  const limit = rawLimit===null ? 25 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit<1 || limit>MAX_ADMIN_ENTRIES) {
    return json({error:"invalid_limit",max:MAX_ADMIN_ENTRIES},400);
  }

  const stub = storeStub(env);
  if (!stub) return json({error:"report_store_unavailable"},503);
  try {
    return await stub.fetch(new Request(`https://ambiguity-report.internal/summary?limit=${limit}`,{
      method:"GET",
      headers:{accept:"application/json"},
    }));
  } catch {
    return json({error:"report_store_unavailable"},503);
  }
}

async function reportStorageKey(report:RuntimeAmbiguityReport):Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(report));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  const hex = [...digest].map(byte=>byte.toString(16).padStart(2,"0")).join("");
  return `${REPORT_PREFIX}${hex}`;
}

function utcBuckets(now=new Date()):{day:string;hour:string} {
  const iso = now.toISOString();
  return {day:iso.slice(0,10),hour:iso.slice(0,13)};
}

async function listAggregateEntries(storage:DurableObjectStorage):Promise<Array<[string,StoredAggregate]>> {
  const records:Array<[string,StoredAggregate]> = [];
  let startAfter:string|undefined;
  while (records.length<MAX_SIGNATURES) {
    const remaining = MAX_SIGNATURES-records.length;
    const limit = Math.min(LIST_PAGE_SIZE,remaining);
    const page = await storage.list<StoredAggregate>({
      prefix:REPORT_PREFIX,
      limit,
      ...(startAfter ? {startAfter} : {}),
    });
    if (!page.size) break;
    records.push(...page.entries());
    if (page.size<limit) break;
    startAfter = [...page.keys()].at(-1);
    if (!startAfter) break;
  }
  return records;
}

function nextCleanupAlarm(now=new Date()):number {
  return Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1,0,15);
}

function retentionCutoff(now=new Date()):string {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate()-RETENTION_DAYS);
  return cutoff.toISOString().slice(0,10);
}

/**
 * One strongly consistent Cloudflare Durable Object aggregates all reports. Its single key per
 * canonical signature deduplicates across tabs and riders, while each signature counts at most
 * once per UTC hour. No IP, stop, ETA, or per-device key is read or stored.
 */
export class RuntimeAmbiguityReportStore {
  constructor(private readonly state:DurableObjectState) {}

  async fetch(request:Request):Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname==="/report" && request.method==="POST") return this.accept(request);
    if (url.pathname==="/summary" && request.method==="GET") return this.summary(url);
    return json({error:"not_found"},404);
  }

  private async accept(request:Request):Promise<Response> {
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json") {
      return json({error:"json_required"},415);
    }
    const parsed = await readJsonLimited(request);
    if (!parsed.ok) return json({error:"invalid_report"},parsed.status);
    const report = normalizeRuntimeAmbiguityReport(parsed.value);
    if (!report) return json({error:"invalid_report"},400);

    const key = await reportStorageKey(report);
    const {day,hour} = utcBuckets();
    const outcome = await this.state.storage.transaction(async transaction=>{
      const existing = await transaction.get<StoredAggregate>(key);
      if (existing) {
        if (existing.lastSeenHour===hour) return "duplicate" as const;
        await transaction.put(key,{
          ...existing,
          lastSeenDay:day,
          lastSeenHour:hour,
          activeHourBuckets:Math.min(existing.activeHourBuckets+1,Number.MAX_SAFE_INTEGER),
        });
        return "updated" as const;
      }

      const count = await transaction.get<number>(SIGNATURE_COUNT_KEY) ?? 0;
      if (count>=MAX_SIGNATURES) return "full" as const;
      const record:StoredAggregate = {
        report,
        firstSeenDay:day,
        lastSeenDay:day,
        activeHourBuckets:1,
        lastSeenHour:hour,
      };
      await transaction.put(key,record);
      await transaction.put(SIGNATURE_COUNT_KEY,count+1);
      return "inserted" as const;
    });

    if (outcome==="full") return json({error:"report_store_full"},503);
    try {
      const alarm = await this.state.storage.getAlarm();
      if (alarm===null || alarm<=Date.now()) {
        await this.state.storage.setAlarm(nextCleanupAlarm());
      }
    } catch {
      // A later intake retries scheduling; the persisted report remains valid.
    }
    return json({accepted:true},202);
  }

  async alarm():Promise<void> {
    const cutoff = retentionCutoff();
    const entries = await listAggregateEntries(this.state.storage);
    for (const [key,record] of entries) {
      if (record.lastSeenDay>=cutoff) continue;
      await this.state.storage.transaction(async transaction=>{
        const current = await transaction.get<StoredAggregate>(key);
        if (!current || current.lastSeenDay>=cutoff) return;
        await transaction.delete(key);
        const count = await transaction.get<number>(SIGNATURE_COUNT_KEY) ?? 0;
        await transaction.put(SIGNATURE_COUNT_KEY,Math.max(0,count-1));
      });
    }
    const remaining = await this.state.storage.get<number>(SIGNATURE_COUNT_KEY) ?? 0;
    if (remaining>0) await this.state.storage.setAlarm(nextCleanupAlarm());
    else await this.state.storage.deleteAlarm();
  }

  private async summary(url:URL):Promise<Response> {
    const rawLimit = Number(url.searchParams.get("limit") ?? "25");
    if (!Number.isInteger(rawLimit) || rawLimit<1 || rawLimit>MAX_ADMIN_ENTRIES) {
      return json({error:"invalid_limit"},400);
    }
    const records = (await listAggregateEntries(this.state.storage)).map(([,record])=>record);
    const grouped = new Map<string,{signatures:number;signatureHourBuckets:number}>();
    let signatureHourBuckets = 0;
    for (const record of records) {
      signatureHourBuckets += record.activeHourBuckets;
      const group = grouped.get(record.report.operator) ?? {signatures:0,signatureHourBuckets:0};
      group.signatures += 1;
      group.signatureHourBuckets += record.activeHourBuckets;
      grouped.set(record.report.operator,group);
    }
    const entries = records.map(record=>({
      ...record.report,
      firstSeenDay:record.firstSeenDay,
      lastSeenDay:record.lastSeenDay,
      activeHourBuckets:record.activeHourBuckets,
    })).sort((a,b)=>
      b.activeHourBuckets-a.activeHourBuckets ||
      b.lastSeenDay.localeCompare(a.lastSeenDay) ||
      a.operator.localeCompare(b.operator) ||
      a.route.localeCompare(b.route),
    ).slice(0,rawLimit);

    return json({
      uniqueSignatures:records.length,
      signatureHourBuckets,
      byOperator:Object.fromEntries([...grouped.entries()].sort(([a],[b])=>a.localeCompare(b))),
      entries,
    },200);
  }
}
