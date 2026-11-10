import * as React from "react";
import {
  variantKind,
  isStandardVariant,
  routeDisplayOperator,
  minutesUntil,
  DEPARTURE_GRACE_MS,
  stopNameBase,
  type Arrival,
  type GmbRegion,
  type Operator,
  type RouteEntry,
  type ServiceRef,
} from "@hkbus/core";
import { isCircularRoute, remarkKindOf } from "@hkbus/domain";
import type { LineMark } from "./lineLabels.js";
import {
  pickName,
  translate,
  useLanguage,
  type Lang,
  type MessageKey,
  type Translate,
} from "./i18n.js";

/** Names in the reader's language, re-exported so views keep one import for display helpers. */
export { pickName };

/**
 * The variant's name in the reader's language.
 *
 * The classification (which kind, and whether the number is needed) stays in core, where its
 * collision rule is tested; only the wording lives here, so both languages say the same thing
 * about the same row.
 */
export function variantName(
  entry: RouteEntry,
  siblings: readonly RouteEntry[] = [],
  lang: Lang = "en",
): string {
  const kind = variantKind(entry, siblings);
  if (kind.kind === "standard") {
    /*
     * The ordinary journey carries no name at all. "Standard" badged the unremarkable case
     * while the alternatives were already marked, and a substitute is the same badge in other
     * words. So the ordinary service is simply unnamed: no pill, no chip, no tag, and no
     * button in a pattern picker.
     */
    return "";
  }
  if (kind.kind === "journey") return kind.n !== undefined
    ? translate(lang, "route.variant.journeyN", {n:kind.n}) : translate(lang, "route.variant.journey");
  if (kind.kind === "alternate") {
    return kind.n !== undefined
      ? translate(lang, "route.variant.alternateN", { n: kind.n })
      : translate(lang, "route.variant.alternate");
  }
  return kind.n !== undefined
    ? translate(lang, "route.variant.specialN", { n: kind.n })
    : translate(lang, "route.variant.special");
}

/**
 * The one name a journey is called by, wherever the app has to say which journey it is.
 *
 * §5.6: the operator's own description where it published one (「經鶴咀班次」, "Busy Hour"),
 * the variant's own label where it did not ("Special trip", "Alternate route"). The standard
 * journey publishes neither, so this is the empty string for it — no "Standard" and no
 * stand-in. Search, the line view's plate and switch, and the pattern picker all come through
 * here, so the same journey cannot be described in different words on different screens.
 *
 * The standard verdict comes first: an operator description that only says when a route runs is
 * not a name for an exception, and a bound whose every row was published as special still has a
 * standard — its first published journey (§5.6b).
 */
export function journeyName(
  entry: RouteEntry,
  siblings: readonly RouteEntry[] = [],
  lang: Lang = "en",
): string {
  if (isStandardVariant(entry, siblings)) return "";
  const written = pickName(entry.description, lang);
  return written ? displayName(written) : variantName(entry, siblings, lang);
}

/* ------------------------------------------------------------------- labels --- */

export const OPERATOR_NAME: Record<Operator, string> = {
  KMB: translate("en", "operator.KMB"),
  LWB: translate("en", "operator.LWB"),
  CTB: translate("en", "operator.CTB"),
  NLB: translate("en", "operator.NLB"),
  GMB: translate("en", "operator.GMB"),
};

/**
 * Operator colours.
 *
 * Deliberately no green: green now means "this time is a live prediction", and a green
 * company label next to a yellow timetable time would read as a third state. Minibuses
 * therefore take the neutral treatment.
 */
const OPERATOR_STYLE: Record<Operator, string> = {
  KMB: "bg-danger-soft text-danger",
  LWB: "bg-warn-soft text-warn",
  CTB: "bg-accent-soft text-accent",
  // Lantau's own company: violet, which nothing else in the app uses for an operator.
  NLB: "bg-nlb-soft text-nlb",
  GMB: "bg-sunken text-muted",
};

export function OperatorBadge({ operator, route, compact = false }: { operator: Operator; route?: string; compact?: boolean }) {
  const { lang } = useLanguage();
  const company = routeDisplayOperator(operator, route);
  return (
    <span
      className={`inline-flex items-center rounded-md font-medium ${OPERATOR_STYLE[company]} ${
        compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
      }`}
    >
      {operatorNames([company], false, lang)}
    </span>
  );
}

/** The company colours as ink, for the joint line along the bottom of a plate. */
const OPERATOR_INK: Record<Operator, string> = {
  KMB: "var(--danger)",
  LWB: "var(--warn)",
  CTB: "var(--accent)",
  NLB: "var(--nlb)",
  GMB: "var(--muted)",
};

/**
 * Who runs this line, in the order the arrivals come: "KMB + Citybus".
 *
 * Jointly operated cross-harbour routes are published by each company separately; this is
 * the label that says the two rows a rider used to see are the same bus route.
 */
/** A stable order for company names, so a joint label does not flip between refreshes. */
const OPERATOR_ORDER: Record<Operator, number> = { KMB: 0, LWB: 1, CTB: 2, NLB: 3, GMB: 4 };

/**
 * The name of the board's centre, in the language on screen.
 *
 * Two different kinds of label arrive here: the default address, which App passes as a
 * message-table key, and a GPS fix, which is described by its own accuracy. Neither is a
 * sentence this file can translate on its own, so both are resolved here.
 */
export function positionLabel(
  position: { label: string; source?: string; accuracyM?: number },
  t: Translate,
): string {
  if (position.source === "gps" || position.source === "cached") {
    return typeof position.accuracyM === "number"
      ? t("location.mine", { metres: Math.round(position.accuracyM) })
      : position.label;
  }
  return t(position.label as MessageKey);
}

/**
 * Which companies a plate's bottom line is divided between, in the order it draws them.
 *
 * `null` when there is no line to draw: one company, or none named. No company is dropped and
 * none is repeated, so a number two companies run always gets two segments and a minibus never
 * gets a partner it does not have.
 */
export function plateCompanies(operators?: readonly Operator[]): Operator[] | null {
  if (!operators) return null;
  const companies = [...new Set(operators)].sort((a, b) => OPERATOR_ORDER[a] - OPERATOR_ORDER[b]);
  return companies.length > 1 ? companies : null;
}

/**
 * The company a plate is painted in when nothing says whose bus is next.
 *
 * The stop screen asks that question and answers it (`cycleOperator`): the plate is the
 * company working the number now. A list that has no bus in hand — search results, the line
 * page's own header — has no cycle to read, and taking the colour from whichever pattern the
 * row happens to be left one number painted half red and half blue: R8's shared journeys were
 * Citybus plates and the direct run beside them was a KMB one, for one line. So a jointly
 * operated number is painted in a fixed company's colour, the first in the app's order, and
 * the line along the plate's bottom edge says both.
 */
export function plateOperator(operator: Operator, operators?: readonly Operator[]): Operator {
  const joint = plateCompanies(operators);
  return joint ? joint[0]! : operator;
}

/**
 * The route number on its plate.
 *
 * The plate is the company's colour — the tinted ground and the ink that goes with it, as the
 * stop screen has always drawn it. One company at a time, on purpose: for a jointly operated
 * number the stop caller passes the next predicted bus's company (`cycleOperator`), or the
 * opened stop's company when no upcoming time exists. The number's own characters never need
 * to change colour to suit a two-tone ground.
 *
 * That the number is run by two companies is the line along the bottom: one segment per company,
 * hard-edged, each in its own colour. The plate is a glance, so the number's colour says whose bus
 * is coming and the line says who else runs it.
 */
export function RouteBadge({
  label,
  operator,
  operators,
}: {
  label: string;
  operator: Operator;
  operators?: readonly Operator[];
}) {
  const { lang } = useLanguage();
  const company = routeDisplayOperator(operator, label);
  const joint = plateCompanies(operators?.map(op => routeDisplayOperator(op, label)));

  return (
    <span
      className={`relative flex w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg px-1.5 py-1.5 font-mono text-[15px] font-semibold leading-none tracking-tight ${
        OPERATOR_STYLE[company]
      } ${joint ? "pb-2" : ""}`}
      title={`${label} · ${operatorNames(joint ?? [company], false, lang)}`}
    >
      {label}
      {joint && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 flex h-[3px]">
          {joint.map((company, i) => (
            <span
              key={company}
              className="h-full flex-1"
              style={{ background: OPERATOR_INK[company], opacity: i === 0 ? 0.95 : 0.62 }}
            />
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * Who runs this line, in the order the arrivals come: "KMB + Citybus".
 *
 * Jointly operated cross-harbour routes are published by each company separately; this is
 * the label that says the two rows a rider used to see are the same bus route.
 */
export function operatorNames(
  operators: readonly Operator[],
  short = false,
  lang: Lang = "en",
  route?: string | null,
): string {
  const unique = [...new Set(operators.map(op => routeDisplayOperator(op, route)))].sort((a, b) => OPERATOR_ORDER[a] - OPERATOR_ORDER[b]);
  // "KMB + CTB" rather than "KMB + Citybus": a joint label shares the row with the
  // departures that follow it, and the long form pushed them out of view. In Chinese both
  // forms are two characters, so the short one is the name itself.
  const names = unique.map((op) =>
    translate(lang, short ? (`operator.${op}.short` as const) : (`operator.${op}` as const)),
  );
  return names.join(" + ");
}

/**
 * Who runs one service, as the row should print it.
 *
 * A franchised bus is run by a company and that is the whole name. A green minibus is not: the
 * department publishes it under a region — 港島區專線小巴, 九龍區專線小巴, 新界區專線小巴 — and the
 * region is part of what distinguishes one "69" from another. "Minibus" alone was the only
 * operator label in the app that named no place, so a rider could not tell which of the routes
 * with that number was at their pole.
 */
export function operatorName(service: ServiceRef, short = false, lang: Lang = "en"): string {
  if (service.kind === "gmb") {
    const region = regionName(service.region, lang);
    if (region) return region;
  }
  return operatorNames([service.operator], short, lang, service.kind === "gmb" ? null : service.route);
}

/**
 * The department's name for a minibus region — 港島區專線小巴 / 九龍區專線小巴 / 新界區專線小巴 —
 * or null when the catalogue could not place the route.
 *
 * The region is not decoration: three regions publish a route "69", and the name is the only
 * thing on a row that says which of them is at this pole.
 */
export function regionName(region: GmbRegion | null | undefined, lang: Lang = "en"): string | null {
  return region ? translate(lang, `region.${region}` as const) : null;
}

/** The same name for a line's operators, one of which may be the minibus. */
export function lineOperatorName(
  operators: readonly Operator[],
  service: ServiceRef | null,
  short = false,
  lang: Lang = "en",
): string {
  if (service && service.kind === "gmb") return operatorName(service, short, lang);
  return operatorNames(operators, short, lang, service?.route);
}

/** Marks a departure that does not run the plain all-day pattern. */
export { isSpecialDeparture } from "@hkbus/core";

/** Who runs a single departure, when the feed names the company in the remark. */
export { operatedByRemark, runnerOf } from "@hkbus/core";

/** Departures that are special in their own right (see core). */
export { specialDepartures } from "@hkbus/core";

/** Which service_type a departure belongs to, and which ones a list holds. */
export { arrivalServiceType, arrivalServiceTypes } from "@hkbus/core";

/**
 * 3 → "3rd", 11 → "11th", 21 → "21st".
 *
 * The expanded departure list numbers itself — "Next", "Then", then "3rd departure" — and the
 * third row read "3 departure" because the number was dropped straight into an English sentence.
 * Chinese wants the bare number there (第 3 班), so the caller chooses; this only knows English.
 */
export function englishOrdinal(n: number): string {
  const teens = n % 100;
  if (teens >= 11 && teens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/**
 * One violet (or grey) label, naming its attribute.
 *
 * `◆ 走線 · 中環交易廣場開出` — the diamond and the colour say "not the ordinary bus", the first
 * word says *which* attribute is the exception, and the rest is the operator's own words. A grey
 * pill is the same shape for an attribute that is merely named (a minibus run called "Overnight
 * service"), because a name is not a warning.
 *
 * It wraps rather than truncates, except where the caller says the space is a caption column: a
 * label that hides the fact that it is a label is worse than one that takes two lines.
 */
export function MarkPill({ mark, compact = false }: { mark: LineMark; compact?: boolean }) {
  return (
    <span
      className={`inline-flex max-w-full min-w-0 items-start gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold leading-snug ${
        mark.special ? "bg-special-soft text-special" : "bg-sunken text-muted"
      }`}
    >
      <MarkContents mark={mark} compact={compact} />
    </span>
  );
}

/**
 * The inside of a mark: the diamond, the attribute it names, and the operator's words.
 *
 * Exported because the line page's switch draws its special journeys as this same mark, inside
 * a pill instead of inside `MarkPill`'s own background. One definition, so "✦ Special trip 3"
 * is one thing in the app and not two that drift: the colour and the pill's shape belong to
 * whoever is drawing, the marking belongs here.
 */
export function MarkContents({ mark, compact = false }: { mark: LineMark; compact?: boolean }) {
  return (
    <>
      {mark.special && (
        <svg
          viewBox="0 0 12 12"
          aria-hidden="true"
          className="mt-[3px] h-2.5 w-2.5 shrink-0 self-center"
          fill="currentColor"
        >
          <path d="M6 0l1.6 4.4L12 6 7.6 7.6 6 12 4.4 7.6 0 6l4.4-1.6z" />
        </svg>
      )}
      <span className={compact ? "min-w-0 truncate" : "min-w-0 break-words"}>
        {/* A mark is a sparkle and the operator's own words — "Special trip 3", "Alternate
            route", "Last bus", the name of the run. The word in front of them ("Service",
            "Pattern", "Note") named which feed the words came from, which is the app's
            business and not the rider's: what is different about the bus is what it says. */}
        {mark.text}
      </span>
    </>
  );
}

/** The marks of one departure, or of a row that has no departure to carry them. */
export function MarkPills({
  marks,
  compact = false,
}: {
  marks: readonly LineMark[];
  compact?: boolean;
}) {
  if (marks.length === 0) return null;
  return (
    <span className="flex flex-wrap items-start gap-1">
      {marks.map((mark) => (
        <MarkPill key={`${mark.reason}:${mark.text}`} mark={mark} compact={compact} />
      ))}
    </span>
  );
}

/**
 * Route codes are printed in capitals on every pole in Hong Kong ("5C", "N21A"), but
 * the minibus feed sometimes emits them in lower case — normalise so the badge column
 * reads as data, not as prose.
 */
/** A catalogue row's badge text — route codes are always printed in capitals. */
export function entryCode(entry: { code?: string | null }): string {
  return (entry.code || "").toUpperCase();
}

/** "$9.3" — every fare in the app is one decimal place and a leading dollar sign. */
export function money(amount: number): string {
  return `$${amount.toFixed(1)}`;
}

export function routeLabel(service: { kind: string; route?: string; routeCode?: string | null }): string {
  const raw = service.kind === "gmb" ? service.routeCode : service.route;
  return raw ? raw.toUpperCase() : "—";
}

/**
 * Which way a route runs — but only where a rider would read it that way.
 *
 * KMB and Citybus state a bound and their poles are labelled with it, so the word goes in
 * the subtitle. A minibus is driven by its termini, never by "outbound", and its two
 * directions are already distinguishable by the terminus pair on each row — so the label is
 * left off there. Published loops use Circular, never an artificial Outbound.
 * (The route screen still offers the Outbound/Inbound switch, because a
 * switch is a control rather than a claim, and `routeSeq` gives minibuses a real direction.)
 */
export function directionLabel(
  entry: { operator: string; direction: string } & Partial<Pick<RouteEntry, "origin" | "destination" | "stops">>,
  lang: Lang = "en",
): string {
  if (entry.operator === "GMB") return "";
  if (isCircularRoute(entry)) return translate(lang, "route.circular");
  return translate(lang, entry.direction === "O" ? "route.outbound" : "route.inbound");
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

  /*
   * Word by word, so the codes inside a sentence survive it.
   *
   * Lower-casing the whole string turned 「KMB Cycle」 into "Kmb cycle", "N21A Overnight
   * Service" into "N21a overnight service" and "HZMB PORT" into "Hzmb port" — the operator's
   * own words, reprinted with its own identifiers misspelled. A word that is a code, an
   * abbreviation or an operator's name keeps its capitals; every other word is lowered, and
   * the first one is capitalised like a sentence.
   */
  const keepCapitals = (word: string) =>
    TITLE_CASE_EXCEPTIONS.has(word.toUpperCase()) || looksLikeCode(word);
  return value
    .split(/\s+/)
    .map((word, index) => {
      if (keepCapitals(word)) return word.toUpperCase();
      const lower = word.toLowerCase();
      if (index === 0) return lower.charAt(0).toUpperCase() + lower.slice(1);
      return lower;
    })
    .join(" ");
}

/**
 * KMB publishes terminus names in full caps ("TAI PO CENTRAL"), which shouts in a
 * clean UI. Title-case a string only when it has no lowercase letters at all, so
 * properly-cased names from Citybus and the minibus feed are left untouched.
 */
const TITLE_CASE_EXCEPTIONS = new Set([
  // The operators' own names are three letters and would fail `looksLikeCode`'s length test.
  "MTR", "HKU", "IFC", "HZMB", "APM", "KMB", "LWB", "NWFB", "CTB", "GMB", "BBI",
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
  opts: { keepCode?: boolean; lang?: Lang } = {},
): string {
  if (!name) return "—";
  const raw = pickName(name, opts.lang ?? "en") || "—";
  if (opts.keepCode) return displayName(raw);
  const stripped = raw.replace(/\s*[\(（]\s*[A-Za-z]{1,4}\d{2,4}\s*[\)）]\s*$/i, "").trim();
  return displayName(stripped || raw);
}

/** Clean grouped-stop title. Native IDs stay in data/query keys, never appended to the name. */
export function clusterTitle(
  cluster: {
    name: { en: string; tc: string; sc?: string | null };
    operators: Operator[];
    members: Array<{ operator: Operator; stopId: string }>;
  },
  _ambiguous: boolean,
  lang: Lang = "en",
): string {
  return stopLabel(cluster.name, {lang});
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
 *
 * `m` and `km` in both languages: a unit is a symbol, not a word, and Hong Kong prints
 * distances this way on its own signs. It also keeps the number and the unit one token, so a
 * Chinese row does not have to choose a character width for it.
 */
export function distanceLabel(metres: number): string {
  if (!Number.isFinite(metres)) return "—";
  /*
   * Each unit is chosen by the number that will be printed, not by the one measured.
   *
   * 999.6 m rounds to "1000 m", which no sign in Hong Kong says — the next unit starts before
   * the rounding can produce a four-digit metre reading. The kilometre branch rounds first for
   * the same reason: 9,999.6 m is "10 km", not "10.0 km", because one decimal place stops
   * being information once the figure is that large.
   */
  const value = Math.max(0, metres);
  const roundedMetres = Math.round(value);
  if (roundedMetres < 1000) return `${roundedMetres} m`;
  const km = value / 1000;
  const oneDecimal = Math.round(km * 10) / 10;
  if (oneDecimal < 10) return `${oneDecimal.toFixed(1)} km`;
  return `${Math.round(km)} km`;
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

interface EtaDisplay {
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
export function etaDisplay(arrival: Arrival | null, now: number, lang: Lang = "en"): EtaDisplay {
  if (!arrival || !arrival.etaIso) {
    if (arrival?.state === "suspended") {
      return { primary: translate(lang, "eta.suspended"), secondary: null, tone: "muted" };
    }
    return { primary: translate(lang, "eta.noPrediction"), secondary: null, tone: "muted" };
  }

  /*
   * A time that has gone is not an arrival.
   *
   * The lists retire their own gone departures (`upcomingOnly`), so this is the second net: a
   * departure shown on its own — the bus a rider tapped to trace, a saved line's only bus — has
   * no list to retire it, and would otherwise print "Due" for ever, or a timetable time that is
   * two hours old. Whatever the operator last said about a bus that has left is history, and
   * this screen does not say history.
   */
  const at = Date.parse(arrival.etaIso);
  if (Number.isFinite(at) && at < now - DEPARTURE_GRACE_MS) {
    return { primary: translate(lang, "eta.noPrediction"), secondary: null, tone: "muted" };
  }

  // A timetable time is an absolute clock time and is never counted down; a prediction is.
  if (arrival.state === "scheduled") {
    return { primary: clockOf(arrival.etaIso), secondary: null, tone: "scheduled" };
  }

  const minutes = minutesUntil(arrival.etaIso, new Date(now));
  if (minutes === null) {
    return { primary: translate(lang, "eta.noPrediction"), secondary: null, tone: "muted" };
  }
  if (minutes <= 0) {
    return { primary: translate(lang, "eta.due"), secondary: clockOf(arrival.etaIso), tone: "live" };
  }
  return {
    primary: translate(lang, "eta.minutes", { n: minutes }),
    secondary: clockOf(arrival.etaIso),
    tone: "live",
  };
}

/**
 * The glyph that means "this time came from the operator's live feed".
 *
 * A broadcast signal: two waves and a dot. It sits *before* the number, so the difference
 * between a prediction and a timetable time is carried by shape and colour rather than by
 * a word — one is green with a signal, the other is yellow.
 */
export function LiveSignal({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={`inline-block h-[13px] w-[13px] shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    >
      <circle cx="3.2" cy="12.8" r="1.5" fill="currentColor" stroke="none" />
      <path d="M4.6 8.6a5.2 5.2 0 0 1 4.8 4.9" />
      <path d="M4.4 4.6a9.2 9.2 0 0 1 8.9 9" />
    </svg>
  );
}

/* --------------------------------------------------------------------- tones --- */

interface ToneClasses {
  /** Countdown / primary number. */
  text: string;
  /** Supporting line under it. */
  sub: string;
}

/**
 * One place decides how "live" and "scheduled" look, so the distinction is identical on the
 * stop list, the saved lines and inside an expanded line.
 *
 * Live: green, with the signal glyph in front of the number. Scheduled: yellow, no glyph,
 * no wording. Shape carries the live case so the pair is not colour-only; screen readers
 * get the word through `aria-label` in the components that render these.
 */
const TONE_CLASSES: Record<EtaDisplay["tone"], ToneClasses> = {
  live: { text: "text-live", sub: "text-faint" },
  scheduled: { text: "text-warn", sub: "text-warn" },
  muted: { text: "text-faint", sub: "text-faint" },
};

/** Accessible description of a time, since the visual difference is glyph + colour. */
export function etaDescription(display: EtaDisplay, lang: Lang = "en"): string {
  if (display.tone === "live") {
    return `${translate(lang, "eta.live")}, ${display.primary}`;
  }
  if (display.tone === "scheduled") {
    return `${translate(lang, "eta.scheduled")}, ${display.primary}`;
  }
  return display.primary;
}

export function toneClasses(tone: EtaDisplay["tone"]): ToneClasses {
  return TONE_CLASSES[tone];
}

/**
 * The operator's remark for one departure, when it is a remark worth printing.
 *
 * The tag is drawn in the special colour, so *what* may be a tag is not a styling decision:
 * a status line is the feed saying nothing more is coming, and printing it in violet marks
 * the ordinary service as a special one — worse than printing nothing. The classification
 * itself is `remarkKindOf` in `@hkbus/domain`, the same one the violet verdict uses, so the
 * two can never disagree about whether a sentence is about the bus or about the timetable:
 *
 *   service   printed — "Final Bus", "Departs from Exchange Square"
 *   schedule  dropped here — a weekday note describes the route, not this bus; it is printed
 *             only on a departure that is special for another reason (`departureViolet`)
 *   operator  dropped — "KMB Cycle" names the company, drawn as an operator marker
 *   status    dropped — "Scheduled Bus" is the amber state; "the final bus has departed" is
 *             the absence of a bus, not a property of one
 */
export function remarkTag(arrival: Arrival | null | undefined, lang: Lang = "en"): string | null {
  const en = arrival?.remark?.en?.trim();
  if (!en) return null;
  const kind = remarkKindOf(en);
  if (kind === "operator" || kind === "status" || kind === "schedule") return null;
  // The operator wrote this sentence in both languages, so it is printed in the one on
  // screen rather than translated here — the casing rule below is English-only anyway.
  return pickName(arrival?.remark, lang) || en;
}

/**
 * "This route only operates on Mondays to Fridays (Except Public Holidays)" -> "This route only
 * operates on Mond…"
 *
 * Counted in characters a reader sees, not in UTF-16 units: 38 of those is 19 Chinese characters,
 * and cutting a surrogate pair in half leaves a replacement glyph on the screen. English is cut
 * at a word boundary where one is close enough to the limit; Chinese has no spaces, so the cut is
 * where the count runs out.
 */
export function ellipsize(text: string, max = 38): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max).join("");
  const lastSpace = cut.lastIndexOf(" ");
  // A word boundary more than a third of the way back is worth taking: "Runs on…" reads and
  // "Runs on Mond…" does not, and the fragment that is left is still most of the sentence.
  return `${(lastSpace > max * 0.35 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * Is a line of text being cut off by its container?
 *
 * The heading of a route screen holds a destination the operator chose the length of —
 * "Kowloon Bay (Zero Carbon Building)" does not fit beside a badge on a 390 px phone. Rather
 * than guess from the character count (which depends on the font, the zoom and the language),
 * this asks the element itself: `scrollWidth` past `clientWidth` means there is something the
 * rider cannot see, and only then is a way to see it offered.
 *
 * `subject` re-measures when the screen changes underneath the hook: the same two refs are
 * reused for every route, so without it the first route's answer would stick to all of them.
 */
export function useIsClipped(
  subject: string,
  expanded: boolean,
  ...refs: Array<React.RefObject<HTMLElement | null>>
): boolean {
  const [clipped, setClipped] = React.useState(false);
  React.useEffect(() => {
    if (expanded) return; // the text is being shown in full; there is nothing to measure
    let frame = 0;
    const measure = () => {
      frame = 0;
      setClipped(
        refs.some((ref) => {
          const el = ref.current;
          if (el === null || el.clientWidth === 0) return false;
          // A single pixel is enough: the ellipsis means the browser had to drop text, and
          // on a 390 px card the difference between "fits" and "does not" is often exactly 1.
          return el.scrollWidth - el.clientWidth >= 1;
        }),
      );
    };
    // Once now, once after the next frame: the card is measured after the route's own data
    // has filled it, and a measurement taken before that says nothing about its final width.
    measure();
    const queued = requestAnimationFrame(measure);
    // A rotate or a font that finishes loading changes the width without a re-render.
    const observer = new ResizeObserver(measure);
    for (const ref of refs) if (ref.current) observer.observe(ref.current);
    window.addEventListener("resize", measure);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      cancelAnimationFrame(queued);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject, expanded]);
  return clipped;
}
