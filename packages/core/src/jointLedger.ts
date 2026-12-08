import { haversineMeters } from "./geo.js";
import { normalizeTerminus } from "./joint.js";
import { runtimeReferenceTables, type RuntimeReferenceTables } from "./referenceData.js";
import type { LocalizedNames, Operator } from "./types.js";

/**
 * One jointly operated route number, read as one line rather than as two companies' rows.
 *
 * The problem this file answers is not "are these two rows the same route" — `joint.ts`
 * already decides that for a *pair* of rows, from the number and the terminus. It is the
 * problem one step later, and it is a different one: the two companies do not publish the
 * same *journeys*. They split the number into different directions, and they disagree about
 * what counts as an ordinary run:
 *
 *   bounds    101's KMB "O" is Kwun Tong to Kennedy Town; Citybus's "I" is the same trip.
 *             The letters are per-company, so a screen that pairs rows by direction pairs
 *             the wrong ones. 110 is worse: KMB publishes one circular journey where Citybus
 *             publishes two directions, so there is no letter of KMB's to pair with either.
 *
 *   patterns  101 runs four KMB `service_type`s and one Citybus stop list; 171 runs three and
 *             three; 307 runs two and two that are not the same two. A rider standing at a
 *             pole shared by both companies should see one list of "which journey", with a
 *             note of who runs each — not KMB's list next to Citybus's list with no
 *             correspondence between them.
 *
 * So this file produces the thing the screens should be reading: **axes** (the directions the
 * number actually runs, named by their termini and not by anybody's letter) and **entries**
 * (the journeys within an axis, with every company's realisation of that journey folded into
 * one record). A mismatch never produces a second entry: it produces *one* entry whose
 * `agreement` says the two companies' versions of it are not identical, and whose
 * `difference` names the stops where they part.
 *
 * The two remaps, in the order they happen:
 *
 *   bounds    A journey is placed on an axis by where it starts and where it ends — the
 *             kerbs, matched across companies by position, not the name and not the letter.
 *             That is what makes the lettering swap disappear and what puts a return trip the
 *             operator filed under the outbound letter on its own axis: the letter is read
 *             as an alias of an axis, never as its identity.
 *
 *   patterns  Within an axis, journeys are grouped by what they call at: how much of each
 *             other's stop list they cover, and how much of the order they agree on. The
 *             ordinary runs are paired first, then the specials are merged while each side's
 *             group still covers the other's. Two companies' versions of one journey that
 *             do not quite agree are one entry marked `differs`.
 *
 * Loops are handled by measurement rather than by name. "Circular" is a word in one feed and
 * not the other, so a loop is derived from geometry — a journey whose last kerb is its first —
 * and then measured against the number's other axes: a loop that covers both of them is a
 * realisation of both (110's KMB circular serves Citybus's two directions), while one that
 * covers neither keeps an axis of its own. The word in the destination is never consulted.
 *
 * Nothing here reads the clock, the network, or the order the rows arrive in. The same
 * journeys in any order produce the same ledger, which is what lets a screen compute it per
 * render and lets a test compare two runs.
 */

/* --------------------------------------------------------------- the input --- */

/** Where a stop is, and what it is called, as far as the ledger needs to know. */
export interface StopPosition {
  lat: number;
  lng: number;
  /** The directory's name for the kerb. Used only to label a place in `difference`. */
  name?: LocalizedNames;
}

/** The stop directory, as the ledger asks it questions. */
export type StopLookup = (operator: Operator, stopId: string) => StopPosition | undefined;

/**
 * One journey of one company, as published.
 *
 * `stops` is the operator's own stop ids in call order — the only thing the ledger compares
 * journeys on. `origin` and `destination` are carried for display; they are *not* used to
 * decide which axis a journey belongs to when its stops are known.
 */
export interface JointJourney {
  operator: Operator;
  code: string;
  /** The company's own direction letter. Read as an alias of an axis, never as its identity. */
  direction: "O" | "I";
  /** KMB/LWB only: the service type that tells one journey of a number from another. */
  serviceType?: number;
  /** Citybus only: which of the number's stop lists this is, when it runs more than one. */
  variant?: number;
  origin: LocalizedNames;
  destination: LocalizedNames;
  stops: readonly string[];
}

/** The knobs, with the values measurement chose. See `scripts/joint-audit.mts`. */
export interface JointLedgerOptions {
  stopAt: StopLookup;
  /** Metres within which two companies' kerbs are the same place. */
  placeToleranceM?: number;
  /** Metres within which a journey's last kerb counts as its first: a loop. */
  loopToleranceM?: number;
  /** Share of an axis a loop must call at before it serves that axis. */
  loopCoversAxis?: number;
  /** Score at which two companies' versions of a journey are the same journey. */
  sameBar?: number;
  /** Score at which they are still worth calling one entry, marked as differing. */
  mergeBar?: number;
  /** Score at which two journeys are running the same direction of the same number. */
  axisBar?: number;
  /**
   * Optional source-backed identity gate for production joint lines. When supplied, a geometry
   * score can describe a proved pair's differences but cannot create a pair; rejected or unknown
   * identities remain separate entries. Omit only for offline geometry audits and synthetic tests.
   */
  sameJourney?: (route: string, a: string, b: string) => boolean;
}

/**
 * Two companies stop on opposite sides of the same road, and Citybus and KMB poles for one
 * interchange are routinely 40–70 m apart; consecutive stops on one street are rarely closer
 * than 150 m. 100 m sits between the two and is the number the audit measured against.
 */
const PLACE_TOLERANCE_M = 100;

/** A loop's return kerb is often the *opposite* side of its own terminus, so this is wider. */
const LOOP_TOLERANCE_M = 150;

/** A loop that calls at this much of an axis is serving that axis. Measured, see the audit. */
const LOOP_COVERS_AXIS = 0.6;

/**
 * Scoring two journeys against each other gives one number in [0, 1] that is the *weakest* of
 * three readings: how much of the order they agree on, and how much of each other's stop list
 * each covers. Two ordinary runs of one number score above 0.9; a short-working against its
 * parent scores around 0.8 on order and much lower on coverage.
 */
const SAME_BAR = 0.9;
const MERGE_BAR = 0.75;

/**
 * Lower than the entry bar, because the question is smaller: a short-working that starts a
 * third of the way along its parent's road agrees with it on order and on very little else,
 * and it still belongs on its parent's axis.
 */
const AXIS_BAR = 0.6;

/* -------------------------------------------------------------- the output --- */

/** A place: one kerb, or the several kerbs two companies use for it. */
export interface JointPlace {
  /** Stable within one ledger: the smallest `operator:stopId` in the cluster. */
  id: string;
  /** The directory's name for that kerb, for labels. */
  name: LocalizedNames;
  /** Every `operator:stopId` that is this place. */
  kerbs: string[];
  /** Where it is. NaN when the directory had no coordinates for any of its kerbs. */
  lat: number;
  lng: number;
}

/** One company's version of one journey. */
export interface JointRealisation {
  /** `KMB:O:1`, `CTB:I:`, `CTB:O:v2` — the company's own identity, spelled once. */
  key: string;
  operator: Operator;
  direction: "O" | "I";
  serviceType?: number;
  variant?: number;
  /** The journey's own termini, as the company wrote them. */
  origin: LocalizedNames;
  destination: LocalizedNames;
  /** Stop ids in call order, operator-native. */
  stops: readonly string[];
  /** The same calls as places, which is what makes two companies comparable. */
  places: readonly string[];
  /** True when this journey leaves from the kerb it arrives at. */
  loop: boolean;
}

/**
 * A direction of a jointly operated number.
 *
 * Named by its ends, never by a letter: `from`/`to` are places, and `aliases` record what each
 * company calls this direction — which is how "the lettering is swapped on 101" stops being a
 * special case and becomes a fact about the number.
 */
export interface JointAxis {
  id: string;
  code: string;
  kind: "bound" | "loop";
  from: JointPlace;
  to: JointPlace;
  /** What each company calls this axis: `{ KMB: ["O"], CTB: ["I"] }`. */
  aliases: Partial<Record<Operator, Array<"O" | "I">>>;
  /** True when the number also runs the opposite of this axis. */
  hasOpposite: boolean;
  /** True when a circular journey serves this axis instead of a bound of its own. */
  servedByLoop: boolean;
  realisations: readonly JointRealisation[];
}

/** One journey of a jointly operated number, with every company's version of it. */
export interface JointEntry {
  id: string;
  axis: string;
  kind: "ordinary" | "special";
  /**
   * How well the companies agree about this journey.
   *
   * `same`    both run it, with the same stops in the same order.
   * `differs` both run it, and do not quite agree — `difference` says where.
   * `sole`    only one company runs it; the other has no times for it and says so.
   */
  agreement: "same" | "differs" | "sole";
  /** The number each company gives this journey (service type, or Citybus's stop-list number). */
  numbering: Partial<Record<Operator, number>>;
  /** What each company calls it, where the operator published a name for it. */
  realisations: readonly JointRealisation[];
  /** Where the companies part company, when they do. */
  difference?: {
    /** Places the first company calls at and the second does not, in call order. */
    onlyA: string[];
    /** The same the other way round. */
    onlyB: string[];
    /** Share of the longer stop list that both call at in the same order, 0–1. */
    order: number;
  };
}

export interface JointLedger {
  code: string;
  places: readonly JointPlace[];
  axes: readonly JointAxis[];
  entries: readonly JointEntry[];
}

/* ------------------------------------------------------------- the mapping --- */

/** Which journey of one company a row is: the key every screen and test can talk in. */
export function realisationKey(journey: {
  operator: Operator;
  direction: "O" | "I";
  serviceType?: number;
  variant?: number;
}): string {
  if (journey.variant !== undefined)
    return `${journey.operator}:${journey.direction}:v${journey.variant}`;
  const type = journey.serviceType ?? 1;
  return `${journey.operator}:${journey.direction}:${type}`;
}

/**
 * Cached lookup indexes for the currently installed generated relationship table.
 *
 * The pairing itself is offline work: it needs both companies' stop lists and the distance
 * between their kerbs. The screens cannot wait for that, and they must not answer differently
 * from the line page, so the pairs are generated (`scripts/joint-audit.mts --tables`) and
 * published as reference data. Rebuild the tiny derived sets only when the active snapshot
 * changes; the pairing algorithm remains code.
 */
let indexedPairs: RuntimeReferenceTables["jointJourneyPairs"] | null = null;
let sameJourney: ReadonlySet<string> = new Set();
let hasTwin: ReadonlySet<string> = new Set();

function relationshipIndexes(): { sameJourney: ReadonlySet<string>; hasTwin: ReadonlySet<string> } {
  const pairsByRoute = runtimeReferenceTables().jointJourneyPairs;
  if (pairsByRoute !== indexedPairs) {
    sameJourney = new Set(
      Object.entries(pairsByRoute).flatMap(([code, pairs]) =>
        pairs.flatMap(([one, other]) => [`${code}|${one}|${other}`, `${code}|${other}|${one}`]),
      ),
    );
    hasTwin = new Set(
      Object.entries(pairsByRoute).flatMap(([code, pairs]) =>
        pairs.flatMap(([one, other]) => [`${code}|${one}`, `${code}|${other}`]),
      ),
    );
    indexedPairs = pairsByRoute;
  }
  return { sameJourney, hasTwin };
}

/**
 * Are these two published journeys of one joint number the same bus?
 *
 * Citybus sells 606X's "Morning, from Kai Yip Est" as a variant and KMB sells the same trip as
 * service type 2: two catalogue rows, one journey, and a list that shows both makes the rider
 * choose between a bus and itself. Ordinary journeys of a joint number pair by terminus (see
 * `search.ts`); specials cannot, because nothing about a service type says which variant of the
 * other company it is. This asks the table instead, so the search list and the line page give
 * the same answer.
 */
export function jointSameJourney(route: string, a: string, b: string): boolean {
  if (a === b) return false;
  return relationshipIndexes().sameJourney.has(`${route.trim().toUpperCase()}|${a}|${b}`);
}

/** Every journey the ledger paired with *someone*, which is a different fact from pairing with you. */

/**
 * Has the ledger decided who this journey runs with?
 *
 * A journey the measurement paired is spoken for. The pairing it made is 1:1 (or, on a loop like
 * 110, one journey against two of the other company's), so a row that already has a twin must not
 * take a second partner on the strength of a shared terminus — R8 is what that costs: KMB's
 * service type 1 runs Disneyland to the interchange without calling at Inspiration Lake, Citybus
 * publishes no such journey, and pairing the two by terminus left KMB's service type 2 — the
 * journey Citybus really does run — as a row of its own.
 */
export function jointHasTwin(route: string, key: string): boolean {
  return relationshipIndexes().hasTwin.has(`${route.trim().toUpperCase()}|${key}`);
}

function slug(text: string): string {
  // The same normalisation the joint-route table uses for termini, so "PO TAT" and "Po Tat
  // Estate" produce ids that read alike rather than ids that differ by punctuation.
  const clean = normalizeTerminus({ en: text, tc: text, sc: null }) || text.toUpperCase();
  return clean
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/* ------------------------------------------------------------ place clusters -- */

/**
 * The company a row belongs to, for ordering only: KMB and its sister company first, because
 * KMB is the one that publishes a service type and therefore the one that can name a journey.
 */
function operatorRank(operator: Operator): number {
  if (operator === "KMB" || operator === "LWB") return 0;
  if (operator === "CTB") return 1;
  return 2;
}

/**
 * Group every kerb of a number into places.
 *
 * Two kerbs are the same place when they are within `tolerance` of each other. This is a
 * single-linkage cluster, done with union–find over the pairs in a fixed order, so the answer
 * does not depend on which journey was read first. A stop the directory has no coordinates for
 * cannot be placed: it becomes a place of its own, keyed by its id, which keeps it out of every
 * comparison rather than silently pretending it is somewhere.
 */
function clusterPlaces(
  journeys: readonly JointJourney[],
  stopAt: StopLookup,
  tolerance: number,
): { places: JointPlace[]; clusterOf: Map<string, string> } {
  const nodes = new Map<string, StopPosition>();
  for (const journey of journeys) {
    for (const stopId of journey.stops) {
      const key = `${journey.operator}:${stopId}`;
      if (nodes.has(key)) continue;
      const found = stopAt(journey.operator, stopId);
      if (found && Number.isFinite(found.lat) && Number.isFinite(found.lng)) nodes.set(key, found);
    }
  }

  const keys = [...nodes.keys()].sort();
  const parent = new Map<string, string>(keys.map((key) => [key, key]));

  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    // Path compression, so a long chain of kerbs along one street stays cheap.
    let walk = key;
    while (walk !== root) {
      const next = parent.get(walk) as string;
      parent.set(walk, root);
      walk = next;
    }
    return root;
  };

  for (let i = 0; i < keys.length; i += 1) {
    const a = nodes.get(keys[i] as string) as StopPosition;
    for (let j = i + 1; j < keys.length; j += 1) {
      const b = nodes.get(keys[j] as string) as StopPosition;
      if (haversineMeters(a, b) > tolerance) continue;
      const rootA = find(keys[i] as string);
      const rootB = find(keys[j] as string);
      // Union towards the smaller key, so the representative is the same whichever order the
      // pairs were visited in.
      if (rootA === rootB) continue;
      if (rootA < rootB) parent.set(rootB, rootA);
      else parent.set(rootA, rootB);
    }
  }

  const members = new Map<string, string[]>();
  for (const key of keys) {
    const root = find(key);
    const list = members.get(root);
    if (list) list.push(key);
    else members.set(root, [key]);
  }

  const clusterOf = new Map<string, string>();
  const places: JointPlace[] = [];
  for (const [root, list] of members) {
    const name = nodes.get(root)?.name ?? { en: "", tc: "", sc: null };
    const position = nodes.get(root);
    places.push({
      id: root,
      name,
      kerbs: [...list].sort(),
      lat: position?.lat ?? Number.NaN,
      lng: position?.lng ?? Number.NaN,
    });
    for (const key of list) clusterOf.set(key, root);
  }
  // A stop with no coordinates is its own place, so that it exists in the map without ever
  // being matched to anybody else's kerb.
  for (const journey of journeys) {
    for (const stopId of journey.stops) {
      const key = `${journey.operator}:${stopId}`;
      if (clusterOf.has(key)) continue;
      clusterOf.set(key, key);
      places.push({
        id: key,
        name: { en: "", tc: "", sc: null },
        kerbs: [key],
        lat: Number.NaN,
        lng: Number.NaN,
      });
    }
  }

  places.sort((a, b) => a.id.localeCompare(b.id));
  return { places, clusterOf };
}

/* --------------------------------------------------------------- one journey --- */

interface Facts {
  journey: JointJourney;
  key: string;
  places: string[];
  from: string;
  to: string;
  loop: boolean;
  /** Present only when the journey has no stops at all, when the names are all there is. */
  nameKey?: string;
}

function factsOf(
  journey: JointJourney,
  clusterOf: Map<string, string>,
  stopAt: StopLookup,
  loopToleranceM: number,
): Facts {
  const places: string[] = [];
  for (const stopId of journey.stops) {
    const place = clusterOf.get(`${journey.operator}:${stopId}`) ?? `${journey.operator}:${stopId}`;
    // Consecutive repeats are one call, the same rule the route-stop assembly uses.
    if (places[places.length - 1] === place) continue;
    places.push(place);
  }

  const key = realisationKey(journey);

  if (places.length === 0) {
    return {
      journey,
      key,
      places,
      from: "",
      to: "",
      loop: false,
      nameKey: `${slug(journey.origin.en || journey.origin.tc)}>${slug(
        journey.destination.en || journey.destination.tc,
      )}`,
    };
  }

  const from = places[0] as string;
  const to = places[places.length - 1] as string;

  let loop = from === to;
  if (!loop) {
    const first = stopAt(journey.operator, journey.stops[0] as string);
    const last = stopAt(journey.operator, journey.stops[journey.stops.length - 1] as string);
    if (first && last && Number.isFinite(first.lat) && Number.isFinite(last.lat)) {
      loop = haversineMeters(first, last) <= loopToleranceM;
    }
  }

  return { journey, key, places, from, to, loop };
}

/* -------------------------------------------------------------- the patterns --- */

/** How much two journeys that share a number have in common. */
export interface Agreement {
  /** Share of the longer stop list both call at, in the same relative order. */
  order: number;
  /** Share of A's places B also calls at. */
  coverageA: number;
  /** Share of B's places A also calls at. */
  coverageB: number;
  /** The weakest of the three: a journey has to agree in order *and* in content to be one. */
  score: number;
  onlyA: string[];
  onlyB: string[];
}

function lcs(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const current = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      current[j] =
        a[i - 1] === b[j - 1]
          ? (previous[j - 1] as number) + 1
          : Math.max(previous[j] as number, current[j - 1] as number);
    }
    previous = current;
  }
  return previous[b.length] as number;
}

/**
 * Score two journeys of one number against each other.
 *
 * Three readings, because one is not enough:
 *
 *   order      the longest run of calls both make in the same order, over the longer of the
 *              two lists. Two journeys that call at the same places in a different order are
 *              not the same journey — they are the same loop run the other way round, which is
 *              a different bus to catch.
 *   coverage   each direction, so a short-working that calls at a third of its parent's stops
 *              cannot score well just because everything it calls at, its parent calls at.
 *
 * The score is the weakest of the three, so no single reading can carry a pair over the bar.
 */
export function agreementBetween(a: readonly string[], b: readonly string[]): Agreement {
  const setA = new Set(a);
  const setB = new Set(b);
  // Once each, in call order: a place a loop calls at twice is one place the other does not have.
  const onlyA = [...new Set(a)].filter((place) => !setB.has(place));
  const onlyB = [...new Set(b)].filter((place) => !setA.has(place));
  const longest = Math.max(a.length, b.length);
  const order = longest === 0 ? 0 : lcs(a, b) / longest;
  const coverageA = setA.size === 0 ? 0 : (setA.size - onlyA.length) / setA.size;
  const coverageB = setB.size === 0 ? 0 : (setB.size - onlyB.length) / setB.size;
  return {
    order,
    coverageA,
    coverageB,
    score: Math.min(order, coverageA, coverageB),
    onlyA,
    onlyB,
  };
}

/* ---------------------------------------------------------------- the ledger --- */

function isOrdinaryJourney(journey: JointJourney): boolean {
  // KMB says "ordinary" with service_type 1; Citybus says it by publishing no extra stop
  // list. Both mean the same thing: this is the run a rider expects of the number.
  return (journey.serviceType ?? 1) === 1 && journey.variant === undefined;
}

/** The number a company gives this journey: Citybus's stop list, or KMB's service type. */
function numberingOf(journey: { serviceType?: number; variant?: number }): number {
  return journey.variant ?? journey.serviceType ?? 1;
}

function sortByCompanyThenNumber(a: Facts, b: Facts): number {
  const byOperator = operatorRank(a.journey.operator) - operatorRank(b.journey.operator);
  if (byOperator !== 0) return byOperator;
  const byNumber = numberingOf(a.journey) - numberingOf(b.journey);
  if (byNumber !== 0) return byNumber;
  return a.key.localeCompare(b.key);
}

/**
 * Build the ledger for one jointly operated number from every journey both companies publish.
 *
 * The input is expected to be *every* journey of the number from *every* company that runs it
 * (KMB/LWB and Citybus; minibuses are never joint and must not be passed in). Passing one
 * company's rows alone is not an error — every entry then comes back `sole` — but it says
 * nothing about agreement.
 */
export function jointLedger(
  journeys: readonly JointJourney[],
  options: JointLedgerOptions,
): JointLedger {
  const code = (journeys[0]?.code ?? "").toUpperCase();
  const tolerance = options.placeToleranceM ?? PLACE_TOLERANCE_M;
  const loopTolerance = options.loopToleranceM ?? LOOP_TOLERANCE_M;
  const loopCoversAxis = options.loopCoversAxis ?? LOOP_COVERS_AXIS;
  const sameBar = options.sameBar ?? SAME_BAR;
  const mergeBar = options.mergeBar ?? MERGE_BAR;
  const axisBar = options.axisBar ?? AXIS_BAR;

  const { places, clusterOf } = clusterPlaces(journeys, options.stopAt, tolerance);
  const placeById = new Map(places.map((place) => [place.id, place]));
  const facts = journeys.map((journey) =>
    factsOf(journey, clusterOf, options.stopAt, loopTolerance),
  );

  /* Which axis each journey runs on -------------------------------------------------------- */

  /**
   * An axis while it is being built. `spine` is its longest journey so far, which is the path
   * every other journey of that axis is measured against — a short-working is a prefix of its
   * parent's, so a prefix is what it must be compared with.
   */
  interface AxisDraft {
    kind: "bound" | "loop";
    spine: Facts;
    facts: Facts[];
  }

  const drafts: AxisDraft[] = [];

  /**
   * Add a journey to an axis.
   *
   * `spine` only ever grows along a *bound*: a circular journey is longer than the axis it
   * serves, and letting it become the spine would rename the axis after a shape rather than
   * after the two places it runs between.
   */
  const mergeInto = (draft: AxisDraft, fact: Facts): void => {
    draft.facts.push(fact);
    if (fact.loop) return;
    if (fact.places.length > draft.spine.places.length) draft.spine = fact;
  };

  const newDraft = (kind: "bound" | "loop", spine: Facts): AxisDraft => {
    const draft: AxisDraft = { kind, spine, facts: [spine] };
    drafts.push(draft);
    return draft;
  };

  /** How much of a path a set of places covers, 0–1. */
  const shareOf = (path: readonly string[], other: Iterable<string>): number => {
    const wanted = new Set(path);
    if (wanted.size === 0) return 0;
    const have = new Set(other);
    let shared = 0;
    for (const place of wanted) if (have.has(place)) shared += 1;
    return shared / wanted.size;
  };

  const bounds = facts.filter((fact) => !fact.loop && fact.places.length > 1);
  const loops = facts.filter((fact) => fact.loop && fact.places.length > 1);
  const placeless = facts.filter((fact) => fact.places.length <= 1 && !fact.loop);

  /**
   * Bounds first, longest first, ordinary ahead of special.
   *
   * A number's axis is the path its full-length journey takes; a short-working, a racecourse
   * run or one company's extra stop list runs *along* it and is measured against it. Building
   * axes in this order means the axis is decided by the journey that actually goes the whole
   * way, rather than by whichever row the catalogue happened to list first.
   */
  const orderedBounds = [...bounds].sort((a, b) => {
    const ordinary = Number(isOrdinaryJourney(b.journey)) - Number(isOrdinaryJourney(a.journey));
    if (ordinary !== 0) return ordinary;
    if (a.places.length !== b.places.length) return b.places.length - a.places.length;
    return a.key.localeCompare(b.key);
  });

  for (const fact of orderedBounds) {
    let best: AxisDraft | null = null;
    let bestScore = 0;
    for (const draft of drafts) {
      if (draft.kind === "loop") continue;
      const score = agreementBetween(fact.places, draft.spine.places).score;
      if (score > bestScore) {
        bestScore = score;
        best = draft;
      }
    }
    if (best && bestScore >= axisBar) mergeInto(best, fact);
    else newDraft("bound", fact);
  }

  /**
   * Then the circular journeys, by measurement.
   *
   * A circular journey is not a direction of its own when the number's other two axes are its
   * outbound and its return: 110's KMB journey leaves Shau Kei Wan, runs to Tsim Sha Tsui and
   * comes back, which is Citybus's two directions flown as one bus. It is added to both, with
   * its path restricted to each — the restriction is what makes it comparable, since the
   * whole loop is twice as long as either axis.
   *
   * One that covers fewer than two axes keeps an axis of its own: S1's circular is the only
   * journey of that number and describes a shape nobody else runs.
   */
  /**
   * The part of a circular journey that *is* one axis: a continuous run from that axis's first
   * place to its last.
   *
   * Filtering the loop down to the axis's places is not enough. A loop runs out along a road
   * and back along it, so both legs call at the same places; keeping all of them interleaves
   * the two legs and makes the loop look like it agrees with neither direction. The run from
   * the axis's start to its end is the leg that actually is the axis.
   */
  const trimLoopTo = (loop: readonly string[], axis: readonly string[]): string[] => {
    const wanted = new Set(axis);
    const from = axis[0];
    const to = axis[axis.length - 1];
    let best: string[] = [];
    let bestCovered = -1;
    for (let i = 0; i < loop.length; i += 1) {
      if (loop[i] !== from) continue;
      for (let j = i + 1; j < loop.length; j += 1) {
        if (loop[j] !== to) continue;
        const run = loop.slice(i, j + 1);
        // Distinct places, because a loop calls at its return stops twice and a run that
        // visits one of them twice must not look like it covers more of the axis than a run
        // that simply is the axis. Among runs that cover as much, the shortest wins.
        const covered = new Set(run.filter((place) => wanted.has(place))).size;
        if (covered > bestCovered || (covered === bestCovered && run.length < best.length)) {
          bestCovered = covered;
          best = run;
        }
      }
    }
    return best.length > 0 ? best : loop.filter((place) => wanted.has(place));
  };

  for (const loop of loops) {
    const served = drafts.filter(
      (draft) =>
        draft.kind === "bound" && shareOf(draft.spine.places, loop.places) >= loopCoversAxis,
    );
    if (served.length >= 2) {
      for (const draft of served) {
        mergeInto(draft, { ...loop, places: trimLoopTo(loop.places, draft.spine.places) });
      }
      continue;
    }
    // A circular number whose other company also publishes a circular: one axis, two buses.
    const existingLoop = drafts.find(
      (draft) =>
        draft.kind === "loop" && agreementBetween(draft.spine.places, loop.places).score >= axisBar,
    );
    if (existingLoop) mergeInto(existingLoop, loop);
    else newDraft("loop", loop);
  }

  /** A journey published with no stops at all: the names are the only axis it can be put on. */
  for (const fact of placeless) {
    const existingNamed = drafts.find(
      (draft) =>
        slug(draft.spine.journey.origin.en || draft.spine.journey.origin.tc) ===
          slug(fact.journey.origin.en || fact.journey.origin.tc) &&
        slug(draft.spine.journey.destination.en || draft.spine.journey.destination.tc) ===
          slug(fact.journey.destination.en || fact.journey.destination.tc),
    );
    if (existingNamed) mergeInto(existingNamed, fact);
    else newDraft("bound", fact);
  }

  /* Give every axis its name, its aliases and its realisations --------------------------------- */

  // Axes are ordered by the two names they run between, so the order cannot depend on which
  // journey happened to arrive first.
  const axisDrafts = [...drafts].sort((a, b) => {
    const from = slug(a.spine.journey.origin.en || a.spine.journey.origin.tc).localeCompare(
      slug(b.spine.journey.origin.en || b.spine.journey.origin.tc),
    );
    if (from !== 0) return from;
    return slug(a.spine.journey.destination.en || a.spine.journey.destination.tc).localeCompare(
      slug(b.spine.journey.destination.en || b.spine.journey.destination.tc),
    );
  });

  const placeOf = (id: string, fallback: LocalizedNames): JointPlace =>
    placeById.get(id) ?? {
      id: id || `unknown:${slug(fallback.en || fallback.tc)}`,
      name: fallback,
      kerbs: [],
      lat: Number.NaN,
      lng: Number.NaN,
    };

  const usedAxisIds = new Set<string>();
  const axes: JointAxis[] = [];
  const factsOfAxis = new Map<string, Facts[]>();

  for (const draft of axisDrafts) {
    const from = placeOf(draft.spine.from, draft.spine.journey.origin);
    const to = placeOf(draft.spine.to, draft.spine.journey.destination);
    const fromSlug = slug(from.name.en || from.name.tc) || "unknown";
    const toSlug = slug(to.name.en || to.name.tc) || "unknown";
    let id = draft.kind === "loop" ? `${code}:${fromSlug}@loop` : `${code}:${fromSlug}>${toSlug}`;
    // Two axes that read the same are told apart by their kerbs, not by a counter, so the id
    // does not move when a third one appears.
    if (usedAxisIds.has(id)) id = `${id}:${slug(from.id)}-${slug(to.id)}`;
    usedAxisIds.add(id);

    const axisFacts = [...draft.facts].sort(sortByCompanyThenNumber);

    const aliases: Partial<Record<Operator, Array<"O" | "I">>> = {};
    for (const fact of axisFacts) {
      const list = aliases[fact.journey.operator] ?? [];
      if (!list.includes(fact.journey.direction)) list.push(fact.journey.direction);
      list.sort();
      aliases[fact.journey.operator] = list;
    }

    const axis: JointAxis = {
      id,
      code,
      kind: draft.kind,
      from,
      to: draft.kind === "loop" ? from : to,
      aliases,
      hasOpposite: false,
      servedByLoop: draft.kind === "bound" && axisFacts.some((fact) => fact.loop),
      realisations: axisFacts.map((fact) => ({
        key: fact.key,
        operator: fact.journey.operator,
        direction: fact.journey.direction,
        serviceType: fact.journey.serviceType,
        variant: fact.journey.variant,
        origin: fact.journey.origin,
        destination: fact.journey.destination,
        stops: fact.journey.stops,
        places: fact.places,
        loop: fact.loop,
      })),
    };
    axes.push(axis);
    factsOfAxis.set(axis.id, axisFacts);
  }

  /**
   * Whether each axis has an opposite.
   *
   * Comparing the termini word for word is not enough, because a company's long variant can
   * start a stop or two beyond the terminus the other company uses — which is exactly 110,
   * where Citybus's inbound variant begins at Jordan Road and its ordinary begins at Mody
   * Road.
   *
   * Two axes are opposites when they run along each other and in opposite directions. The
   * measurement chose the two numbers: across the 56 two-direction numbers the angle between
   * a number's two directions is never below 172°, while the share of *places* they have in
   * common is as low as 0.37 — a cross-harbour route's two directions use different kerbs on
   * opposite sides of the road and different one-way streets in Central, so the places are not
   * the signal. The bar is therefore loose on places and strict on direction.
   */
  const bearingOf = (axis: JointAxis): number => {
    const first = axis.from;
    const last = axis.to;
    if (!Number.isFinite(first.lat) || !Number.isFinite(first.lat)) return Number.NaN;
    if (!Number.isFinite(last.lat) || !Number.isFinite(last.lng)) return Number.NaN;
    const radians = Math.PI / 180;
    const y = Math.sin((last.lng - first.lng) * radians) * Math.cos(last.lat * radians);
    const x =
      Math.cos(first.lat * radians) * Math.sin(last.lat * radians) -
      Math.sin(first.lat * radians) *
        Math.cos(last.lat * radians) *
        Math.cos((last.lng - first.lng) * radians);
    return (Math.atan2(y, x) * (180 / Math.PI) + 360) % 360;
  };

  const overlapOf = (a: JointAxis, b: JointAxis): number => {
    const left = new Set(a.realisations.flatMap((real) => real.places));
    const right = new Set(b.realisations.flatMap((real) => real.places));
    if (left.size === 0 || right.size === 0) return 0;
    let shared = 0;
    for (const place of left) if (right.has(place)) shared += 1;
    return shared / Math.min(left.size, right.size);
  };

  for (const axis of axes) {
    if (axis.kind === "loop") {
      (axis as { hasOpposite: boolean }).hasOpposite = false;
      continue;
    }
    const bearing = bearingOf(axis);
    const opposite = axes.some((other) => {
      if (other === axis || other.kind === "loop") return false;
      if (overlapOf(axis, other) < 0.3) return false;
      const otherBearing = bearingOf(other);
      if (!Number.isFinite(bearing) || !Number.isFinite(otherBearing)) {
        // No coordinates to take a bearing from: fall back to the termini, mirrored.
        return other.from.id === axis.to.id;
      }
      const difference = Math.abs(((bearing - otherBearing + 540) % 360) - 180);
      return difference > 150;
    });
    (axis as { hasOpposite: boolean }).hasOpposite = opposite;
  }

  /* Entries: the journeys within one axis ---------------------------------------------------- */

  const entries: JointEntry[] = [];

  for (const axis of axes) {
    const axisFactsAll = factsOfAxis.get(axis.id) ?? [];
    const sideA = axisFactsAll.filter((fact) => operatorRank(fact.journey.operator) === 0);
    const sideB = axisFactsAll.filter((fact) => operatorRank(fact.journey.operator) === 1);

    const matchedA = new Set<string>();
    const matchedB = new Set<string>();
    interface Pair {
      a: Facts;
      b: Facts;
      agreement: Agreement;
    }
    const pairs: Pair[] = [];

    /** Greedy pairing of two sides, best-scoring first, ties broken by key. */
    const pairUp = (left: readonly Facts[], right: readonly Facts[], bar: number): void => {
      const candidates: Pair[] = [];
      for (const a of left) {
        if (matchedA.has(a.key)) continue;
        for (const b of right) {
          if (matchedB.has(b.key)) continue;
          if (options.sameJourney && !options.sameJourney(code, a.key, b.key)) continue;
          const agreement = agreementBetween(a.places, b.places);
          candidates.push({ a, b, agreement });
        }
      }
      candidates.sort(
        (x, y) =>
          y.agreement.score - x.agreement.score ||
          x.a.key.localeCompare(y.a.key) ||
          x.b.key.localeCompare(y.b.key),
      );
      for (const candidate of candidates) {
        if (!options.sameJourney && candidate.agreement.score < bar) continue;
        if (matchedA.has(candidate.a.key) || matchedB.has(candidate.b.key)) continue;
        matchedA.add(candidate.a.key);
        matchedB.add(candidate.b.key);
        pairs.push(candidate);
      }
    };

    // The ordinary runs first: they are the ones a rider means by the number, and letting a
    // special claim an ordinary's counterpart is how a short-working becomes the main line.
    pairUp(
      sideA.filter((fact) => isOrdinaryJourney(fact.journey)),
      sideB.filter((fact) => isOrdinaryJourney(fact.journey)),
      mergeBar,
    );
    // Then everything else, which pairs ordinary-against-special too: 110's KMB circular is
    // the ordinary service of that number on KMB's side of the harbour.
    pairUp(sideA, sideB, mergeBar);

    for (const pair of pairs) {
      const both = [pair.a, pair.b];
      const same = pair.agreement.score >= sameBar;
      entries.push(entryFor(axis, both, same ? "same" : "differs", pair.agreement, placeById));
    }

    /**
     * Anything left was published by one company only.
     *
     * It is still an entry, because the other company's page must offer the same list — a
     * journey nobody else runs is a journey whose times come from the company that does. What
     * this deliberately does *not* do is fold one company's two rows into one entry: Citybus
     * publishing two stop lists for a number is Citybus saying these are two journeys, and a
     * stop-list difference of one stop scores 0.97 against its sibling. The operator's own
     * numbering is the authority on how many journeys it runs, so an entry carries at most one
     * realisation per company. The one place one bus serves two things is a circular journey
     * serving both directions, and that is a property of the axes, not of the entries.
     */
    const leftovers = [
      ...sideA.filter((fact) => !matchedA.has(fact.key)),
      ...sideB.filter((fact) => !matchedB.has(fact.key)),
    ].sort(sortByCompanyThenNumber);

    for (const fact of leftovers) {
      entries.push(entryFor(axis, [fact], "sole", undefined, placeById));
    }
  }

  /* Ids and order ------------------------------------------------------------------------------ */

  const byAxis = new Map<string, JointEntry[]>();
  for (const entry of entries) {
    const list = byAxis.get(entry.axis);
    if (list) list.push(entry);
    else byAxis.set(entry.axis, [entry]);
  }

  const ordered: JointEntry[] = [];
  for (const axis of axes) {
    const list = (byAxis.get(axis.id) ?? []).sort((a, b) => {
      // Ordinary first — it is the service the number *is* — then by the number each company
      // gives its journey, then by key, so the order is the same on every run.
      if (a.kind !== b.kind) return a.kind === "ordinary" ? -1 : 1;
      const numberA = numberingOf(a.realisations[0] ?? {});
      const numberB = numberingOf(b.realisations[0] ?? {});
      if (numberA !== numberB) return numberA - numberB;
      return (a.realisations[0]?.key ?? "").localeCompare(b.realisations[0]?.key ?? "");
    });
    list.forEach((entry, index) => {
      ordered.push({ ...entry, id: `${axis.id}#${index + 1}` });
    });
  }

  return { code, places, axes, entries: ordered };
}

function entryFor(
  axis: JointAxis,
  facts: readonly Facts[],
  agreement: JointEntry["agreement"],
  scored: Agreement | undefined,
  placeById: Map<string, JointPlace>,
): JointEntry {
  const numbering: Partial<Record<Operator, number>> = {};
  for (const fact of facts) numbering[fact.journey.operator] = numberingOf(fact.journey);

  const ordinary = facts.every((fact) => isOrdinaryJourney(fact.journey));

  const placeName = (id: string): string => {
    const place = placeById.get(id);
    const name = place?.name.en || place?.name.tc;
    return name || id;
  };

  const entry: JointEntry = {
    // The axis is the identity; the ordinal is filled in once the whole axis is known.
    id: `${axis.id}#0`,
    axis: axis.id,
    kind: ordinary ? "ordinary" : "special",
    agreement,
    numbering,
    realisations: facts.map((fact) => ({
      key: fact.key,
      operator: fact.journey.operator,
      direction: fact.journey.direction,
      serviceType: fact.journey.serviceType,
      variant: fact.journey.variant,
      origin: fact.journey.origin,
      destination: fact.journey.destination,
      stops: fact.journey.stops,
      places: fact.places,
      loop: fact.loop,
    })),
  };

  if (scored && agreement !== "same") {
    entry.difference = {
      onlyA: scored.onlyA.slice(0, 12).map(placeName),
      onlyB: scored.onlyB.slice(0, 12).map(placeName),
      order: Number(scored.order.toFixed(3)),
    };
  }

  return entry;
}

/* ------------------------------------------------------------------- reading --- */

/** Every direction of this number, in a stable order. */
export function axesOf(ledger: JointLedger): readonly JointAxis[] {
  return ledger.axes;
}

/** Every journey of this number, or of one axis of it, in a stable order. */
export function entriesOf(ledger: JointLedger, axisId?: string): readonly JointEntry[] {
  if (!axisId) return ledger.entries;
  return ledger.entries.filter((entry) => entry.axis === axisId);
}

/** The entry a published row belongs to, or null when the row is not in this ledger. */
export function entryOf(
  ledger: JointLedger,
  row: { operator: Operator; direction: "O" | "I"; serviceType?: number; variant?: number },
): JointEntry | null {
  const key = realisationKey(row);
  return (
    ledger.entries.find((entry) => entry.realisations.some((real) => real.key === key)) ?? null
  );
}

/** The axis a published row runs on, or null when the row is not in this ledger. */
export function axisOf(
  ledger: JointLedger,
  row: { operator: Operator; direction: "O" | "I"; serviceType?: number; variant?: number },
): JointAxis | null {
  const entry = entryOf(ledger, row);
  if (!entry) return null;
  return ledger.axes.find((axis) => axis.id === entry.axis) ?? null;
}

/**
 * Every company that runs this entry, in the order its journey first appears.
 *
 * A joint number's row prints both names only where both companies actually run *that*
 * journey: an entry `sole` to KMB is KMB's, and printing Citybus beside it would promise a bus
 * that is not coming.
 */
export function companiesOf(entry: JointEntry): Operator[] {
  return [...new Set(entry.realisations.map((real) => real.operator))];
}

/** How many companies run each entry of this number, for an audit to count. */
export function agreementCounts(ledger: JointLedger): Record<JointEntry["agreement"], number> {
  const counts = { same: 0, differs: 0, sole: 0 };
  for (const entry of ledger.entries) counts[entry.agreement] += 1;
  return counts;
}
