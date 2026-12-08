import { configurePublicHolidayDates, publicHolidayDates } from "@hkbus/domain";
import generatedRelationships from "./data/reference-relationships.json" with { type: "json" };

export type JointBoundPair = readonly ["O" | "I", "O" | "I"];
export type JointJourneyPair = readonly [string, string];
export type JointJourneyPairTable = Readonly<Record<string, readonly JointJourneyPair[]>>;

/** JSON representation published with each reference-data release. */
export interface ReferenceRelationshipsDataset {
  schemaVersion: 1;
  jointRoutes: string[];
  jointBounds: Record<string, JointBoundPair[]>;
  jointJourneyPairs: Record<string, JointJourneyPair[]>;
  lwbRouteCodes: string[];
}

/** Plain data consumed by core lookup functions after validation by the web snapshot loader. */
export interface RuntimeReferenceTables {
  jointRoutes: ReadonlySet<string>;
  jointBounds: ReadonlyMap<string, readonly JointBoundPair[]>;
  jointJourneyPairs: JointJourneyPairTable;
  lwbRouteCodes: ReadonlySet<string>;
}

const DEFAULT_RELATIONSHIPS = generatedRelationships as unknown as ReferenceRelationshipsDataset;
const DEFAULT_HOLIDAY_DATES = publicHolidayDates();

function tablesFrom(dataset: ReferenceRelationshipsDataset): RuntimeReferenceTables {
  return {
    jointRoutes: new Set(dataset.jointRoutes.map((route) => route.trim().toUpperCase())),
    jointBounds: new Map(
      Object.entries(dataset.jointBounds).map(([route, pairs]) => [
        route.trim().toUpperCase(),
        pairs.map(([kmb, ctb]) => [kmb, ctb] as const),
      ]),
    ),
    jointJourneyPairs: Object.fromEntries(
      Object.entries(dataset.jointJourneyPairs).map(([route, pairs]) => [
        route.trim().toUpperCase(),
        pairs.map(([one, other]) => [one, other] as const),
      ]),
    ),
    lwbRouteCodes: new Set(dataset.lwbRouteCodes.map((route) => route.trim().toUpperCase())),
  };
}

let activeTables = tablesFrom(DEFAULT_RELATIONSHIPS);

/** Shipped fallback values also used by the local Vite data endpoint and the KV publisher. */
export function defaultReferenceRelationships(): ReferenceRelationshipsDataset {
  return {
    schemaVersion: 1,
    jointRoutes: [...DEFAULT_RELATIONSHIPS.jointRoutes],
    jointBounds: Object.fromEntries(
      Object.entries(DEFAULT_RELATIONSHIPS.jointBounds).map(([route, pairs]) => [
        route,
        pairs.map(([kmb, ctb]) => [kmb, ctb] as const),
      ]),
    ),
    jointJourneyPairs: Object.fromEntries(
      Object.entries(DEFAULT_RELATIONSHIPS.jointJourneyPairs).map(([route, pairs]) => [
        route,
        pairs.map(([one, other]) => [one, other] as const),
      ]),
    ),
    lwbRouteCodes: [...DEFAULT_RELATIONSHIPS.lwbRouteCodes],
  };
}

/** Current app-level lookup tables; callers must treat them as immutable. */
export function runtimeReferenceTables(): RuntimeReferenceTables {
  return activeTables;
}

/**
 * Install a complete, already validated runtime snapshot. Only the table values change;
 * route matching, holiday interpretation, and operator display rules remain in code.
 */
export function installReferenceRelationships(
  relationships: ReferenceRelationshipsDataset,
  holidayDates: readonly string[],
): void {
  const tables = tablesFrom(relationships);
  if (
    tables.jointRoutes.size === 0 ||
    tables.jointBounds.size === 0 ||
    Object.keys(tables.jointJourneyPairs).length === 0 ||
    tables.lwbRouteCodes.size === 0
  ) {
    throw new Error("Reference relationship dataset is unexpectedly empty");
  }
  // This validates the calendar before assigning the relationship tables, so a bad calendar
  // cannot leave the app with only half of a release installed.
  configurePublicHolidayDates(holidayDates);
  activeTables = tables;
}

/** Restore the shipped tables after a failed test or when a caller explicitly resets state. */
export function resetReferenceRelationships(): void {
  activeTables = tablesFrom(DEFAULT_RELATIONSHIPS);
  configurePublicHolidayDates(DEFAULT_HOLIDAY_DATES);
}
