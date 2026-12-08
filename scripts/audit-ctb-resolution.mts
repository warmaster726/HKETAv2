#!/usr/bin/env node
/**
 * Fail the Citybus GTFS resolution gate only on actionable crosswalk/profile regressions.
 * Expected no-route and no-sequence-match coverage gaps are reported, not treated as errors.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const schedulePath = join(ROOT, "data", "ctb-gtfs-schedules.json");
const routesPath = join(ROOT, "data", "routes.index.json");

const [scheduleText, routeText] = await Promise.all([
  readFile(schedulePath, "utf8"),
  readFile(routesPath, "utf8"),
]);
const source = JSON.parse(scheduleText);
const routeIndex = JSON.parse(routeText);
const failures: string[] = [];

const patterns = source.patterns ?? {};
const profileList = Object.values(patterns).flatMap((value: any) =>
  Array.isArray(value) ? value : [value],
);
const ctbRows = (routeIndex.routes ?? []).filter((row: any) => row.o === "CTB");
const attached = new Map<string, any[]>();
for (const row of ctbRows) {
  const key = `CTB:${row.code}:${row.dir}:${row.v ?? 0}`;
  if (row.gtfs !== undefined) attached.set(key, Array.isArray(row.gtfs) ? row.gtfs : [row.gtfs]);
}

if (source.version !== 2)
  failures.push(`Expected CTB schedule artifact version 2; found ${source.version}.`);
if (routeIndex.version !== 2)
  failures.push(`Expected route index version 2; found ${routeIndex.version}.`);
if ((source.coverage?.ambiguous ?? 0) > 0) {
  failures.push(
    `GTFS crosswalk has ${source.coverage.ambiguous} unresolved native-pattern mapping(s): ` +
      `${(source.coverage.examples?.ambiguous ?? []).slice(0, 20).join(", ") || "no examples supplied"}.`,
  );
}
if (source.coverage?.mapped !== Object.keys(patterns).length) {
  failures.push(
    `Coverage reports ${source.coverage?.mapped} mapped patterns but artifact has ${Object.keys(patterns).length}.`,
  );
}
if (source.coverage?.routeCatalogueAttached !== Object.keys(patterns).length) {
  failures.push(
    `Only ${source.coverage?.routeCatalogueAttached} mapped pattern keys are attached to the route catalogue.`,
  );
}
if ((source.coverage?.mappedSchedules ?? -1) !== profileList.length) {
  failures.push(
    `Coverage reports ${source.coverage?.mappedSchedules} profiles but artifact contains ${profileList.length}.`,
  );
}

for (const key of Object.keys(patterns)) {
  if (!attached.has(key))
    failures.push(`${key}: schedule artifact has no attached route-index profile.`);
  else if (
    attached.get(key)!.length !== (Array.isArray(patterns[key]) ? patterns[key].length : 1)
  ) {
    failures.push(`${key}: attached profile count does not match the schedule artifact.`);
  }
}
for (const key of attached.keys()) {
  if (!(key in patterns))
    failures.push(`${key}: route index has a schedule without a schedule-artifact pattern.`);
}

for (const [index, profile] of profileList.entries() as any) {
  const label = `${profile.routeId ?? "unknown route"}/${profile.directionId ?? "?"} (profile ${index + 1})`;
  if (profile.source !== "td-pt-headway-gtfs" || profile.origin?.operator !== "CTB") {
    failures.push(`${label}: unexpected source or non-Citybus origin.`);
  }
  if (profile.journeyToleranceFraction !== 0.25) {
    failures.push(`${label}: expected 25% journey-relative tolerance.`);
  }
  if (
    !Array.isArray(profile.calls) ||
    profile.calls.length < 2 ||
    profile.calls[0]?.stopId !== profile.origin?.stopId
  ) {
    failures.push(`${label}: missing or inconsistent ordered native calls.`);
  }
  if (!Array.isArray(profile.services) || profile.services.length === 0) {
    failures.push(`${label}: no service calendars.`);
    continue;
  }
  for (const service of profile.services) {
    const hasDuration =
      (service.maxJourneyDurationSeconds ?? 0) > 0 ||
      (service.windows ?? []).some((window: any) => (window.journeyDurationSeconds ?? 0) > 0) ||
      (service.scheduledTrips ?? []).some(
        (trip: any) => trip.terminalSeconds > trip.departureSeconds,
      );
    if (!hasDuration)
      failures.push(`${label}/${service.serviceId}: no journey duration for the 25% tolerance.`);
  }
}

const summary = {
  generatedAt: source.generatedAt,
  revisionDate: source.revisionDate,
  cataloguePatterns: source.coverage?.cataloguePatterns,
  mappedPatterns: source.coverage?.mapped,
  scheduleProfiles: profileList.length,
  uniqueSequence: source.coverage?.uniqueSequence,
  dominantCandidate: source.coverage?.dominantCandidate,
  equivalentSequence: source.coverage?.equivalentSequence,
  unresolvedCrosswalks: source.coverage?.ambiguous,
  expectedNoSequenceMatch: source.coverage?.noSequenceMatch,
  expectedNoGtfsRoute: source.coverage?.noGtfsRoute,
  failures,
};
console.log(JSON.stringify(summary, null, 2));
if (failures.length) process.exitCode = 1;
