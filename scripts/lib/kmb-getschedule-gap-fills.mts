import type { RouteRow } from "./data-types.mts";

/** The review status of one KMB route/direction/service-type pattern. */
export interface KmbGetscheduleAssessment {
  scheduleStatus: "empty" | "timed-data-present";
  /** Null is valid for an `empty` assessment with no observed origin stop. */
  originStopId: string | null;
  identityBasis: "KMB-announced-ETA route/direction/serviceType";
  [field: string]: unknown;
}

/** One reviewed gap profile. Entries are positive schedule evidence only. */
export interface KmbGetschedulePattern {
  originStopId: string;
  coverageComplete: boolean;
  entries: Array<{
    dayType: "MF" | "MS" | "S" | "D" | "H";
    kind: "window" | "fixed";
    startSeconds: number;
    endSeconds: number;
    signature: string;
    [field: string]: unknown;
  }>;
  [field: string]: unknown;
}

export interface KmbGetscheduleGapFills {
  version: 1;
  source: "kmb-getschedule";
  capturedAt: string;
  gtfsRevision: string;
  patterns: Record<string, KmbGetschedulePattern>;
  assessments: Record<string, KmbGetscheduleAssessment>;
  [field: string]: unknown;
}

export interface KmbGetscheduleAttachment {
  routes: RouteRow[];
  /** Reviewed keys absent from this catalogue snapshot; they were not attached. */
  warnings: string[];
}

function patternKey(row: RouteRow): string {
  return `KMB:${row.code}:${row.dir}:${row.st ?? 1}`;
}

function validOriginStopId(value: unknown): value is string {
  return typeof value === "string" && /^[A-F0-9]{16}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validAssessment(assessment: KmbGetscheduleAssessment): boolean {
  if (!isRecord(assessment)) return false;
  if (!["empty", "timed-data-present"].includes(assessment.scheduleStatus)) return false;
  if (assessment.identityBasis !== "KMB-announced-ETA route/direction/serviceType") return false;
  // Positive timing needs the native origin identity. An empty review may legitimately have
  // no observed origin at all; it still must not carry a malformed non-null identifier.
  if (assessment.scheduleStatus === "timed-data-present") {
    return validOriginStopId(assessment.originStopId);
  }
  return assessment.originStopId === null || validOriginStopId(assessment.originStopId);
}

/**
 * Attach the reviewed KMB getschedule assessments/gap profiles to the catalogue rows they
 * describe.
 *
 * The reviewed file is deliberately a subset, not a census: only patterns selected for the
 * duplicate-ETA investigation have an assessment. An unreviewed KMB row therefore passes
 * through without `kmbStatus`; it must not be treated as either `empty` or `timed-data-present`.
 *
 * Validation is fail-closed for every record in the reviewed file, including records whose
 * route is absent from today's catalogue: malformed identity/provenance, a profile without a
 * valid review assessment, and duplicate assigned signatures abort the build. A structurally
 * valid record for a route that is no longer in the catalogue is not attached and is reported
 * as a warning; it cannot influence resolution because its exact native pattern is absent.
 */
export function attachKmbGetscheduleGapFills(
  rows: readonly RouteRow[],
  evidence: KmbGetscheduleGapFills,
): KmbGetscheduleAttachment {
  if (
    evidence?.version !== 1 ||
    evidence.source !== "kmb-getschedule" ||
    !isRecord(evidence.patterns) ||
    !isRecord(evidence.assessments) ||
    typeof evidence.capturedAt !== "string" ||
    typeof evidence.gtfsRevision !== "string"
  ) {
    throw new Error("KMB getschedule gap-fill data has an unsupported shape or missing provenance");
  }

  // Validate the whole reviewed artifact, not just the keys that happen to be present in
  // this catalogue snapshot. Otherwise a stale malformed record could hide until its route
  // returned and then be attached without another review.
  for (const [key, assessment] of Object.entries(evidence.assessments)) {
    if (!validAssessment(assessment)) {
      throw new Error(`Invalid or missing KMB schedule assessment for ${key}`);
    }
  }

  const signatures = new Set<string>();
  for (const [key, profile] of Object.entries(evidence.patterns)) {
    const assessment = evidence.assessments[key];
    if (!assessment) {
      throw new Error(`Invalid or missing KMB schedule assessment for ${key}`);
    }
    if (
      assessment.scheduleStatus !== "timed-data-present" ||
      !Array.isArray(profile.entries) ||
      !profile.entries.length ||
      typeof profile.coverageComplete !== "boolean" ||
      !validOriginStopId(profile.originStopId) ||
      !profile.entries.every(
        (entry) =>
          ["MF", "MS", "S", "D", "H"].includes(entry.dayType) &&
          ["window", "fixed"].includes(entry.kind) &&
          Number.isInteger(entry.startSeconds) &&
          Number.isInteger(entry.endSeconds) &&
          typeof entry.signature === "string",
      )
    ) {
      throw new Error(`Invalid KMB getschedule entries for ${key}`);
    }
    for (const entry of profile.entries) {
      if (signatures.has(entry.signature)) {
        throw new Error(`Duplicate KMB getschedule signature assigned twice: ${entry.signature}`);
      }
      signatures.add(entry.signature);
    }
  }

  const matchedAssessments = new Set<string>();
  const matchedPatterns = new Set<string>();
  const routes = rows.map((row) => {
    if (row.o !== "KMB") return row;
    const key = patternKey(row);
    const assessment = evidence.assessments[key];
    if (!assessment) return row;

    matchedAssessments.add(key);
    const assessedRow = { ...row, kmbStatus: assessment.scheduleStatus };
    const profile = evidence.patterns[key];
    if (!profile) return assessedRow;

    matchedPatterns.add(key);
    return {
      ...assessedRow,
      kmbSchedule: {
        source: "kmb-getschedule" as const,
        capturedAt: evidence.capturedAt,
        gtfsRevision: evidence.gtfsRevision,
        originStopId: profile.originStopId,
        coverageComplete: profile.coverageComplete,
        entries: profile.entries,
      },
    };
  });

  const warnings: string[] = [];
  const missingPatterns = Object.keys(evidence.patterns).filter((key) => !matchedPatterns.has(key));
  if (missingPatterns.length) {
    warnings.push(
      `KMB getschedule gap-fill mappings did not match a catalogue row: ${missingPatterns.join(", ")}`,
    );
  }
  const missingAssessments = Object.keys(evidence.assessments).filter(
    (key) => !matchedAssessments.has(key),
  );
  if (missingAssessments.length) {
    warnings.push(
      `KMB getschedule assessments did not match a catalogue row: ${missingAssessments.join(", ")}`,
    );
  }
  return { routes, warnings };
}
