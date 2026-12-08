import {
  isSpecialDeparture,
  resolveDeparture,
  entriesOfBound,
  isStandardVariant,
  remarkKind,
  specialWords,
  type Arrival,
  type LocalizedNames,
  type RouteEntry,
  type ServiceRef,
  type StopAlternate,
} from "@hkbus/core";
import { displayName, journeyName, pickName, sentenceCase } from "./ui.js";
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
 *   it says what is different, in the operator's words. A bare violet dot leaves the rider
 *   guessing whether the bus, the route or the timetable is the exception, and a word naming
 *   which of the three feeds reported it ("Service", "Pattern", "Note") answered a question
 *   nobody asked; the pill prints the operator's own words for the difference and nothing else.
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

/** Which of the three questions a mark answers. Carried, deduped against, never printed. */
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
  /** The pole the line was published at: half of what identifies a Citybus pattern here. */
  stop: { stopId: string };
  /** The operator's own name for the run (a minibus variant), when the catalogue has one. */
  description: LocalizedNames | null;
  arrivals: readonly Arrival[];
}

export interface MarkSources {
  catalogue?: readonly RouteEntry[];
  /** The Citybus pattern this kerb belongs to, when the catalogue can name it. */
  alternate?: StopAlternate | null;
  /**
   * The Citybus pattern a single departure belongs to, read from its own `seq`
   * (`patternSeqIndex` in core). The kerb cannot answer at a stop two patterns share — an
   * ordinary 969 and its night variant standing at one kerb produced one row of unmarked times —
   * but the feed puts each bus at its own position in its own pattern's call order, which does.
   */
  patternAt?: (
    line: { operator?: string; route?: string; routeCode?: string | null; direction?: string },
    stopId: string,
    seq: number,
  ) => StopAlternate | null;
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
  // A resolved row's `siblings` can be a partial answer; the whole catalogue is the bound the
  // standard is elected from (§5.6b).
  const boundOf = (entry: RouteEntry, siblings: readonly RouteEntry[]): readonly RouteEntry[] =>
    sources.catalogue ? entriesOfBound(sources.catalogue, entry) : siblings;
  /*
   * The kerb is the only evidence there is. A Citybus kerb that belongs to one pattern names
   * that pattern for every bus standing there — the whole line is that pattern here, which is
   * why the label rides on the departures and not above them. Anywhere else the row says
   * nothing: the feed's `seq` numbers the ordinary pattern's stop list, so it cannot pick a
   * variant bus out of a shared kerb, and a violet label that might be the all-day service is
   * worse than no label.
   */
  const naming: LineMark[] = [];
  if (sources.alternate) {
    const mark = patternMarkOf(sources.alternate, lang, sources.catalogue);
    if (mark) naming.push(mark);
  }
  const own =
    line.service.kind === "kmb" && line.arrivals.length
      ? null
      : serviceMark(line.service, line.description, lang);

  const departures = line.arrivals.map((arrival) => {
    const announced =
      (arrival as Arrival & { announcedPattern?: boolean }).announcedPattern === true;
    const resolution = announced
      ? undefined
      : (arrival.resolution ??
        (sources.catalogue ? resolveDeparture(arrival, sources.catalogue) : undefined));
    const marks: LineMark[] = resolution ? [] : [...naming];
    if (announced) {
      /*
       * A restored duplicate entry speaks for its own announced native pattern. The shared
       * resolution stays on the arrival for follow/filter semantics, but it must not flatten
       * the labels back to a consensus: the whole point of showing every entry is that each
       * one names the pattern its own feed record announced.
       */
      const native = sources.catalogue
        ? resolveDeparture(
            { ...arrival, alternatives: undefined, resolution: undefined, journeyAmbiguous: false },
            sources.catalogue,
          )
        : undefined;
      if (native?.entry) {
        marks.push(...entryMarks(native.entry, boundOf(native.entry, native.siblings), lang));
      } else {
        const ownService = serviceMark(
          arrival.service,
          arrival.routeDescription ?? line.description,
          lang,
        );
        if (ownService) marks.push(ownService);
        if (sources.patternAt && arrival.seq != null) {
          const pattern = sources.patternAt(
            {
              operator: arrival.service.operator,
              route:
                arrival.service.kind === "gmb"
                  ? (arrival.service.routeCode ?? undefined)
                  : arrival.service.route,
              direction: "direction" in arrival.service ? arrival.service.direction : undefined,
            },
            arrival.stop.stopId,
            arrival.seq,
          );
          if (pattern) {
            const mark = patternMarkOf(pattern, lang, sources.catalogue);
            if (mark) marks.push(mark);
          }
        }
      }
      const note = departureMark(arrival, lang);
      if (note) marks.push(note);
      return unique(marks);
    }
    const resolved = resolution?.entry;
    if (resolved?.operator === "CTB" && resolved.variant !== undefined) {
      const pattern = patternMarkOf(
        { entry: resolved, siblings: [...boundOf(resolved, resolution!.siblings)] },
        lang,
        sources.catalogue,
      );
      if (pattern) marks.push(pattern);
    }
    if (resolved) {
      marks.push(...entryMarks(resolved, boundOf(resolved, resolution!.siblings), lang));
    }
    // NLB's variant name belongs to one bus. A row assembled from that bus must not lend
    // its name to the ordinary departures beside it.
    const description =
      arrival.service.kind === "nlb"
        ? (arrival.routeDescription ?? null)
        : (arrival.routeDescription ?? line.description);
    // A resolved minibus row has already been named (or left unnamed) from its whole published
    // bound by `entryMarks`; reading its catalogue description again would elect a second
    // verdict from the bus alone. NLB differs: `routeVariantName` is per-departure even when
    // its routeId resolves, so retain that tag on this arrival only, unless the resolved
    // catalogue has already supplied the same words.
    const service =
      resolved && arrival.service.kind !== "ctb" && arrival.service.kind !== "nlb"
        ? null
        : serviceMark(arrival.service, description, lang);
    if (
      service &&
      !(
        resolved &&
        arrival.service.kind === "nlb" &&
        marks.some((mark) => mark.text === service.text)
      )
    ) {
      marks.push(service);
    }
    /*
     * This bus's own pattern, where its sequence places it on exactly one. It joins `naming`
     * when the kerb already said the same thing (the dedupe drops the second copy), and it is
     * the only thing that marks a variant at a kerb the variant shares with the ordinary service.
     */
    if (!resolution && sources.patternAt && arrival.seq != null) {
      const pattern = sources.patternAt(
        {
          operator: arrival.service.operator,
          route:
            arrival.service.kind === "gmb"
              ? (arrival.service.routeCode ?? undefined)
              : arrival.service.route,
          direction: "direction" in arrival.service ? arrival.service.direction : undefined,
        },
        arrival.stop.stopId,
        arrival.seq,
      );
      if (pattern) {
        const mark = patternMarkOf(pattern, lang, sources.catalogue);
        if (mark) marks.push(mark);
      }
    }
    const note = departureMark(arrival, lang);
    if (note) marks.push(note);
    /*
     * Keep only marks shared by every candidate when the native call can map to more than one
     * journey. The route choices remain available elsewhere, but the stop row adds no generic
     * ambiguity-status wording.
     */
    const ambiguousJourney =
      resolution?.status === "ambiguous" || Boolean(arrival.journeyAmbiguous);
    if (ambiguousJourney) {
      // Keep only labels supported by every possible native advertisement. The representative
      // is retained for compatibility, never promoted into evidence about this bus.
      const observations = arrival.alternatives ?? [arrival];
      const candidateLists =
        resolution?.status === "ambiguous"
          ? resolution.candidates.map((entry) =>
              entryMarks(entry, boundOf(entry, resolution.siblings), lang),
            )
          : [];
      const consensus = candidateLists.length
        ? candidateLists[0]!.filter(
            (mark) =>
              mark.special &&
              candidateLists.every((list) =>
                list.some((other) => markKey(other) === markKey(mark)),
              ),
          )
        : [];
      if (
        !consensus.length &&
        resolution?.status === "ambiguous" &&
        resolution.candidates.every(
          (row) => !isStandardVariant(row, boundOf(row, resolution.siblings)),
        )
      ) {
        consensus.push({
          reason: "pattern",
          text: translate(lang, "stop.nonStandardPattern"),
          special: true,
        });
      }
      const agreed = marks.filter((mark) =>
        observations.every((observation) => {
          const ownService = serviceMark(
            observation.service,
            observation.routeDescription ?? null,
            lang,
          );
          const ownNote = departureMark(observation, lang);
          return [ownService, ownNote].some(
            (candidate) => candidate && markKey(candidate) === markKey(mark),
          );
        }),
      );
      return unique([...agreed, ...consensus]);
    }
    return unique(marks);
  });

  return { departures, row: unique([...naming, ...(own ? [own] : [])]) };
}

/**
 * What a mark reads: a sparkle where it is not the ordinary service, then its own words.
 *
 * The mark's reason no longer shows, so two marks of different reasons with the same words
 * would print the same pill twice — the reason is this app's bookkeeping, not the pill's text,
 * and cannot be what tells two of them apart.
 */
export const markKey = (mark: LineMark): string => `${mark.special ? "✦" : ""}${mark.text}`;

/**
 * The row's marks that no departure carries.
 *
 * A mark belongs on the bus it describes; where it describes the line — two Citybus patterns
 * sharing one kerb, a minibus run named for the whole route — no departure is labelled and the
 * panel prints these once. Without this the marks would vanish when the list opened.
 */
export function unclaimedMarks(marks: LineMarks): LineMark[] {
  const claimed = new Set(marks.departures.flat().map(markKey));
  return marks.row.filter((mark) => !claimed.has(markKey(mark)));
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
  /*
   * A standard row has no name (§5.6a/§5.6b), so it earns no mark. Any other row — one the feed
   * numbers as a different service/pattern, or one its words say is a different journey — wears
   * exactly one violet mark. `journeyName` is the one place that decides both the standard verdict
   * and those words; asking `isSpecialVariant` here as well used to leave a Citybus special
   * departure unnamed on the board while the same row had words in search.
   */
  const name = journeyName(entry, siblings, lang);
  if (!name) return [];
  return [
    {
      reason: entry.variant !== undefined ? "pattern" : "service",
      text: name,
      special: true,
    },
  ];
}

/**
 * The violet a *journey pill* wears, given back as a heading's mark.
 *
 * The line page has two places that can say "this is not the ordinary bus": the switch under the
 * heading, and the plate beside the company name. They used to be two answers to one question.
 * The plate asked the opened row's own code (`entryMarks`), the switch asked the ledger which
 * journey of the number is the standard one, and on a joint number the two do not agree: R8's
 * direct run is a plain `service_type` 1 for KMB and simultaneously the number's *alternate*,
 * because the journey both companies run is the standard. The plate therefore carried no violet
 * over a pill that was violet, and printed the operator's long description where the pill
 * printed "Alternate route" — one page, two verdicts, and a rider could not tell which to
 * believe.
 *
 * So the heading no longer forms its own verdict. It takes the verdict from the pill that is
 * pressed — violet exactly when that pill is violet, and nothing at all when the pressed pill is
 * the number's standard — and only then decides how many words to spend on it: the operator's
 * own description where one was published, the pill's own label where none was. A rider
 * comparing the plate with the switch now always reads the same answer about the same journey.
 */
export function journeyMark(
  journey: { reason: MarkReason | null; label: string; special: boolean },
  row: RouteEntry | null = null,
  lang: Lang = "en",
): LineMark[] {
  if (!journey.special || journey.reason === null) return [];
  /*
   * The operator's own words where it wrote any, the pill's wording where it did not: the
   * heading has room for "Lantau Link bound via Inspiration Lake" and the pill does not, and a
   * mark that says what the operator said is the point of the violet. The pill's label is the
   * fallback because it is already true of this journey — "Alternate route", "Special trip 2" —
   * so the two can differ in length but never in verdict.
   */
  const written = row ? pickName(row.description, lang) : "";
  return [
    {
      reason: journey.reason,
      text: written ? displayName(written) : journey.label,
      special: true,
    },
  ];
}

/* ------------------------------------------------------------------ attributes -- */

/** One pattern's mark: its own words, under the pattern attribute. A standard has no pill. */
function patternMarkOf(
  entry: StopAlternate,
  lang: Lang,
  catalogue?: readonly RouteEntry[],
): LineMark | null {
  const text = patternName(entry, lang, catalogue);
  return text ? { reason: "pattern", text, special: true } : null;
}

/**
 * The operator's own name for a pattern, or the plain wording when it published none.
 *
 * `displayName("")` renders the em dash a missing name is shown as, so the check is on the
 * raw string: a pattern the operator never described must fall through to "Alternate 1", not
 * to a pill reading "—".
 */
function patternName(entry: StopAlternate, lang: Lang, catalogue?: readonly RouteEntry[]): string {
  const siblings = catalogue ? entriesOfBound(catalogue, entry.entry) : entry.siblings;
  return journeyName(entry.entry, siblings, lang);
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
    if ((service.serviceType ?? 1) === 1) return null;
    /*
     * A KMB bus at a kerb is marked with the attribute alone, never its place in the series.
     * The number exists to tell two pills apart in a picker, where nothing else does; here the
     * pill rides on a bus whose own row already says where it goes and when, and KMB's
     * `service_type` — the only numbering it publishes — is a code with gaps.
     */
    return {
      reason: "service",
      text: translate(lang, "route.variant.special"),
      special: true,
    };
  }

  // A minibus says nothing in its service reference; the name of the run is the whole of it,
  // and it is the same name on the line page as on the feed, so both go through one test.
  if (service.kind === "gmb") return gmbMark(description, lang);
  if (service.kind === "nlb" && description) {
    const text = pickName(description, lang);
    if (text)
      return {
        reason: "pattern",
        text: displayName(text),
        special: remarkKind(description) === "service",
      };
  }

  return null;
}

/**
 * A green minibus's own name for the run, violet only when the name says the run is an
 * exception.
 *
 * "Special departure" and "Short working" describe a journey that differs; "Overnight
 * service" and "Supplementary service" name a run the route makes every day, and painting
 * those as a warning is what the tag used to get wrong. They are still worth printing, in
 * grey, as the operator's note on the ordinary run.
 */
function gmbMark(description: LocalizedNames | null, lang: Lang): LineMark | null {
  const text = pickName(description, lang);
  if (!text) return null;
  return {
    reason: "service",
    text: displayName(text),
    special: remarkKind(description) === "service",
  };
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
    const key = markKey(mark);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(mark);
  }
  return out;
}
