import { minutesUntil, type Arrival, type LocalizedNames, type Operator } from "@hkbus/core";

/* ------------------------------------------------------------------- labels --- */

export const OPERATOR_NAME: Record<Operator, string> = {
  KMB: "KMB",
  LWB: "LWB",
  CTB: "Citybus",
  GMB: "Minibus",
};

const OPERATOR_STYLE: Record<Operator, string> = {
  KMB: "bg-danger-soft text-danger",
  LWB: "bg-warn-soft text-warn",
  CTB: "bg-accent-soft text-accent",
  GMB: "bg-live-soft text-live",
};

export function OperatorBadge({ operator, compact = false }: { operator: Operator; compact?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-md font-medium ${OPERATOR_STYLE[operator]} ${
        compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
      }`}
    >
      {OPERATOR_NAME[operator]}
    </span>
  );
}

export function RouteBadge({ label, operator }: { label: string; operator: Operator }) {
  return (
    <span
      className={`flex w-16 shrink-0 items-center justify-center rounded-lg px-1.5 py-1.5 font-mono text-[15px] font-semibold leading-none tracking-tight ${OPERATOR_STYLE[operator]}`}
    >
      {label}
    </span>
  );
}

export function routeLabel(service: { kind: string; route?: string; routeCode?: string | null }): string {
  if (service.kind === "gmb") return service.routeCode ?? "—";
  return service.route ?? "—";
}

export function englishName(n: LocalizedNames | null | undefined): string {
  if (!n) return "—";
  return n.en || n.tc || "—";
}

/**
 * KMB publishes terminus names in full caps ("TAI PO CENTRAL"), which shouts in a
 * clean UI. Title-case a string only when it has no lowercase letters at all, so
 * properly-cased names from Citybus and the minibus feed are left untouched.
 */
const TITLE_CASE_EXCEPTIONS = new Set(["MTR", "HKU", "IFC", "HZMB", "APM", "KMB", "NWFB", "CTB", "GMB"]);

export function displayName(name: string | null | undefined): string {
  if (!name) return "—";
  if (/[a-z]/.test(name)) return name;
  return name
    .toLowerCase()
    .replace(/\b[\p{L}][\p{L}'’.]*/gu, (word) => {
      const upper = word.toUpperCase();
      if (TITLE_CASE_EXCEPTIONS.has(upper)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1);
    });
}

/* --------------------------------------------------------------------- time --- */

const hkClock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Hong_Kong",
});

export function clockOf(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "—" : hkClock.format(t);
}

export interface EtaDisplay {
  /** "4 min", "Due", "No prediction", "Expected 23:05" */
  primary: string;
  /** Optional supporting line, e.g. the clock time. */
  secondary: string | null;
  tone: "live" | "scheduled" | "muted";
}

/**
 * Turn an arrival into display text.
 *
 * Timetable-derived rows (state "scheduled") are shown as "Expected 23:05" and never
 * as a countdown — a schedule must not look like a live prediction.
 */
export function etaDisplay(arrival: Arrival | null, now: number): EtaDisplay {
  if (!arrival || !arrival.etaIso) {
    return { primary: "No prediction", secondary: null, tone: "muted" };
  }

  if (arrival.state === "scheduled") {
    return { primary: `Expected ${clockOf(arrival.etaIso)}`, secondary: "scheduled", tone: "scheduled" };
  }

  const minutes = minutesUntil(arrival.etaIso, new Date(now));
  if (minutes === null) return { primary: "No prediction", secondary: null, tone: "muted" };
  if (minutes <= 0) return { primary: "Due", secondary: clockOf(arrival.etaIso), tone: "live" };
  return {
    primary: `${minutes} min`,
    secondary: clockOf(arrival.etaIso),
    tone: "live",
  };
}
