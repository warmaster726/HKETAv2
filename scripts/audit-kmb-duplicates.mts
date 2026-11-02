#!/usr/bin/env node
/**
 * How many KMB "special" variants are actually the ordinary service?
 *
 * The KMB route list publishes a route number under more than one `service_type`: 1 is the
 * ordinary all-day service, 2–9 are short-workings, racecourse specials and the like. Some
 * of those rows are *not a different service at all* — the operator lists the same stop
 * sequence, and the ETA feed then shows the same buses twice, once under each type.
 *
 * 5C at Tsim Sha Tsui Star Ferry is the case that started this: `service_type` 1 and 2 both
 * list the 20:00 / 20:15 / 20:30 departures, so the stop screen shows one bus twice.
 *
 * This measures how often the published stop sequences are identical, so the fix can be
 * aimed at what is really there and not at a guess.
 *
 *   node_modules/.bin/tsx scripts/audit-kmb-duplicates.mts
 *   node_modules/.bin/tsx scripts/audit-kmb-duplicates.mts --refresh   # ignore the cache
 *
 * Writes docs/kmb-duplicates.md and .cache/kmb-duplicates.json (the build reads the same
 * answers, see scripts/build-stop-index.mjs).
 */
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGUE = join(ROOT, "data", "routes.index.json");
const CACHE = join(ROOT, ".cache", "kmb-duplicates.json");
const REPORT = join(ROOT, "docs", "kmb-duplicates.md");
const BASE = "https://data.etabus.gov.hk/v1/transport/kmb/route-stop";
const refresh = process.argv.includes("--refresh");

interface Row {
  o: string;
  code: string;
  dir: "O" | "I";
  st?: number;
  orig: [string, string, string];
  dest: [string, string, string];
}

const catalogue = (JSON.parse(readFileSync(CATALOGUE, "utf8")) as { routes: Row[] }).routes;

/** code|dir|st -> ordered stop ids */
const cached: Record<string, string[]> = existsSync(CACHE) && !refresh
  ? JSON.parse(readFileSync(CACHE, "utf8"))
  : {};

let fetched = 0;
const saveCache = () => writeFileSync(CACHE, JSON.stringify(cached));

async function sequence(code: string, dir: "O" | "I", st: number): Promise<string[]> {
  const key = `${code}|${dir}|${st}`;
  const hit = cached[key];
  if (hit) return hit;
  const url = `${BASE}/${encodeURIComponent(code)}/${dir === "O" ? "outbound" : "inbound"}/${st}`;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const body = (await res.json()) as { data: Array<{ stop: string; seq: string }> };
        const ids = (body.data ?? []).slice().sort((a, b) => Number(a.seq) - Number(b.seq)).map((r) => r.stop);
        cached[key] = ids;
        if (++fetched % 50 === 0) saveCache();
        return ids;
      }
      if (res.status !== 429 && res.status < 500) {
        cached[key] = [];
        return [];
      }
    } catch {
      // A dropped socket is a retry, not an answer: leave the key uncached so a re-run asks
      // again rather than recording "the operator publishes nothing".
    }
    await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
  }
  return [];
}

const kmb = catalogue.filter((r) => r.o === "KMB");
const groups = new Map<string, Row[]>();
for (const row of kmb) {
  const key = `${row.code}|${row.dir}`;
  groups.set(key, [...(groups.get(key) ?? []), row]);
}

interface Verdict {
  code: string;
  dir: "O" | "I";
  standardStops: number;
  variants: Array<{ st: number; stops: number; verdict: string; shared: number }>;
}

const verdicts: Verdict[] = [];
const multi = [...groups.entries()].filter(([, rows]) => new Set(rows.map((r) => r.st ?? 1)).size > 1);

for (const [key, rows] of multi) {
  const [code, dir] = key.split("|") as [string, "O" | "I"];
  const order = [...new Set(rows.map((r) => r.st ?? 1))].sort((a, b) => a - b);
  const sequences = new Map<number, string[]>();
  for (const st of order) sequences.set(st, await sequence(code, dir, st));
  const standard = sequences.get(1) ?? [];
  const variants = order
    .filter((st) => st !== 1)
    .map((st) => {
      const seq = sequences.get(st) ?? [];
      const shared = seq.filter((id) => standard.includes(id)).length;
      let verdict: string;
      if (seq.length === 0) verdict = "not published";
      else if (seq.length === standard.length && seq.every((id, i) => id === standard[i])) verdict = "identical";
      else if (seq.length === standard.length) verdict = "same length, different stops";
      else if (shared === seq.length) verdict = "subset of standard";
      else verdict = "different";
      return { st, stops: seq.length, verdict, shared };
    });
  verdicts.push({ code, dir, standardStops: standard.length, variants });
  if (verdicts.length % 40 === 0) {
    console.log(`  ${verdicts.length}/${multi.length} lines`);
    saveCache();
  }
  await new Promise((r) => setTimeout(r, 60));
}

mkdirSync(dirname(CACHE), { recursive: true });
saveCache();
writeFileSync(join(ROOT, "data", "kmb-duplicates.json"), JSON.stringify(
  verdicts.map((v) => ({ code: v.code, dir: v.dir, variants: v.variants.filter((x) => x.verdict === "identical") })),
));

const all = verdicts.flatMap((v) => v.variants);
const tally = all.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v.verdict]: (acc[v.verdict] ?? 0) + 1 }), {});
const identicalLines = verdicts.filter((v) => v.variants.some((x) => x.verdict === "identical"));

/* ---- phase 2: are the departures identical? ------------------------------- */

const ETA_BASE = "https://data.etabus.gov.hk/v1/transport/kmb/route-eta";
const ETA_CACHE = join(ROOT, ".cache", "kmb-duplicates-eta.json");
const etaCache: Record<string, Record<string, string[]>> =
  existsSync(ETA_CACHE) && !refresh ? JSON.parse(readFileSync(ETA_CACHE, "utf8")) : {};
const saveEta = () => writeFileSync(ETA_CACHE, JSON.stringify(etaCache));

/**
 * `route-eta/{code}/{service_type}` for every stop and both directions at once, keyed
 * `dir|seq` -> the times published there. Two service types that list the same times at the
 * same stop are listing the same buses.
 */
async function departures(code: string, st: number): Promise<Record<string, string[]> | null> {
  const key = `${code}|${st}`;
  if (etaCache[key]) return etaCache[key]!;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const res = await fetch(`${ETA_BASE}/${encodeURIComponent(code)}/${st}`);
      if (res.ok) {
        const body = (await res.json()) as { data: Array<{ dir: string; seq: string; eta: string | null; eta_seq: number }> };
        const out: Record<string, string[]> = {};
        for (const row of body.data ?? []) {
          const k = `${row.dir}|${row.seq}`;
          (out[k] ??= []).push(`${row.eta ?? "-"}#${row.eta_seq}`);
        }
        for (const k of Object.keys(out)) out[k]!.sort();
        etaCache[key] = out;
        if (++etaFetched % 30 === 0) saveEta();
        return out;
      }
      if (res.status !== 429 && res.status < 500) return null;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
  }
  return null;
}
let etaFetched = 0;

interface EtaVerdict {
  code: string;
  st: number;
  sameStops: number;
  differentStops: number;
  onlySpecial: number;
  examples: string[];
}

const etaVerdicts: EtaVerdict[] = [];
for (const [key, rows] of multi) {
  const [code] = key.split("|") as [string, "O" | "I"];
  const order = [...new Set(rows.map((r) => r.st ?? 1))].sort((a, b) => a - b);
  if (!order.includes(1)) continue;
  const standard = await departures(code, 1);
  if (!standard) continue;
  for (const st of order.filter((x) => x !== 1)) {
    const special = await departures(code, st);
    if (!special) continue;
    let sameStops = 0;
    let differentStops = 0;
    let onlySpecial = 0;
    const examples: string[] = [];
    for (const [k, times] of Object.entries(special)) {
      const other = standard[k];
      if (!other) {
        onlySpecial += 1;
        continue;
      }
      if (times.join(",") === other.join(",")) {
        sameStops += 1;
        if (examples.length < 3) examples.push(`${k}:${times.join("/")}`);
      } else {
        differentStops += 1;
      }
    }
    etaVerdicts.push({ code, st, sameStops, differentStops, onlySpecial, examples });
  }
  if (etaVerdicts.length % 40 === 0) {
    console.log(`  eta ${etaVerdicts.length} variants probed`);
    saveEta();
  }
  await new Promise((r) => setTimeout(r, 40));
}
saveEta();

const etaTally = {
  allSame: etaVerdicts.filter((v) => v.differentStops === 0 && v.sameStops > 0).length,
  someSame: etaVerdicts.filter((v) => v.differentStops > 0 && v.sameStops > 0).length,
  noneSame: etaVerdicts.filter((v) => v.sameStops === 0).length,
};

const lines: string[] = [];
lines.push("| Route | Dir | Standard stops | Variant | Stops | Shared | Verdict |");
lines.push("| --- | --- | --- | --- | --- | --- | --- |");
for (const v of verdicts) {
  for (const x of v.variants) {
    lines.push(`| ${v.code} | ${v.dir} | ${v.standardStops} | st${x.st} | ${x.stops} | ${x.shared} | ${x.verdict} |`);
  }
}

writeFileSync(
  REPORT,
  `# KMB variants that are the ordinary service — audit

Generated by \`node_modules/.bin/tsx scripts/audit-kmb-duplicates.mts\` on ${new Date().toISOString().slice(0, 10)}.

* Route numbers split across several \`service_type\`s: **${multi.length}** code+direction lines.
* Special variants published for them: **${all.length}**.
${Object.entries(tally).map(([k, n]) => `* ${k}: **${n}**`).join("\n")}
* Lines where a special variant publishes the *same stop sequence in the same order*: **${identicalLines.length}** (${identicalLines.map((v) => `${v.code} ${v.dir}`).join(", ") || "none"}).

## Departures at a stop (live snapshot)

\`route-eta/{code}/{service_type}\` publishes every stop and both directions, so the two
service types can be compared stop by stop on the same tick.

* Special variants that publish **the same departures at every shared stop**: **${etaTally.allSame}**.
* … at **some** shared stops (the rest differ): **${etaTally.someSame}**.
* … at **no** shared stop: **${etaTally.noneSame}**.

Where the lists are identical the operator is showing one bus under two types, and the app
was drawing it twice. Where they differ, the special departure is a real separate journey
and keeps its row.

| Route | Variant | Stops identical | Stops different | Stops only in the special |
| --- | --- | --- | --- | --- |
${etaVerdicts
  .slice()
  .sort((a, b) => b.sameStops - a.sameStops)
  .map((v) => `| ${v.code} | st${v.st} | ${v.sameStops} | ${v.differentStops} | ${v.onlySpecial} |`)
  .join("\n")}

An identical sequence means the operator is not describing a different journey, and the ETA
feed then lists the same buses under both types — which is why 5C showed one bus twice.

## Every special variant

${lines.join("\n")}
`,
);

console.log(`lines ${multi.length}, special variants ${all.length}`);
console.log(Object.entries(tally).map(([k, n]) => `${k}=${n}`).join(" "));
console.log(`identical lines ${identicalLines.length}: ${identicalLines.map((v) => v.code + v.dir).join(",")}`);
console.log(`eta: all-same ${etaTally.allSame}, some-same ${etaTally.someSame}, none-same ${etaTally.noneSame}`);
console.log(`report -> ${REPORT}`);
