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
const TITLE_CASE_EXCEPTIONS = new Set(["MTR", "HKU", "IFC", "HZMB", "APM", "KMB", "NWFB", "CTB", "GMB", "BBI"]);

/**
 * Codes and acronyms inside an otherwise shouted name: "YT100", "HZMB", "BBI".
 * Four letters or more, so ordinary words like "TSZ" (Tsz Wan Shan) still get
 * title-cased — the short all-caps acronyms are listed explicitly above.
 */
function looksLikeCode(word: string): boolean {
  return /\d/.test(word) || (word.length >= 4 && !/[aeiou]/.test(word.toLowerCase()));
}

export function displayName(name: string | null | undefined): string {
  if (!name) return "—";
  if (/[a-z]/.test(name)) return name;
  return name
    .toLowerCase()
    .replace(/\b[\p{L}][\p{L}'’.]*/gu, (word) => {
      const upper = word.toUpperCase();
      if (TITLE_CASE_EXCEPTIONS.has(upper) || looksLikeCode(word)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1);
    });
}

/* ----------------------------------------------------------------- distance --- */

/**
 * Metres up close, kilometres once it stops being a walk. Search results can be on
 * the other side of the harbour, so "18420 m away" would be useless.
 */
export function distanceLabel(metres: number): string {
  if (!Number.isFinite(metres)) return "—";
  if (metres < 1000) return `${Math.round(metres)} m`;
  if (metres < 10_000) return `${(metres / 1000).toFixed(1)} km`;
  return `${Math.round(metres / 1000)} km`;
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
 * Scheduled data is ALWAYS shown — hiding it made the stop look emptier than it is —
 * but a timetable time must never wear a prediction's clothes. So:
 *   live      -> "6 min"  + clock time          (green/neutral, monospaced countdown)
 *   scheduled -> "23:45"  + "Scheduled" label   (amber; no countdown is ever computed)
 *   unknown   -> "No prediction"                (muted)
 */
export function etaDisplay(arrival: Arrival | null, now: number): EtaDisplay {
  if (!arrival || !arrival.etaIso) {
    if (arrival?.state === "suspended") {
      return { primary: "Suspended", secondary: null, tone: "muted" };
    }
    return { primary: "No prediction", secondary: null, tone: "muted" };
  }

  if (arrival.state === "scheduled") {
    return { primary: clockOf(arrival.etaIso), secondary: "Scheduled", tone: "scheduled" };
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

/* --------------------------------------------------------------------- tones --- */

export interface ToneClasses {
  /** Countdown / primary number. */
  text: string;
  /** Supporting line under it. */
  sub: string;
}

/**
 * One place decides how "live" and "scheduled" look, so the distinction is identical
 * on the stop list, the saved lines and inside an expanded line.
 * Colour alone is not the only cue: scheduled rows also say "Scheduled"/"Timetable",
 * because ~1 in 12 men cannot rely on hue.
 */
export const TONE_CLASSES: Record<EtaDisplay["tone"], ToneClasses> = {
  live: { text: "text-text", sub: "text-faint" },
  scheduled: { text: "text-warn", sub: "text-warn" },
  muted: { text: "text-faint", sub: "text-faint" },
};

export function toneClasses(tone: EtaDisplay["tone"]): ToneClasses {
  return TONE_CLASSES[tone];
}

/**
 * Operator remarks worth showing: "Final Bus" / "最後班次" tells you this is the last
 * departure of the night, which changes whether you run for it. "Scheduled Bus" is
 * dropped because the amber state already says that.
 */
export function remarkTag(arrival: Arrival | null | undefined): string | null {
  const en = arrival?.remark?.en?.trim();
  if (!en) return null;
  if (/schedul/i.test(en)) return null;
  return en;
}
