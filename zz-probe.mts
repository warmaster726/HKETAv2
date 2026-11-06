import { readFileSync } from "node:fs";
const rows: any[] = JSON.parse(readFileSync("data/routes.index.json", "utf8")).routes;
const byCode = new Map<string, any[]>();
for (const r of rows) byCode.set(r.code.toUpperCase(), [...(byCode.get(r.code.toUpperCase()) ?? []), r]);
let pairs = 0, diff = 0;
const examples: string[] = [];
for (const [, group] of byCode) {
  const kmb = group.filter((r) => r.o === "KMB" || r.o === "LWB");
  const ctb = group.filter((r) => r.o === "CTB");
  for (const a of kmb) for (const b of ctb) {
    if ((a.st ?? 1) !== 1) continue;
    const same = (x: any, y: any) => x.dest?.[0] === y.dest?.[0] || x.orig?.[0] === y.orig?.[0];
    if (!same(a, b)) continue;
    pairs++;
    if (a.fare !== b.fare) {
      diff++;
      if (examples.length < 6) examples.push(`${a.code} ${a.dir}/${b.dir} kmb ${a.fare} ctb ${b.fare}`);
    }
  }
}
console.log({ pairs, diff });
console.log(examples.join("\n"));
