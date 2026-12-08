import { isPublicHoliday } from "@hkbus/domain";
import type { KmbScheduleEvidenceProfile, KmbScheduleEvidenceEntry } from "./types.js";

export type KmbScheduleEvidenceFit = "supported" | "not-applicable";

export interface KmbScheduleEvidenceEvaluation {
  fit: KmbScheduleEvidenceFit;
  basis: "origin-window";
}

const HK_CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Hong_Kong",
  calendar: "gregory",
  numberingSystem: "latn",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const SECONDS_PER_DAY = 86_400;
const KMB_SCHEDULE_TOLERANCE_SECONDS = 180;

function clockInHongKong(value: string): { date: string; seconds: number } | null {
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const parts = Object.fromEntries(
    HK_CLOCK.formatToParts(timestamp).map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year),
    month = Number(parts.month),
    day = Number(parts.day);
  const hour = Number(parts.hour),
    minute = Number(parts.minute),
    second = Number(parts.second);
  if (![year, month, day, hour, minute, second].every(Number.isFinite)) return null;
  return {
    date: `${String(year).padStart(4, "0")}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}`,
    seconds: hour * 3600 + minute * 60 + second,
  };
}

function shiftDate(date: string, days: number): string {
  const shifted = new Date(
    Date.UTC(
      Number(date.slice(0, 4)),
      Number(date.slice(4, 6)) - 1,
      Number(date.slice(6, 8)) + days,
    ),
  );
  return `${String(shifted.getUTCFullYear()).padStart(4, "0")}${String(shifted.getUTCMonth() + 1).padStart(2, "0")}${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

function weekday(date: string): number {
  return new Date(
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))),
  ).getUTCDay();
}

function appliesOn(entry: KmbScheduleEvidenceEntry, date: string): boolean {
  const day = weekday(date);
  const holiday = isPublicHoliday(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`);
  // KMB getSchedule's observed classes: MF = Monday-Friday, MS = Monday-Saturday,
  // S = Saturday, D = daily, H = public holiday. Keep D separate from H because the
  // endpoint exposes both labels, and use the government's dated holiday calendar for H.
  switch (entry.dayType) {
    case "MF":
      return !holiday && day >= 1 && day <= 5;
    case "MS":
      return !holiday && day >= 1 && day <= 6;
    case "S":
      return !holiday && day === 6;
    case "D":
      return true;
    case "H":
      return holiday;
  }
}

function matchesTime(entry: KmbScheduleEvidenceEntry, seconds: number): boolean {
  if (entry.kind === "fixed")
    return Math.abs(seconds - entry.startSeconds) <= KMB_SCHEDULE_TOLERANCE_SECONDS;
  return (
    seconds >= entry.startSeconds - KMB_SCHEDULE_TOLERANCE_SECONDS &&
    seconds < entry.endSeconds + KMB_SCHEDULE_TOLERANCE_SECONDS
  );
}

/**
 * Positive-only evaluation of KMB getschedule gap evidence at its exact pattern origin.
 * These entries fill holes in GTFS coverage; an unmatched getschedule gap is never evidence
 * that a candidate does not run, because its ordinary schedule may already be represented by GTFS.
 */
export function evaluateKmbScheduleEvidence(
  profile: KmbScheduleEvidenceProfile | undefined,
  observation: {
    stop: { operator: string; stopId: string };
    seq: number | null;
    etaIso: string | null;
  },
): KmbScheduleEvidenceEvaluation {
  if (
    !profile ||
    observation.stop.operator !== "KMB" ||
    observation.stop.stopId !== profile.originStopId ||
    observation.seq !== 1 ||
    !observation.etaIso ||
    !profile.entries.length
  ) {
    return { fit: "not-applicable", basis: "origin-window" };
  }
  const clock = clockInHongKong(observation.etaIso);
  if (!clock) return { fit: "not-applicable", basis: "origin-window" };
  // A KMB service may cross midnight; schedule times after 24:00 are measured from the
  // previous service date when the ETA falls after midnight.
  for (let back = 0; back <= 1; back += 1) {
    const serviceDate = shiftDate(clock.date, -back);
    const eventSeconds = clock.seconds + back * SECONDS_PER_DAY;
    if (
      profile.entries.some(
        (entry) => appliesOn(entry, serviceDate) && matchesTime(entry, eventSeconds),
      )
    ) {
      return { fit: "supported", basis: "origin-window" };
    }
  }
  return { fit: "not-applicable", basis: "origin-window" };
}
