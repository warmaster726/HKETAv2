import { entriesAtCall } from "./departureResolution.js";
import { samePlace, dropCopies } from "@hkbus/domain";
import { remarkKind } from "./specials.js";

import type { Lang } from "./i18n.js";
import type { LocalizedNames, RouteEntry, RoutePattern, ServiceRef } from "./types.js";

/**
 * Does the feed *publish* this row as a journey that differs from its line?
 *
 * A number, a service type or a numbered stop list is a structural difference. An operator's
 * description is one only when its words say so: "Short working" and "not via" describe a
 * journey that differs, while "Overnight service", "Busy Hour" and "Operates on specified days
 * only" name when the ordinary route runs. Treating every description as special painted whole
 * minibus bounds violet and left them without a standard journey.
 */
export function isSpecialVariant(entry: RouteEntry): boolean {
  if (entry.special || entry.variant !== undefined) return true;
  if ((entry.serviceType ?? 1) !== 1) return true;
  return remarkKind(entry.description) === "service";
}

/** One published line bound, in the identity the feed itself uses (§1 of the logic spec). */
function boundKey(entry: RouteEntry): string {
  const operator = entry.operator === "LWB" ? "KMB" : entry.operator;
  // A minibus number is not an identity: two unrelated 69s can share it. Its own route/sequence
  // ids are the bound, and each direction's sequence has its own standard.
  if (entry.operator === "GMB") {
    return `GMB:${entry.routeId ?? ""}:${entry.routeSeq ?? ""}`;
  }
  return `${operator}:${entry.code}:${entry.direction}`;
}

/**
 * Enough of a row to tell two published journeys apart inside one bound.
 *
 * `entryKey` is the feed's service identity, but Citybus can publish the same service identity
 * twice with two different descriptions (a plain row and its Sunday running). The description is
 * part of the row that was published, so it belongs in the comparison that elects a standard.
 */
function rowIdentity(entry: RouteEntry): string {
  return [
    entryKey(entry),
    entry.description?.en ?? "",
    entry.description?.tc ?? "",
    entry.description?.sc ?? "",
    entry.stops?.join(",") ?? "",
  ].join("|");
}

/** Every published journey of the same line bound, not merely the rows a search happened to return. */
export function entriesOfBound(routes: readonly RouteEntry[], entry: RouteEntry): RouteEntry[] {
  const key = boundKey(entry);
  return routes.filter((row) => boundKey(row) === key);
}

/**
 * Is this the bound's standard journey?
 *
 * The feed's own plain row is the standard where it publishes one. Some bounds publish only
 * exceptional rows — a lone minibus "Special departure", a holiday racecourse service, NLB 7S —
 * and a page that called every one of them special would have no standard at all. There the
 * operator's own order decides: the first published service type, pattern number or route id is
 * that bound's baseline, and the later journeys are the exceptions from it. No new bus, stop
 * list or timetable is invented; the standard is always one of the published rows.
 *
 * `siblings` must be the complete bound (`entriesOfBound`), not a search result limited to six
 * rows. An isolated row is its own bound and is therefore its own standard.
 */
export function isStandardVariant(
  entry: RouteEntry,
  siblings: readonly RouteEntry[] = [],
): boolean {
  const found = entriesOfBound(siblings, entry);
  const bound = [...found];
  const key = rowIdentity(entry);
  if (!bound.some((row) => rowIdentity(row) === key)) bound.push(entry);

  const plain = bound.filter((row) => !isSpecialVariant(row));
  if (plain.length > 0) return plain.some((row) => rowIdentity(row) === key);

  const ordered = bound
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        (a.row.serviceType ?? 1) - (b.row.serviceType ?? 1) ||
        (a.row.variant ?? 0) - (b.row.variant ?? 0) ||
        (a.row.routeId ?? 0) - (b.row.routeId ?? 0) ||
        (a.row.routeSeq ?? 0) - (b.row.routeSeq ?? 0) ||
        a.index - b.index ||
        rowIdentity(a.row).localeCompare(rowIdentity(b.row)),
    );
  return ordered.length > 0 && rowIdentity(ordered[0]!.row) === key;
}

/**
 * The operator's remark for one service pattern, in the language on screen.
 *
 * A Citybus number runs the same code at different hours — 「只限星期一至五早上繁忙時間」,
 * "Express, school days only" — and the remark is the only thing separating the two rows a
 * rider is choosing between. It was printed as the operator wrote it, in English, whatever the
 * language setting said; the build now carries the Chinese alongside it, and this picks the
 * one the screen is speaking. Where no Chinese was published the English is shown: a remark a
 * rider can read beats a blank line.
 */
export function patternNote(pattern: RoutePattern | undefined, lang: Lang = "en"): string {
  if (!pattern) return "";
  const wanted = lang === "tc" ? pattern.noteTc || pattern.note : pattern.note;
  return (wanted ?? "").trim();
}

/** A variant's identity, before it is put into words. */
export type VariantKind =
  | { kind: "standard" }
  | { kind: "journey"; n?: number }
  | { kind: "alternate"; n?: number }
  | { kind: "special"; n?: number };

/**
 * Which kind of variant an entry is, and whether it needs its number to stay distinguishable.
 *
 * Separated from the wording because the wording is now said in more than one language: the
 * app translates these three cases rather than parsing `variantLabel`'s English back out. The
 * classification — and its collision rule — lives here once, so both languages agree.
 */
export function variantKind(entry: RouteEntry, siblings: readonly RouteEntry[] = []): VariantKind {
  const ofNumber = (row: RouteEntry): boolean =>
    row.operator === entry.operator && row.code === entry.code && row.direction === entry.direction;

  if (entry.special && entry.operator === "NLB") {
    const specials = siblings.filter((row) => ofNumber(row) && row.special);
    const ordered = [...specials].sort((a, b) => (a.routeId ?? 0) - (b.routeId ?? 0));
    const index = ordered.findIndex((row) => entryKey(row) === entryKey(entry));
    return { kind: "special", n: index < 0 ? 1 : index + 1 };
  }

  if (entry.variant !== undefined) {
    const alternates = siblings.filter((row) => ofNumber(row) && row.variant !== undefined);
    const n = ordinalAmong(entry, alternates, (row) => row.variant ?? 0);
    return n === undefined ? { kind: "alternate" } : { kind: "alternate", n };
  }

  if (entry.special) return { kind: "special" };
  if ((entry.operator === "GMB" || entry.operator === "NLB") && isSpecialVariant(entry)) {
    const named = siblings.filter((row) => ofNumber(row) && isSpecialVariant(row));
    const n = ordinalAmong(entry, named, (row) => row.routeId ?? 0);
    return n === undefined ? { kind: "alternate" } : { kind: "alternate", n };
  }
  if ((entry.serviceType ?? 1) === 1) return { kind: "standard" };

  const specials = siblings.filter((row) => ofNumber(row) && (row.serviceType ?? 1) !== 1);
  const n = ordinalAmong(entry, specials, (row) => row.serviceType ?? 1);
  return n === undefined ? { kind: "special" } : { kind: "special", n };
}

/** A stable visible ordinal among peers, never the operator's opaque native ID. */
function ordinalAmong(
  entry: RouteEntry,
  peers: readonly RouteEntry[],
  code: (row: RouteEntry) => number,
): number | undefined {
  if (peers.length < 2) return undefined;
  const ordered = [...peers].sort((a, b) => code(a) - code(b));
  const index = ordered.findIndex((peer) => entryKey(peer) === entryKey(entry));
  return index < 0 ? undefined : index + 1;
}

/**
 * What to call this variant, in words a rider can act on.
 *
 * "Special" and "Special 3" told nobody anything, and on a phone they were the only content
 * of a violet pill. "Special trip" is the plain wording. The destination is *not* repeated
 * in the label: a variant's row already ends at the variant's own terminus ("Kai Tak Cruise
 * Terminal"), so a tag reading "To Kai Tak Cruise Terminal" beside it is noise.
 *
 * Where a number runs more than one special journey, each carries its place in that series —
 * "Special trip 1", "Special trip 2" — so a picker never offers two identical pills. The number
 * counts the journeys the app shows, in the operator's order (`ordinalAmong`); it is not KMB's
 * `service_type`, which is a code with gaps and no meaning to a rider, and it is not a name,
 * because KMB's open data publishes none.
 *
 * `siblings` is every entry of the same operator, number and direction, which is what makes
 * that numbering possible.
 */
export function variantLabel(entry: RouteEntry, siblings: readonly RouteEntry[] = []): string {
  // Citybus publishes no service types; what it does publish is a second stop list for a
  // number, which the build turns into a second row. Calling it a "special trip" would claim
  // a reason the data does not give — all that is known is that the stops differ, so that is
  // what the label says, and the build names the stop that differs when it can. Two patterns
  // of one number that call at the *same* termini differ only in the middle, so "Alternate
  // route" twice over would leave a rider with two identical pills and no way to tell which
  // one passes their stop: the number stays as a fallback.
  const kind = variantKind(entry, siblings);
  if (kind.kind === "alternate") {
    return kind.n !== undefined ? `Alternate ${kind.n}` : "Alternate route";
  }
  // The ordinary service is unnamed: no "Standard" and no stand-in for it.
  if (kind.kind === "standard") return "";
  if (kind.kind === "journey") return kind.n !== undefined ? `Journey ${kind.n}` : "Journey";
  return kind.n !== undefined ? `Special trip ${kind.n}` : "Special trip";
}

/**
 * The identity of one published service, as a string.
 *
 * Everything that distinguishes two catalogue rows goes in: operator, number, direction, and
 * then whichever of KMB's `service_type`, the minibuses' numeric ids or Citybus's pattern
 * number the row uses. It is the value two rows must share to be the same service, and it is
 * what the app uses as a list key.
 *
 * It exists because the key was built by hand in two places and one of them left `variant`
 * out. A Citybus number with several patterns therefore produced several rows with the *same*
 * React key — 7 inbound alone has three — and React, reconciling by key, left the old rows in
 * the search panel when the query changed. Typing "78" showed 7 above the results.
 */
export function entryKey(entry: RouteEntry): string {
  return [
    entry.operator,
    entry.code,
    entry.direction,
    entry.serviceType ?? "",
    entry.routeId ?? "",
    entry.routeSeq ?? "",
    entry.variant ?? "",
  ].join(":");
}

/** The same service identity: operator, code, direction and variant. */
function sameService(a: RouteEntry, b: RouteEntry): boolean {
  return (
    a.operator === b.operator &&
    a.code === b.code &&
    a.direction === b.direction &&
    (a.serviceType ?? 0) === (b.serviceType ?? 0) &&
    (a.routeSeq ?? 0) === (b.routeSeq ?? 0) &&
    (a.variant ?? 0) === (b.variant ?? 0)
  );
}

/** What a kerb says about the pattern a bus of that number is running. */
export interface StopAlternate {
  /** The pattern row: operator, number, direction and `variant`. */
  entry: RouteEntry;
  /** Every row of that number and direction, ordinary first — for the label. */
  siblings: RouteEntry[];
}

/**
 * Which pattern of a Citybus number this kerb belongs to, if the kerb itself says.
 *
 * The stop screen asks a question the line screen does not: standing here, which buses of
 * this number can arrive? Citybus answers it for stops but not for departures — every
 * departure of a number carries the *direction's* destination, so 7 outbound reports
 * "Central (Ferry Piers)" whether the bus terminates at the ferry piers or at the bus terminus
 * two hundred metres away, and 6 inbound reports one destination across four patterns. The
 * destination is therefore no evidence at all, and neither is the operator's remark field,
 * which on Citybus only ever names a joint operator ("KMB Cycle").
 *
 * What is evidence is the kerb. The build works out, per number and direction, the stops only
 * one pattern calls at (`onlyStops`); a bus of that number standing at one of them can only be
 * that pattern. So this index is keyed on the stop, and it answers for the whole line at that
 * kerb — which is what the kerb alone knows. A kerb the ordinary service also calls at answers
 * nothing here; `patternSeqIndex` below asks the departure instead, and the two together cover
 * what the feed actually publishes. Everywhere else it
 * answers nothing, and the row carries no badge: a violet label that might be the ordinary
 * service is worse than no label, which is the rule the KMB side settled in round 24.
 *
 * KMB and the minibuses are absent on purpose: their variants are per departure, and the stop
 * screen marks them from the feed's own `service_type`.
 */
export function alternateIndex(routes: readonly RouteEntry[]): (
  line: {
    operator?: string;
    route?: string;
    routeCode?: string | null;
    direction?: string;
  },
  stopId: string,
) => StopAlternate | null {
  const byLine = new Map<string, RouteEntry[]>();
  for (const entry of routes) {
    if (entry.variant === undefined) continue;
    const key = `${entry.operator}:${entry.code}:${entry.direction}`;
    byLine.set(key, [...(byLine.get(key) ?? []), entry]);
  }
  // `null` is a real answer: two patterns claiming the same kerb would stop it being evidence,
  // and a value that can be null says so in the type rather than through a cast.
  const at = new Map<string, StopAlternate | null>();
  for (const [key, variants] of byLine) {
    const [operator, code, direction] = key.split(":");
    const siblings = routes.filter(
      (row) => row.operator === operator && row.code === code && row.direction === direction,
    );
    for (const entry of variants) {
      for (const stopId of entry.onlyStops ?? []) {
        const stopKey = `${key}:${stopId}`;
        // Two patterns of one number cannot both be the only caller at a kerb; if the data
        // ever said so, the kerb would stop being evidence and neither would be marked.
        if (at.has(stopKey)) at.set(stopKey, null);
        else at.set(stopKey, { entry, siblings });
      }
    }
  }
  return (line, stopId) => {
    if ((line.operator !== "CTB" && line.operator !== "NLB") || !line.route) return null;
    const found = at.get(`${line.operator}:${line.route}:${line.direction}:${stopId}`);
    return found ?? null;
  };
}

/**
 * Which pattern of a Citybus number a single departure belongs to, read from its own sequence.
 *
 * The kerb says what `alternateIndex` can say: at a stop only one pattern calls at, every bus
 * standing there is that pattern. At a stop two patterns share it says nothing — and that is the
 * common case, which left a kerb served by an ordinary 969 and its night variant with one row of
 * times, none of them marked.
 *
 * The feed answers anyway, one row at a time. Every Citybus prediction carries `seq`, the
 * position of this kerb in the sequence of *that bus's* pattern: at Tin Shui Wai Park the
 * ordinary 969 reports 8 and the night variant reports 16, because the night service calls at
 * seven more kerbs before it gets there. The build already knows each pattern's call order, so a
 * departure can be placed on the pattern whose list has this kerb at that position.
 *
 * Two rules keep it evidence rather than a guess. A position that fits more than one pattern
 * answers nothing — the patterns that share a prefix are indistinguishable here, and the app says
 * so by staying quiet. And the ordinary pattern is never returned: a bus of the plain service is
 * not an alternative to itself.
 */
export function patternSeqIndex(
  routes: readonly RouteEntry[],
): (
  line: { operator?: string; route?: string; routeCode?: string | null; direction?: string },
  stopId: string,
  seq: number,
) => StopAlternate | null {
  const byLine = new Map<string, RouteEntry[]>();
  for (const entry of routes) {
    if (entry.operator !== "CTB" || !entry.stops?.length) continue;
    const key = `${entry.operator}:${entry.code}:${entry.direction}`;
    byLine.set(key, [...(byLine.get(key) ?? []), entry]);
  }
  const siblingsOf = new Map<string, RouteEntry[]>();
  for (const entry of routes) {
    const key = `${entry.operator}:${entry.code}:${entry.direction}`;
    siblingsOf.set(key, [...(siblingsOf.get(key) ?? []), entry]);
  }
  return (line, stopId, seq) => {
    if (line.operator !== "CTB" || !line.route || seq <= 0) return null;
    const key = `CTB:${line.route}:${line.direction}`;
    const patterns = byLine.get(key);
    if (!patterns) return null;
    const fits = entriesAtCall(patterns, stopId, seq);
    // No pattern has this kerb at that position (the sequence came from somewhere else), or two
    // patterns do and the position cannot tell them apart.
    if (fits.length !== 1) return null;
    const entry = fits[0]!;
    if (entry.variant === undefined) return null;
    return { entry, siblings: siblingsOf.get(key) ?? [entry] };
  };
}

/**
 * The number that names a row's pattern within its route number, or null for the plain one.
 *
 * The two operators name patterns in two currencies — KMB a `service_type`, Citybus a `variant`
 * — and the rest of the app needs one. Nothing is lost by treating them alike here: no row
 * carries both, because a number is built from one operator's feed.
 */
export function patternKey(entry: RouteEntry): number | null {
  if (entry.variant !== undefined) return entry.variant;
  const type = entry.serviceType ?? 1;
  return type === 1 ? null : type;
}

/**
 * The stops that make a pattern itself: the ones it calls at and no sibling does.
 *
 * This is the evidence a route-level probe can use. Citybus publishes no "which patterns are
 * out today" answer, but a prediction at a stop only one pattern serves is proof that pattern
 * is running — and, just as usefully, no prediction there is the closest thing to proof it is
 * not. A stop shared with the ordinary pattern proves nothing, which is why the pattern's own
 * stops are what to ask about.
 *
 * Two stops, spread across the journey: one is enough in theory, but a single stop can be
 * skipped by the operator's feed without the pattern being withdrawn.
 */
export function uniqueStopsOf(
  entry: RouteEntry,
  siblings: readonly RouteEntry[],
  limit = 2,
): string[] {
  const shared = new Set<string>();
  for (const sibling of siblings) {
    if (
      sibling === entry ||
      (sibling.variant === entry.variant && sibling.operator === entry.operator)
    ) {
      continue;
    }
    for (const stopId of sibling.stops ?? []) shared.add(stopId);
  }
  const own = (entry.stops ?? []).filter((stopId) => !shared.has(stopId));
  if (own.length <= limit) return own;
  // The ends of the unique run, not its middle: the middle of a detour is the part most likely
  // to be served by a later change to the pattern.
  return [own[0]!, ...own.slice(-(limit - 1))];
}

/**
 * Every published variant of `entry` — same operator, same number, same direction.
 *
 * Ordinary service first, then special variants in ascending `service_type`, so the chip
 * row never leads with the exception. When an operator publishes only one variant the
 * result is that single entry, and the UI shows no picker at all.
 *
 * Minibus numbers are shared: `69` is a Cyberport–Quarry Bay route *and* a Laguna City–Kowloon
 * City one, run by different operators under one number. Those are not variants of each
 * other, so a line is scoped to its own `routeId` and the picker stays empty rather than
 * offering three pills that all describe the ordinary service.
 */
export function routeVariants(routes: readonly RouteEntry[], entry: RouteEntry): RouteEntry[] {
  const variants = routes.filter(
    (r) =>
      r.operator === entry.operator &&
      r.code === entry.code &&
      r.direction === entry.direction &&
      (entry.operator === "NLB" || entry.routeId === undefined || r.routeId === entry.routeId),
  );

  const seen = new Set<string>();
  const unique = variants.filter((r) => {
    const key = `${r.serviceType ?? 0}:${r.routeSeq ?? 0}:${r.variant ?? 0}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  unique.sort(
    (a, b) => (a.serviceType ?? 1) - (b.serviceType ?? 1) || (a.variant ?? 0) - (b.variant ?? 0),
  );
  return unique.length > 0 ? unique : [entry];
}

/**
 * The same line in the opposite direction.
 *
 * The same variant is preferred, so a rider looking at the special departure outbound sees
 * the special departure inbound. If that pairing was never published, the ordinary service
 * of the other direction is offered instead — better a related route than a dead button.
 */
export function oppositeDirection(
  routes: readonly RouteEntry[],
  entry: RouteEntry,
): RouteEntry | null {
  const other = routes.filter(
    (r) =>
      r.operator === entry.operator &&
      r.code === entry.code &&
      r.direction !== entry.direction &&
      samePattern(r, entry),
  );
  if (other.length === 0) return null;

  /*
   * The best answer is the journey that mirrors this one — it ends where this one starts and
   * starts where this one ends. Termini are the only way to say that, and they matter where a
   * number has more than two journeys: 3M's inbound is both "Mui Wo Ferry Pier > Tung Chung
   * Station Bus Terminus" and "Mui Wo (from Pui O) > Tung Chung Station Bus Terminus", and the
   * mirror of the outbound is the first, which is the one a rider means by "the other way".
   */
  const mirror = other.find(
    (r) => samePlace(r.destination, entry.origin) && samePlace(r.origin, entry.destination),
  );
  if (mirror) return mirror;

  return (
    other.find((r) => (r.serviceType ?? 1) === (entry.serviceType ?? 1)) ??
    other.find((r) => (r.serviceType ?? 1) === 1) ??
    other[0] ??
    null
  );
}

/**
 * Are two published rows the same pattern, running the other way?
 *
 * Whichever field carries the direction differs between operators, and it is *one* of exactly
 * two structural ids: a minibus keeps one `routeId` across both directions and numbers the
 * directions with `routeSeq` (1 runs one way, 2 runs back), while a bus keeps one `routeSeq`
 * (usually none at all, hence the zero) and gives each bound its own `routeId` — New Lantao Bus
 * does this, and only this, which is why "11" is four routeIds for two directions.
 *
 * So two rows pair when either of those ids is shared. The direction filter has already done
 * the rest of the work, and a shared code is required before this is even asked. The previous
 * version asked only the minibus's question, which no NLB row could ever answer: every entry
 * has a routeId, so the Outbound/Inbound switch on an NLB line was two pills that did nothing.
 */
function samePattern(a: RouteEntry, b: RouteEntry): boolean {
  if ((a.routeSeq ?? 0) === (b.routeSeq ?? 0)) return true;
  return a.routeId !== undefined && a.routeId === b.routeId;
}

/** Is `candidate` the entry currently being viewed? */
export function isCurrentEntry(candidate: RouteEntry, entry: RouteEntry): boolean {
  return sameService(candidate, entry);
}

/* --------------------------------------------------- variants at a single stop -- */

/** The service_type a departure belongs to; 1 where the operator does not split them. */
export function arrivalServiceType(arrival: {
  service: { kind: string; serviceType?: number };
}): number {
  return typeof arrival.service.serviceType === "number" ? arrival.service.serviceType : 1;
}

/**
 * Which service types a stop's departures actually carry.
 *
 * KMB can publish the same bus at a stop under both `service_type` 1 and 2 (5C at Star
 * Ferry does exactly this, with identical times), and it can also publish a special
 * departure that runs only once. A variant control is only worth showing where the list
 * really holds more than one service type.
 */
export function arrivalServiceTypes(
  arrivals: readonly {
    service: { kind: string; serviceType?: number };
    alternatives?: readonly { service: { kind: string; serviceType?: number } }[];
  }[],
): number[] {
  return [
    ...new Set(
      arrivals.flatMap((arrival) => (arrival.alternatives ?? [arrival]).map(arrivalServiceType)),
    ),
  ].sort((a, b) => a - b);
}

/**
 * One representative entry per service type published for this line.
 *
 * The route screen offers a switch between the special journeys for the *line*, not for one direction
 * of it, so the switch stays put when the direction changes. Where a variant exists in only
 * one direction, its representative is the row from that direction — choosing it is what
 * takes you there.
 */
export function variantChoices(routes: readonly RouteEntry[], entry: RouteEntry): RouteEntry[] {
  const sameLine = routes.filter(
    (r) =>
      r.operator === entry.operator &&
      r.code === entry.code &&
      (r.routeSeq ?? 0) === (entry.routeSeq ?? 0),
  );
  const types = [...new Set(sameLine.map((r) => r.serviceType ?? 1))].sort((a, b) => a - b);

  return types
    .map(
      (type) =>
        sameLine.find((r) => (r.serviceType ?? 1) === type && r.direction === entry.direction) ??
        sameLine.find((r) => (r.serviceType ?? 1) === type) ??
        null,
    )
    .filter((r): r is RouteEntry => r !== null);
}

/**
 * The entries for both directions of the variant on screen.
 *
 * A direction that was never published for this variant falls back to the ordinary service
 * of that direction, so the Outbound/Inbound switch is never a dead end while a bus still
 * runs that way. A null means the operator runs this line one way only.
 */
export function directionChoices(
  routes: readonly RouteEntry[],
  entry: RouteEntry,
): { O: RouteEntry | null; I: RouteEntry | null } {
  const other = oppositeDirection(routes, entry);
  const pick = (direction: "O" | "I"): RouteEntry | null =>
    entry.direction === direction ? entry : other?.direction === direction ? other : null;

  return { O: pick("O"), I: pick("I") };
}

/* ------------------------------------------------------ shadow service types -- */

/** Compatibility adapter: all copy reconciliation belongs to the shared domain builder. */
export function dropShadowVariants<
  T extends {
    service: ServiceRef;
    etaIso: string | null;
    state: string;
    stop: { stopId: string };
    destination: LocalizedNames;
    seq?: number | null;
  },
>(arrivals: readonly T[]): T[] {
  return dropCopies(arrivals);
}
