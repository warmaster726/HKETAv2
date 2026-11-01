import { minutesUntil, poleCodeOf, stopNameBase, type Arrival, type LocalizedNames, type Operator } from "@hkbus/core";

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

/**
 * Route codes are printed in capitals on every pole in Hong Kong ("5C", "N21A"), but
 * the minibus feed sometimes emits them in lower case — normalise so the badge column
 * reads as data, not as prose.
 */
export function routeLabel(service: { kind: string; route?: string; routeCode?: string | null }): string {
  const raw = service.kind === "gmb" ? service.routeCode : service.route;
  return raw ? raw.toUpperCase() : "—";
}

/**
 * Which way a route runs — but only where the operator actually publishes it.
 *
 * KMB and Citybus state a bound; the minibus feed does not (its routeSeq is a variant
 * number, not a direction), so claiming "Outbound" there would be invented detail.
 */
export function directionLabel(entry: { operator: string; direction: string }): string {
  if (entry.operator === "GMB") return "";
  return entry.direction === "O" ? "Outbound" : "Inbound";
}

/**
 * One casing rule for operator remarks, which arrive as "Final Bus", "FINAL BUS" and
 * "This route only operates on Monday…" from the same API on different days.
 *
 * A remark that is entirely capitalised (or Title Cased word by word) becomes a
 * sentence; anything already written as a sentence is left untouched, so proper nouns
 * inside it survive.
 */
export function sentenceCase(text: string | null | undefined): string {
  const value = (text ?? "").trim();
  if (!value) return "";

  const words = value.split(/\s+/).filter((word) => /[A-Za-z]/.test(word));
  if (words.length === 0) return value;

  const shouted = words.every((word) => !/[a-z]/.test(word));
  const titleCased = words.every((word) => /^[A-Z]/.test(word));
  if (!shouted && !titleCased) return value;

  const lowered = value.toLowerCase();
  return lowered.charAt(0).toUpperCase() + lowered.slice(1);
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
const TITLE_CASE_EXCEPTIONS = new Set([
  "MTR", "HKU", "IFC", "HZMB", "APM", "KMB", "NWFB", "CTB", "GMB", "BBI",
  "HK", "KLN", "NT", "TST", "HKCEC",
]);

/**
 * Tokens that must stay capitalised inside an otherwise shouted name:
 *   "YT100", "SK950"  — contain digits
 *   "H.K.U.S.T."      — dotted abbreviation
 *   "HZMB", "BBI"     — no vowels, four letters or more
 * Four letters or more, so ordinary words like "TSZ" (Tsz Wan Shan) are still
 * title-cased; the short all-caps acronyms are listed explicitly above.
 */
function looksLikeCode(word: string): boolean {
  if (/\d/.test(word)) return true;
  if (word.includes(".")) return true;
  return word.length >= 4 && !/[aeiou]/.test(word.toLowerCase());
}

export function displayName(name: string | null | undefined): string {
  if (!name) return "—";

  // Only rewrite names that are *shouting*. A few lower-case letters ("… and WONG TAI")
  // must not exempt a name from the rule, so judge by the share of capital letters —
  // which also leaves mixed-case names like "Clear Water Bay Road, near HKUST" alone.
  const letters = name.replace(/[^A-Za-z]/g, "");
  if (letters.length === 0) return name;
  const capitals = (name.match(/[A-Z]/g) ?? []).length;
  if (capitals / letters.length < 0.7) return name;

  const titled = name
    .toLowerCase()
    .replace(/\b[\p{L}\p{N}][\p{L}\p{N}'’.]*/gu, (word) => {
      const upper = word.toUpperCase();
      if (TITLE_CASE_EXCEPTIONS.has(upper) || looksLikeCode(word)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1);
    });

  // Title case keeps conjunctions and prepositions small: "Mong Kok and Wong Tai",
  // not "Mong Kok And Wong Tai" — but never the first word.
  return titled
    .split(" ")
    .map((word, i) =>
      i > 0 && MINOR_WORDS.has(word.toLowerCase()) ? word.toLowerCase() : word,
    )
    .join(" ");
}

const MINOR_WORDS = new Set(["and", "or", "of", "the", "to", "in", "on", "at", "for", "by"]);

/**
 * A stop name for display, without its pole code.
 *
 * "SOY STREET MONG KOK (MK164)" and "(MK523)" are two poles — or two stops — of one name;
 * the code is noise on a row that already says which stop it is. It is kept only when two
 * rows in the same list share a name (KMB reuses "STAR FERRY, HARBOUR CITY" for the poles
 * either side of the terminus), because then the code is the only thing that tells a rider
 * which one to walk to.
 */
export function stopLabel(
  name: { en: string; tc: string; sc?: string | null } | null | undefined,
  opts: { keepCode?: boolean } = {},
): string {
  if (!name) return "—";
  const raw = name.en || name.tc || "";
  if (opts.keepCode) return displayName(raw);
  const stripped = raw.replace(/\s*[\(（]\s*[A-Za-z]{1,4}\d{2,4}\s*[\)）]\s*$/i, "").trim();
  return displayName(stripped || raw);
}

/**
 * The title for a stop row.
 *
 * Normally the name with the pole code removed. When another row in the same list carries
 * the same name, the code goes back on — and if the operator publishes no code at all
 * (Citybus and minibus names often have none) the operator's own stop id is used instead,
 * because that is the number printed on the pole.
 */
export function clusterTitle(
  cluster: {
    name: { en: string; tc: string; sc?: string | null };
    operators: Operator[];
    members: Array<{ operator: Operator; stopId: string }>;
  },
  ambiguous: boolean,
): string {
  const { name, code } = poleCodeOf(cluster.name);
  if (!ambiguous) return displayName(name);
  if (code) return displayName(name ? `${name} (${code})` : code);
  const anchor = cluster.members[0];
  return anchor ? `${displayName(name)} (${OPERATOR_NAME[anchor.operator]} ${anchor.stopId})` : displayName(name);
}

/** Names that appear more than once in a list, as bases, so callers can disambiguate. */
export function duplicatedNames(
  items: Array<{ name: { en: string; tc: string; sc?: string | null } }>,
): Set<string> {
  const seen = new Map<string, number>();
  for (const item of items) {
    const key = stopNameBase(item.name);
    if (!key) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return new Set([...seen].filter(([, count]) => count > 1).map(([key]) => key));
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
  /** "4 min", "Due", "No prediction", "23:45" (scheduled), "Suspended" */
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

/** "This route only operates on Mondays to Fridays (Except Public Holidays)" -> "This route only operates on Mon…" */
export function ellipsize(text: string, max = 38): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
