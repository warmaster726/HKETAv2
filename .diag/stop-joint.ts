/** Which joint numbers' two rows do NOT combine at a stop screen, and why. */
import { readFileSync } from "node:fs";
import { buildLines } from "@hkbus/domain";
import { JOINT_ROUTES } from "../packages/core/src/data/jointRoutes.js";
import { jointPartnerBound } from "../packages/core/src/joint.js";
import type { Arrival, LocalizedNames, ServiceRef } from "../packages/core/src/types.js";

const index = JSON.parse(readFileSync("data/routes.index.json", "utf8")) as {
  routes: {
    o: string; code: string; dir: "O" | "I"; st?: number; v?: number;
    orig: [string, string, string?]; dest: [string, string, string?];
  }[];
};

const names = (t: [string, string, string?]): LocalizedNames => ({ en: t[0], tc: t[1], sc: t[2] ?? null });
const jointTable = {
  has: (code: string) => JOINT_ROUTES.has(code),
  bound: (code: string, operator: string, direction: "O" | "I") =>
    jointPartnerBound(code, operator as "KMB", direction),
};

let fails = 0;
for (const code of [...JOINT_ROUTES].sort()) {
  const rows = index.routes.filter((r) => r.code === code && (r.o === "KMB" || r.o === "CTB"));
  const kmb = rows.filter((r) => r.o === "KMB");
  const ctb = rows.filter((r) => r.o === "CTB");
  if (!kmb.length || !ctb.length) continue;
  for (const direction of ["O", "I"] as const) {
    const a = kmb.find((r) => r.dir === direction && (r.st ?? 1) === 1) ?? kmb.find((r) => r.dir === direction);
    if (!a) continue;
    const want = jointPartnerBound(code, "KMB", direction) ?? direction;
    const b = ctb.find((r) => r.dir === want) ?? ctb.find((r) => r.dir !== direction);
    if (!b) continue;
    const departure = (r: typeof a, service: ServiceRef): Arrival => ({
      service,
      stop: { operator: service.operator, stopId: "x" } as Arrival["stop"],
      etaSeq: 1,
      etaIso: "2026-11-07T09:00:00+08:00",
      destination: names(r.dest),
      remark: null,
      state: "live",
      seq: null,
      dataTimestamp: null,
    });
    const kmbService: ServiceRef = { kind: "kmb", operator: "KMB", route: code, direction: a.dir, serviceType: a.st ?? 1 };
    const ctbService: ServiceRef = { kind: "ctb", operator: "CTB", route: code, direction: b.dir };
    const lines = buildLines({ departures: [departure(a, kmbService), departure(b, ctbService)], jointTable });
    if (lines.length !== 1) {
      fails += 1;
      console.log(
        `${code} ${direction}: ${lines.length} rows — KMB ${a.dir} "${a.dest[0]}" vs CTB ${b.dir} "${b.dest[0]}"`,
      );
    }
  }
}
console.log(`\n${fails} direction(s) where one joint line is two rows at a stop`);
