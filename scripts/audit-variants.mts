#!/usr/bin/env node
/**
 * Audit the special departure variants.
 *
 * KMB publishes some route numbers under more than one `service_type`: 1 is the ordinary
 * service, 2–9 are short-workings, racecourse specials, airport overnight variants and the
 * like, each with its own terminus and stop sequence. The app can only offer a variant if
 * the generated catalogue carries it, and it can only label it if the rows survive the
 * build's de-duplication — both of which have silently dropped rows before.
 *
 *   node_modules/.bin/tsx scripts/audit-variants.mts            # catalogue vs live API
 *   node_modules/.bin/tsx scripts/audit-variants.mts --stops    # also probe stop sequences
 *
 * Writes docs/variant-audit.md, and exits non-zero if the catalogue is missing any variant
 * the operator publishes.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { variantChoices, isSpecialVariant, variantLabel, type RouteEntry } from "../packages/core/src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGUE = join(ROOT, "data", "routes.index.json");
const REPORT = join(ROOT, "docs", "variant-audit.md");
const KMB_ROUTES = "https://data.etabus.gov.hk/v1/transport/kmb/route/";
const KMB_ROUTE_STOP = "https://data.etabus.gov.hk/v1/transport/kmb/route-stop";

const argv = process.argv.slice(2);
const probeStops = argv.includes("--stops");
const optionValue = (name: string): string | null => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] ?? null : null;
};
const findingsOut = optionValue("--findings-json");
const reportOut = optionValue("--report");

interface RawRoute {
  o: string;
  code: string;
  dir: "O" | "I";
  st?: number;
  rid?: number;
  rseq?: number;
  orig: [string, string, string];
  dest: [string, string, string];
}

interface ApiRoute {
  route: string;
  bound: "O" | "I";
  service_type: string;
  orig_en: string;
  dest_en: string;
}

const names = (en: string): { en: string; tc: string; sc: null } => ({ en, tc: en, sc: null });

function toEntry(raw: RawRoute): RouteEntry {
  return {
    operator: raw.o as RouteEntry["operator"],
    code: raw.code,
    direction: raw.dir,
    origin: { en: raw.orig[0], tc: raw.orig[1], sc: raw.orig[2] || null },
    destination: { en: raw.dest[0], tc: raw.dest[1], sc: raw.dest[2] || null },
    serviceType: raw.st,
    routeSeq: raw.rseq,
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { "user-agent": "hkbus-eta-widget/0.1" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return (await res.json()) as T;
}

const catalogue: RawRoute[] = JSON.parse(readFileSync(CATALOGUE, "utf8")).routes;
const apiPayload = await fetchJson<{ data?: unknown }>(KMB_ROUTES);
const rawApi = apiPayload.data;
const isApiRoute = (value: unknown): value is ApiRoute => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const row = value as Partial<ApiRoute>;
  return typeof row.route === "string" && /^[A-Za-z0-9][A-Za-z0-9._+/-]{0,31}$/.test(row.route) &&
    (row.bound === "O" || row.bound === "I") &&
    typeof row.service_type === "string" && /^[1-9][0-9]?$/.test(row.service_type) &&
    typeof row.orig_en === "string" && typeof row.dest_en === "string";
};
if (!Array.isArray(rawApi) || rawApi.length === 0 || !rawApi.every(isApiRoute)) {
  throw new Error("KMB route-list endpoint returned an empty or invalid data array");
}
const api = rawApi;

const key = (code: string, dir: string, st: number) => `${code}|${dir}|${st}`;

/* --- what the operator publishes vs what the app ships ---------------------- */

const published = new Map<string, { code: string; dir: string; st: number; dest: string }>();
for (const row of api) {
  const st = Number(row.service_type) || 1;
  published.set(key(row.route, row.bound, st), {
    code: row.route,
    dir: row.bound,
    st,
    dest: row.dest_en,
  });
}

const shipped = new Set<string>();
for (const row of catalogue) {
  if (row.o !== "KMB") continue;
  shipped.add(key(row.code, row.dir, row.st ?? 1));
}

const missing = [...published.entries()].filter(([k]) => !shipped.has(k)).map(([, v]) => v);
const extra = [...shipped].filter((k) => !published.has(k));

/* --- the variant inventory -------------------------------------------------- */

const entries = catalogue.map(toEntry);
const byCode = new Map<string, RouteEntry[]>();
for (const entry of entries) {
  if (entry.operator !== "KMB") continue;
  const list = byCode.get(entry.code) ?? [];
  list.push(entry);
  byCode.set(entry.code, list);
}

const variantLines = [...byCode.entries()]
  .filter(([, list]) => new Set(list.map((e) => e.serviceType ?? 1)).size > 1)
  .sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));

/** Does the app actually reach each variant — toggle present, and one switch per type? */
const unreachable = variantLines.filter(([, list]) => {
  const choices = variantChoices(entries, list[0]!);
  return new Set(list.map((e) => e.serviceType ?? 1)).size !== choices.length;
});

const fingerprint = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const findings = [
  ...missing.map((item) => ({
    fingerprint: fingerprint({
      source: "kmb-variants",
      kind: "missing-published-service-type",
      code: item.code,
      direction: item.dir,
      serviceType: item.st,
    }),
    title: `KMB ${item.code} ${item.dir} published service type ${item.st} is missing from the catalogue`,
    summary: `The live KMB route list publishes service type ${item.st} for route ${item.code} ${item.dir === "O" ? "outbound" : "inbound"}, but the shipped catalogue has no matching row. Published terminus: ${item.dest.slice(0, 160)}.`,
  })),
  ...unreachable.map(([code, list]) => {
    const serviceTypes = [...new Set(list.map((entry) => entry.serviceType ?? 1))].sort((a, b) => a - b);
    const choices = variantChoices(entries, list[0]!);
    return {
      fingerprint: fingerprint({ source: "kmb-variants", kind: "unreachable-variant-choice", code, serviceTypes }),
      title: `KMB ${code} service-type variant choices are unreachable in the app`,
      summary: `The catalogue has ${serviceTypes.length} service types (${serviceTypes.join(", ")}) for KMB ${code}, but the app builds ${choices.length} variant choices.`,
    };
  }),
];

/* --- optional: can the operator show each variant's stops? ------------------ */

const noStopList: string[] = [];
if (probeStops) {
  for (const [code, list] of variantLines) {
    for (const entry of list) {
      if (!isSpecialVariant(entry)) continue;
      const url = `${KMB_ROUTE_STOP}/${code}/${entry.direction === "O" ? "outbound" : "inbound"}/${entry.serviceType}`;
      try {
        const body = await fetchJson<{ data: unknown[] }>(url);
        if ((body.data ?? []).length === 0) noStopList.push(`${code} ${entry.direction} st${entry.serviceType}`);
      } catch {
        noStopList.push(`${code} ${entry.direction} st${entry.serviceType} (error)`);
      }
    }
  }
}

/* --- report ---------------------------------------------------------------- */

const specialCount = entries.filter((e) => e.operator === "KMB" && isSpecialVariant(e)).length;
const lines: string[] = [];
lines.push("| Route | Direction | Variants | Terminus |");
lines.push("| --- | --- | --- | --- |");
for (const [code, list] of variantLines) {
  for (const direction of ["O", "I"] as const) {
    const dirEntries = list.filter((e) => e.direction === direction);
    if (dirEntries.length === 0) continue;
    const variants = dirEntries
      .map((e) => (isSpecialVariant(e) ? `${variantLabel(e)} (st${e.serviceType})` : "Standard"))
      .join(", ");
    lines.push(
      `| ${code} | ${direction === "O" ? "Outbound" : "Inbound"} | ${variants} | ${dirEntries[0]!.destination.en} |`,
    );
  }
}

const body = `# Special departure variants — audit

Generated by \`node_modules/.bin/tsx scripts/audit-variants.mts\` on ${new Date().toISOString().slice(0, 10)}.

* Route catalogue: \`data/routes.index.json\` (${catalogue.length} entries, ${catalogue.filter((r) => r.o === "KMB").length} KMB).
* KMB route list: ${api.length} rows, ${new Set(api.map((r) => r.route)).size} codes.
* KMB service types shipped: ${[...new Set(entries.filter((e) => e.operator === "KMB").map((e) => e.serviceType ?? 1))].sort((a, b) => a - b).join(", ")}.
* Codes with more than one service type: **${variantLines.length}**.
* Special (\`service_type ≠ 1\`) catalogue rows: **${specialCount}**.
* Missing from the catalogue: **${missing.length}**; unexpected rows: **${extra.length}**.
* Variant lines whose switches the app cannot build: **${unreachable.length}**.
${probeStops ? `* Variants whose stop sequence the operator does not publish: **${noStopList.length}** (they open with an explanatory message rather than an empty list).` : ""}

${missing.length > 0 ? `## Missing\n\n\`\`\`\n${missing.map((m) => `${m.code} ${m.dir} st${m.st} → ${m.dest}`).join("\n")}\n\`\`\`\n` : ""}
${probeStops && noStopList.length > 0 ? `## No published stop sequence\n\n${noStopList.map((s) => `* ${s}`).join("\n")}\n` : ""}
## Every variant line

${lines.join("\n")}
`;

const reportPath = reportOut ?? REPORT;
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, body);

if (findingsOut) {
  mkdirSync(dirname(findingsOut), { recursive: true });
  writeFileSync(findingsOut, `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    livePublishedEntries: api.length,
    kmbCatalogueEntries: catalogue.filter((row) => row.o === "KMB").length,
    missingPublishedServiceTypes: missing.length,
    unreachableVariantChoices: unreachable.length,
    findings,
  }, null, 2)}\n`);
}

console.log(`catalogue ${catalogue.length} entries, ${specialCount} special KMB rows`);
console.log(`variant lines ${variantLines.length}, unreachable ${unreachable.length}`);
console.log(`missing ${missing.length}, extra ${extra.length}`);
if (probeStops) console.log(`variants without a stop list: ${noStopList.length}`);
console.log(`report -> ${reportPath}`);
if (missing.length > 0 || unreachable.length > 0) process.exitCode = 1;
