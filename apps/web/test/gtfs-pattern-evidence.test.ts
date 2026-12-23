import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateGtfsSchedule,
  expandRouteRow,
  resolveDeparture,
  type Arrival,
  type GtfsPatternSchedule,
  type RawRouteRow,
  type RouteEntry,
} from "@hkbus/core";
import { entryForDeparture } from "../src/data/departure.js";

const raw = JSON.parse(
  readFileSync(new URL("../../../data/routes.index.json", import.meta.url), "utf8"),
) as { routes: RawRouteRow[] };
const ctbArtifact = JSON.parse(
  readFileSync(new URL("../../../data/ctb-gtfs-schedules.json", import.meta.url), "utf8"),
) as {
  patterns: Record<string, unknown>;
  coverage?: { routeCatalogueAttached?: number };
};
const kmbArtifact = JSON.parse(
  readFileSync(new URL("../../../data/kmb-gtfs-schedules.json", import.meta.url), "utf8"),
) as {
  verifiedMappings: Array<{
    key?: string;
    crosswalkEvidence?: { resolutionBasis?: string };
  }>;
  coverage?: { uniqueSequence?: number; dominantCandidate?: number };
};
const catalogue = raw.routes.map(expandRouteRow);
const names = (en: string) => ({ en, tc: en, sc: null });

function schedule(
  routeId: string,
  startSeconds: number,
  operator: "KMB" | "CTB" = "KMB",
): GtfsPatternSchedule {
  return {
    source: "td-pt-headway-gtfs",
    revisionDate: "2026-11-18",
    routeId,
    directionId: "1",
    origin: { operator, stopId: "origin", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "origin" },
      { sequence: 2, stopId: "middle" },
      { sequence: 3, stopId: "end" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: routeId,
        days: [1],
        startDate: "20260101",
        endDate: "20991231",
        windows: [{ startSeconds, endSeconds: startSeconds + 3600, headwaySeconds: 900 }],
        maxJourneyDurationSeconds: 1800,
      },
    ],
  };
}

function entry(serviceType: number, routeId: string, startSeconds: number): RouteEntry {
  return {
    operator: "KMB",
    code: "TEST",
    direction: "O",
    serviceType,
    origin: names("Start"),
    destination: names("End"),
    stops: ["origin", "middle", "end"],
    gtfsSchedule: schedule(routeId, startSeconds),
  };
}

function arrival(serviceType: 1 | 2, etaIso: string): Arrival {
  return {
    service: { kind: "kmb", operator: "KMB", route: "TEST", direction: "O", serviceType },
    stop: { operator: "KMB", stopId: "origin" },
    seq: 1,
    etaSeq: 1,
    etaIso,
    destination: names("End"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
}

describe("GTFS schedule evidence resolves eligible Citybus and copied KMB pattern ambiguity, not live vehicle identity", () => {
  it("resolves an exact KMB same-ETA service-type duplicate only on a unique timetable fit", () => {
    const ordinary = entry(1, "ordinary", 6 * 3600);
    const special = entry(2, "special", 8 * 3600);
    const eta = "2026-11-02T06:30:00+08:00";
    const first = arrival(1, eta);
    const second = arrival(2, eta);
    expect(evaluateGtfsSchedule(ordinary.gtfsSchedule, first)).toBe("supported");
    expect(evaluateGtfsSchedule(special.gtfsSchedule, second)).toBe("outside-window");

    const result = resolveDeparture(
      { ...first, alternatives: [first, second], journeyAmbiguous: true },
      [ordinary, special],
    );
    expect(result.status).toBe("resolved");
    expect(result.entry).toBe(ordinary);
    expect(result.resolutionSource).toBe("td-gtfs");
    expect(result.candidates).toEqual([ordinary, special]);
    expect(result.gtfsEvidence).toMatchObject({ status: "mixed", recommended: ordinary });
    expect(
      entryForDeparture(
        { ...first, alternatives: [first, second], journeyAmbiguous: true },
        [ordinary, special],
        null,
      ),
    ).toBe(ordinary);
  });

  it("uses the shared Citybus schedule-evidence method for KMB intermediate route envelopes too", () => {
    const ordinary = entry(1, "ordinary", 6 * 3600);
    const special = entry(2, "special", 8 * 3600);
    const first = {
      ...arrival(1, "2026-11-02T06:30:00+08:00"),
      seq: 2,
      stop: { operator: "KMB" as const, stopId: "middle" },
    };
    const second = {
      ...arrival(2, first.etaIso!),
      seq: 2,
      stop: { operator: "KMB" as const, stopId: "middle" },
    };
    const result = resolveDeparture(
      { ...first, alternatives: [first, second], journeyAmbiguous: true },
      [ordinary, special],
    );
    expect(result.status).toBe("resolved");
    expect(result.entry).toBe(ordinary);
    expect(result.resolutionSource).toBe("td-gtfs");
    expect(result.gtfsEvidence?.basis).toBe("route-envelope");
    expect(result.gtfsEvidence?.recommended).toBe(ordinary);
    expect(
      entryForDeparture(
        { ...first, alternatives: [first, second], journeyAmbiguous: true },
        [ordinary, special],
        null,
      ),
    ).toBe(ordinary);
  });

  it("resolves a Citybus native-pattern ambiguity only when every schedule is evaluable and one alone is supported", () => {
    const ordinary: RouteEntry = {
      operator: "CTB",
      code: "TEST",
      direction: "O",
      origin: names("Start"),
      destination: names("End"),
      stops: ["origin", "middle", "end"],
      gtfsSchedule: schedule("ctb-standard", 6 * 3600, "CTB"),
    };
    const special: RouteEntry = {
      ...ordinary,
      variant: 1,
      gtfsSchedules: [
        schedule("ctb-extra-1", 8 * 3600, "CTB"),
        schedule("ctb-extra-2", 10 * 3600, "CTB"),
      ],
      gtfsSchedule: undefined,
    };
    const observation: Arrival = {
      service: { kind: "ctb", operator: "CTB", route: "TEST", direction: "O" },
      stop: { operator: "CTB", stopId: "origin" },
      seq: 1,
      etaSeq: 1,
      etaIso: "2026-11-02T06:30:00+08:00",
      destination: names("End"),
      remark: null,
      state: "live",
      dataTimestamp: null,
    };
    const result = resolveDeparture(observation, [ordinary, special]);
    expect(result).toMatchObject({
      status: "resolved",
      resolutionSource: "td-gtfs",
      entry: ordinary,
      candidates: [ordinary, special],
      gtfsEvidence: { recommended: ordinary, basis: "origin-window" },
    });

    const incomplete = { ...special, gtfsSchedule: undefined, gtfsSchedules: undefined };
    const noScheduleProof = resolveDeparture(observation, [ordinary, incomplete]);
    expect(noScheduleProof.status).toBe("ambiguous");
    expect(noScheduleProof.entry).toBeNull();
    expect(noScheduleProof.gtfsEvidence?.recommended).toBeNull();
  });

  it("still resolves a unique official native pattern, regardless of the timetable window", () => {
    const ordinary = entry(1, "ordinary", 8 * 3600);
    const observation = arrival(1, "2026-11-02T06:30:00+08:00");
    const result = resolveDeparture(observation, [ordinary]);
    expect(result.status).toBe("resolved");
    expect(result.resolutionSource).toBe("native");
    expect(result.entry).toBe(ordinary);
    expect(result.gtfsEvidence).toBeUndefined();
  });

  it("attaches KMB dominant-candidate profiles alongside eligible Citybus crosswalks", () => {
    const keys = ["KMB:5C:I:2", "KMB:11:I:2", "KMB:272A:O:1", "KMB:272A:O:4", "KMB:285A:I:2"];
    const rows = new Map(
      raw.routes.map((row) => [`KMB:${row.code}:${row.dir}:${row.st ?? 1}`, row]),
    );
    for (const key of keys) expect(rows.get(key)?.gtfs).toBeDefined();
    const attachedKmb = raw.routes
      .filter((row) => row.o === "KMB" && row.gtfs)
      .map((row) => `KMB:${row.code}:${row.dir}:${row.st ?? 1}`);
    const runtimeKmb = new Set(
      kmbArtifact.verifiedMappings
        .filter((row) =>
          ["unique-sequence", "dominant-candidate"].includes(
            row.crosswalkEvidence?.resolutionBasis ?? "",
          ),
        )
        .map((row) => row.key),
    );
    // The monitor refreshes this crosswalk, so pin the attachment keys to the current artifact
    // rather than to a volatile count recorded on one date. This also proves that every
    // dominant-candidate profile is in runtime attachment (basis retained in the artifact).
    expect(new Set(attachedKmb)).toEqual(runtimeKmb);
    expect(attachedKmb).toHaveLength(
      (kmbArtifact.coverage?.uniqueSequence ?? 0) + (kmbArtifact.coverage?.dominantCandidate ?? 0),
    );
    // The Citybus crosswalk follows the same artifact-relative rule.
    const attachedCtb = new Set(
      raw.routes
        .filter((row) => row.o === "CTB" && row.gtfs)
        .map((row) => `CTB:${row.code}:${row.dir}:${row.v ?? 0}`),
    );
    expect(attachedCtb).toEqual(new Set(Object.keys(ctbArtifact.patterns)));
    if (typeof ctbArtifact.coverage?.routeCatalogueAttached === "number") {
      expect(attachedCtb.size).toBe(ctbArtifact.coverage.routeCatalogueAttached);
    }
  });
});
