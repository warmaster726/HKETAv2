import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JOINT_ROUTES } from "../packages/core/src/data/jointRoutes.js";
import {
  agreementBetween,
  jointLedger,
  type JointJourney,
  type JointRealisation,
  type LocalizedNames,
  type Operator,
  type StopPosition,
} from "../packages/core/src/index.js";

const ROOT = process.cwd();
const names = (t: [string, string, string] | undefined): LocalizedNames => ({
  en: t?.[0] ?? "",
  tc: t?.[1] ?? "",
  sc: t?.[2] || null,
});
const rows = (JSON.parse(readFileSync(join(ROOT, "data/routes.index.json"), "utf8")).routes as Array<{
  o: Operator; code: string; dir: "O" | "I"; orig: [string, string, string]; dest: [string, string, string];
  st?: number; v?: number; stops?: string[];
}>).filter((r) => r.o === "KMB" || r.o === "LWB" || r.o === "CTB");
const stopDirectory = new Map<string, StopPosition>();
for (const s of JSON.parse(readFileSync(join(ROOT, "data/stops.index.json"), "utf8")).stops as Array<{
  o: Operator; id: string; n: [string, string, string]; lat: number; lng: number;
}>) stopDirectory.set(`${s.o}:${s.id}`, { lat: s.lat, lng: s.lng, name: names(s.n) });
const stopAt = (o: Operator, id: string) => stopDirectory.get(`${o}:${id}`);

const CACHE = join(ROOT, ".cache", "joint-stops");
const seq = (route: string, dir: "O" | "I", st: number): string[] => {
  const file = join(CACHE, `kmb-${route}-${dir}-${st}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as string[]) : [];
};

function journeysOf(code: string): JointJourney[] {
  const out: JointJourney[] = [];
  for (const row of rows) {
    if (row.code.toUpperCase() !== code) continue;
    out.push(
      row.o === "CTB"
        ? { operator: "CTB", code, direction: row.dir, variant: row.v, origin: names(row.orig), destination: names(row.dest), stops: row.stops ?? [] }
        : { operator: row.o, code, direction: row.dir, serviceType: row.st ?? 1, origin: names(row.orig), destination: names(row.dest), stops: seq(code, row.dir, row.st ?? 1) },
    );
  }
  return out;
}

const isSpecial = (r: JointRealisation) =>
  r.operator === "CTB" ? r.variant !== undefined : (r.serviceType ?? 1) !== 1;
const label = (r: JointRealisation) =>
  `${r.key}  ${r.origin.en} → ${r.destination.en}`;

let pairs = 0;
for (const code of [...JOINT_ROUTES].sort()) {
  const journeys = journeysOf(code);
  if (journeys.length === 0) continue;
  const ledger = jointLedger(journeys, { stopAt });
  const entryOf = new Map<string, string>();
  for (const entry of ledger.entries) for (const real of entry.realisations) entryOf.set(real.key, entry.id);
  const all = ledger.entries.flatMap((entry) => entry.realisations.map((real) => ({ entry, real })));
  const specials = all.filter(({ real }) => isSpecial(real));
  const kmb = specials.filter(({ real }) => real.operator !== "CTB");
  const ctb = specials.filter(({ real }) => real.operator === "CTB");
  const lines: string[] = [];
  for (const a of kmb) {
    for (const b of ctb) {
      if (entryOf.get(a.real.key) === entryOf.get(b.real.key)) continue;
      const sole = a.entry.agreement === "sole" || b.entry.agreement === "sole";
      if (!sole) continue;
      const score = agreementBetween(a.real.places, b.real.places).score;
      if (score < 0.6) continue;
      pairs++;
      lines.push(
        `  ${score.toFixed(3)}  [${a.entry.agreement}] ${label(a.real)}\n           ✕  [${b.entry.agreement}] ${label(b.real)}\n           axes ${a.entry.axis} | ${b.entry.axis}`,
      );
    }
  }
  if (lines.length > 0) {
    console.log(`\n${code}  — ${lines.length} cross-company special pair(s) not folded`);
    console.log(lines.join("\n"));
  }
}
console.log(`\ntotal ${pairs} pairs`);
