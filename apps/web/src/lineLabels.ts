import {
  isSpecialDeparture,
  isSpecialVariant,
  remarkKind,
  specialWords,
  type Arrival,
  type LocalizedNames,
  type RouteEntry,
  type ServiceRef,
  type StopAlternate,
} from "@hkbus/core";
import { displayName, pickName, sentenceCase, variantName } from "./ui.js";
import { translate, type Lang } from "./i18n.js";

/**
 * The violet labels of a line at one kerb, and the attribute each one is speaking about.
 *
 * A violet mark answers "why is this bus not the ordinary one", and there are three answers,
 * which are the three things the feeds actually publish:
 *
 *   service    the operator distinguishes the journey structurally — KMB/LWB by `service_type`,
 *              a green minibus by the name it gives the run ("Short working", 特別班次). The
 *              mark's words are the operator's own where it wrote them.
 *   pattern    Citybus publishes a number more than once, and this is not the first stop list.
 *              Either the kerb can only be that pattern's, or the pattern merely calls here.
 *   departure  the operator's remark about *this* trip: "Departs from Exchange Square",
 *              "Runs on Mondays to Fridays only" on a journey that differs.
 *
 * Two things are deliberately true of every mark:
 *
 *   it names its attribute. A bare violet pill leaves the rider guessing whether the bus, the
 *   route or the timetable is the exception; the pill prints 「走線」/"Pattern" first and the
 *   operator's words second, so the answer is in the label.
 *
 *   it rides on a departure. The label belongs to the bus it describes, not to the row: a stop
 *   is a list of times, and a heading above them says the wrong thing about the ordinary bus
 *   three rows down. Where the whole line is the exception — a minibus run the operator named
 *   for the route, a Citybus kerb only one pattern calls at — every departure carries the mark.
 *   Where the feed cannot say *which* departure it is (two Citybus patterns sharing one kerb)
 *   the marks stay on the row, because a per-bus label there would be a guess.
 *
 * The verdicts are not re-derived here. `remarkKindOf` and `isSpecialDeparture` in
 * `@hkbus/domain`, and `isSpecialVariant` in `@hkbus/core`, decide what is an exception; this
 * file only attaches the words and the attribute. One rule, one owner: the app used to keep four
 * parallel versions of that answer (`patternMark`, `patternViolet`, `departureViolet`,
 * `feedHighlights`), and beside them a fifth, `specialVerdict`, whose reasons were a second
 * vocabulary for the same question. All five are gone.
 */

/** Which attribute makes this departure different. The word the pill prints first. */
export type MarkReason = "service" | "pattern" | "departure";

export interface LineMark {
  reason: MarkReason;
  /**
   * The operator's own words for that attribute — the name of the run, the name of the
   * pattern, the remark — never a sentence the app made up. Falls back to the plain wording
   * （「特別班次」/「替代走線」) only where the operator published no name at all.
   */
  text: string;
  /**
   * True when the attribute makes the journey an exception, and so earns the violet. False for
   * an attribute that is merely *named*: a minibus run called "Overnight service" is how that
   * route always runs, and painting it as a warning is what the violet used to get wrong.
   */
  special: boolean;
}

/** Everything a mark can be built from, for a line or for a saved pin. */
export interface MarkableLine {
  service: ServiceRef;
  /** The operator's own name for the run (a minibus variant), when the catalogue has one. */
  description: LocalizedNames | null;
  arrivals: readonly Arrival[];
}

export interface MarkSources {
  /** The Citybus pattern this kerb belongs to, when the catalogue can name it. */
  alternate?: StopAlternate | null;
  /** Citybus patterns of this number that *call* here without the kerb naming them. */
  serving?: readonly StopAlternate[];
  lang?: Lang;
}

export interface LineMarks {
  /** One list per departure, index for index with `line.arrivals`. */
  departures: LineMark[][];
  /**
   * What the line is, independent of any one bus: its pattern, and its own service. Drawn where
   * there is no departure to carry the mark — a saved line with nothing predicted yet, a row
   * the operator listed without times.
   */
  row: LineMark[];
}

/**
 * Every violet mark of one line at one kerb.
 *
 * O(departures × attributes), with the pattern marks computed once for the row rather than once
 * per bus, and duplicates dropped by `reason`+`text` so two sources saying the same thing print
 * one pill.
 */
export function lineMarks(line: MarkableLine, sources: MarkSources = {}): LineMarks {
  const lang = sources.lang ?? "en";
  const patterns = patternMarks(line.service, sources, lang);
  /*
   * A kerb that only one pattern of the number calls at names every bus standing there, so the
   * mark rides on the departures. A kerb two patterns share names no single bus — the app knows
   * both call here and cannot tell which is coming — so the marks stay on the row and each
   * departure carries only what is true of that bus. Printing both patterns on all three
   * departures said the same thing three times.
   */
  const naming = sources.alternate ? patterns : [];
  const calling = sources.alternate ? [] : patterns;
  const own = serviceMark(line.service, line.description, lang);

  const departures = line.arrivals.map((arrival) => {
    const marks = [...naming];
    const service = serviceMark(arrival.service, arrival.routeDescription ?? line.description, lang);
    if (service) marks.push(service);
    const note = departureMark(arrival, lang);
    if (note) marks.push(note);
    return unique(marks);
  });

  return { departures, row: unique([...naming, ...calling, ...(own ? [own] : [])]) };
}

/**
 * The row's marks that no departure carries.
 *
 * A mark belongs on the bus it describes; where it describes the line — two Citybus patterns
 * sharing one kerb, a minibus run named for the whole route — no departure is labelled and the
 * panel prints these once. Without this the marks would vanish when the list opened.
 */
export function unclaimedMarks(marks: LineMarks): LineMark[] {
  const claimed = new Set(
    marks.departures.flat().map((mark) => `${mark.reason}|${mark.text}`),
  );
  return marks.row.filter((mark) => !claimed.has(`${mark.reason}|${mark.text}`));
}

/**
 * The marks of a catalogue row — a route page, a search result — where there are no
 * departures to carry them.
 *
 * The same two attributes as at a kerb: the pattern this row is (Citybus's second stop list,
 * or a KMB `service_type`), and, for a minibus, the name the operator gave the run. A row the
 * operator never distinguished earns nothing: an unmarked row is the ordinary journey, and
 * saying so in grey on every row would be the noise the violet was accused of.
 */
export function entryMarks(
  entry: RouteEntry,
  siblings: readonly RouteEntry[] = [],
  lang: Lang = "en",
): LineMark[] {
  const marks: LineMark[] = [];
  if (isSpecialVariant(entry)) {
    marks.push({
      // Citybus numbers its second stop list; KMB numbers its service types. The label says
      // which of the two the rider is looking at.
      reason: entry.variant !== undefined ? "pattern" : "service",
      // The operator's name for the journey where it wrote one ("經鶴咀班次"), the plain
      // wording where it did not ("Alternate 1").
      text: pickName(entry.description, lang)
        ? displayName(pickName(entry.description, lang))
        : variantName(entry, siblings, lang),
      special: true,
    });
  }
  if (entry.operator === "GMB") {
    const named = gmbMark(entry.description ?? null, lang);
    if (named) marks.push(named);
  }
  return unique(marks);
}

/* ------------------------------------------------------------------ attributes -- */

/**
 * The Citybus patterns this row is — at most one when the kerb identifies it, and every
 * alternate that calls here otherwise.
 */
function patternMarks(
  service: ServiceRef,
  sources: MarkSources,
  lang: Lang,
): LineMark[] {
  if (service.kind !== "ctb") return [];
  const entries = sources.alternate
    ? [sources.alternate]
    : (sources.serving ?? []).filter((entry) => isSpecialVariant(entry.entry));
  return entries.map((entry) => ({
    reason: "pattern" as const,
    text: patternName(entry, lang),
    special: true,
  }));
}

/**
 * The operator's own name for a pattern, or the plain wording when it published none.
 *
 * `displayName("")` renders the em dash a missing name is shown as, so the check is on the
 * raw string: a pattern the operator never described must fall through to "Alternate 1", not
 * to a pill reading "—".
 */
function patternName(entry: StopAlternate, lang: Lang): string {
  const written = pickName(entry.entry.description, lang);
  return written ? displayName(written) : variantName(entry.entry, entry.siblings, lang);
}

/**
 * The service this departure belongs to, when the operator says it is not the all-day one.
 *
 * KMB and LWB name it in `service_type` and publish no words for it, so the plain wording is
 * the honest label (「特別班次」/"Special trip"), numbered only where there is more than one.
 * A green minibus names the run in its own words instead, and those words are used as they are
 * written — including when they describe an ordinary service, which is named in grey rather
 * than marked violet.
 */
function serviceMark(
  service: ServiceRef,
  description: LocalizedNames | null,
  lang: Lang,
): LineMark | null {
  if (service.kind === "kmb") {
    const type = service.serviceType ?? 1;
    if (type === 1) return null;
    return {
      reason: "service",
      text:
        type === 2
          ? translate(lang, "route.variant.special")
          : translate(lang, "route.variant.specialN", { n: type }),
      special: true,
    };
  }

  // A minibus says nothing in its service reference; the name of the run is the whole of it,
  // and it is the same name on the line page as on the feed, so both go through one test.
  if (service.kind === "gmb") return gmbMark(description, lang);

  return null;
}

/**
 * A green minibus's own name for the run, violet only when the name says the run is an
 * exception.
 *
 * "Special departure" and "Short working" describe a journey that differs; "Overnight
 * service" and "Supplementary service" name a run the route makes every day, and painting
 * those as a warning is what the tag used to get wrong.
 */
function gmbMark(description: LocalizedNames | null, lang: Lang): LineMark | null {
  const text = pickName(description, lang);
  if (!text) return null;
  return { reason: "service", text: displayName(text), special: remarkKind(description) === "service" };
}

/** The operator's remark about one departure, when it is a remark about the journey. */
function departureMark(arrival: Arrival, lang: Lang): LineMark | null {
  if (!isSpecialDeparture(arrival)) return null;
  // A special remark that came with words is the mark's text; where the operator wrote none the
  // bus is still marked, and the plain wording says so.
  const words = specialWords(arrival, lang);
  if (!words) return null;
  return { reason: "departure", text: sentenceCase(words), special: true };
}

/** Two sources saying the same thing is one pill. First writer wins, so order is the priority. */
function unique(marks: readonly LineMark[]): LineMark[] {
  const seen = new Set<string>();
  const out: LineMark[] = [];
  for (const mark of marks) {
    const key = `${mark.reason}|${mark.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(mark);
  }
  return out;
}
