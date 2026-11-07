import {
  axisOf,
  entriesOf,
  isCurrentEntry,
  isJointRoute,
  jointLedger,
  realisationKey,
  type JointAxis,
  type JointEntry,
  type JointJourney,
  type Operator,
  type RouteEntry,
  type StopLookup,
} from "@hkbus/core";
import { translate } from "@hkbus/core";
import { displayName, pickName, variantName } from "../ui.js";
import type { Lang } from "../i18n.js";

/**
 * One jointly operated number, as the switches on its line page.
 *
 * The line page has always had two switches: which way the bus runs, and which service variant.
 * On a joint number both of them were wrong, and wrong in a way that looks like missing data
 * rather than like a bug:
 *
 *   the direction   the two companies letter their directions independently. 101's KMB
 *                   "Outbound" is Citybus's "Inbound", so switching the direction on the KMB
 *                   page did not lead to the Citybus page of the other way round — the two
 *                   pages had no correspondence at all. 110 is worse: KMB publishes one
 *                   circular journey where Citybus publishes two directions.
 *
 *   the variant     the pills listed one company's `service_type`s. Citybus has none, so a
 *                   joint number's Citybus variants were invisible on the KMB page and the
 *                   KMB ones invisible on the Citybus page — two halves of one service, each
 *                   offering a different list.
 *
 * `jointLedger` in `@hkbus/core` answers both questions with one set of records: *axes* (the
 * directions, named by their termini) and *entries* (the journeys, with both companies'
 * realisations folded together). This file turns that into the two lists a switch needs, and
 * nothing else — no colours, no wording of its own, and no view state.
 *
 * What the rider gets: one list of journeys per number, each pill saying whether it is the
 * number's ordinary service or not, and a direction switch of two pills reading Outbound and
 * Inbound — ordinal labels, in the order the ledger lists the directions, so the same two pills
 * carry the same two words whichever company's page the rider arrived from. Where each one goes
 * is the page's own heading and the accessible names on the pills.
 *
 * Whose bus a journey is does not belong on these pills. A switch is a question — *which bus do
 * I want to catch* — and the answer a rider needs is "the ordinary one" or "the short-working",
 * not a company name; the same list of journeys is offered from either company's page, so a
 * company name on a pill would be the only thing on the page that changes when the page does
 * not. The company is a fact about the bus, and it is said where the bus itself is described:
 * the stop view's departures and the saved lines list, both of which badge the operator that
 * runs each departure.
 */

/** One direction, as a pill. */
export interface JointAxisChoice {
  id: string;
  /** "Outbound" or "Inbound" — ordinal, the same two words from either company's page. */
  label: string;
  /** "Shau Kei Wan → Tsim Sha Tsui (Mody Road)", for the accessible name. */
  title: string;
  active: boolean;
  /** The row to open when it is tapped. Never null: an axis exists only if a company runs it. */
  row: RouteEntry;
}

/** One journey of the number, as a pill. */
export interface JointJourneyChoice {
  id: string;
  /** "Standard", "Special trip", "Alternate 1" — the operator's own idea of it. */
  label: string;
  /** The violet sparkle: this is not the number's ordinary service. */
  special: boolean;
  /**
   * Which attribute makes it special, for the violet mark the pill draws: KMB spells a journey
   * out as a `service_type` ("Service"), Citybus publishes it as another pattern ("Pattern").
   *
   * The two are one idea to a rider — "not the ordinary bus" — so the pill marks both the same
   * way, with the app's own violet mark, and this is the word in front of it. Null exactly when
   * `special` is false.
   */
  reason: "service" | "pattern" | null;
  active: boolean;
  /** The row to open when it is tapped. */
  row: RouteEntry;
}

export interface JointLineChoices {
  /** A loop's two ends are one place, so the direction switch becomes the circular chip. */
  axisKind: "bound" | "loop";
  axes: JointAxisChoice[];
  journeys: JointJourneyChoice[];
}

/** Every catalogue row of this number that a joint ledger can place: both bus companies. */
export function jointRowsOf(routes: readonly RouteEntry[], entry: RouteEntry): RouteEntry[] {
  const code = entry.code.toUpperCase();
  return routes.filter(
    (row) =>
      row.code.toUpperCase() === code &&
      (row.operator === "KMB" || row.operator === "LWB" || row.operator === "CTB"),
  );
}

/** Is this number one the ledger should be built for at all? */
export function isJointLine(entry: RouteEntry | null | undefined): boolean {
  if (!entry) return false;
  if (entry.operator !== "KMB" && entry.operator !== "LWB" && entry.operator !== "CTB") return false;
  return isJointRoute(entry.code);
}

/** The row a realisation came from, so a pill can open it. */
function rowFor(rows: ReadonlyMap<string, RouteEntry>, key: string): RouteEntry | undefined {
  return rows.get(key);
}

/**
 * The switches for one joint number.
 *
 * Pure: given the catalogue's rows, the journeys with their stop sequences, and the stop
 * directory, it returns the two lists. Everything the screen needs to know about agreement is
 * already decided by the ledger; nothing here re-indexes stops or re-pairs rows.
 */
export function jointLineChoices(input: {
  entry: RouteEntry;
  rows: readonly RouteEntry[];
  journeys: readonly JointJourney[];
  stopAt: StopLookup;
  lang: Lang;
}): JointLineChoices | null {
  const { entry, rows, journeys, stopAt, lang } = input;
  if (!isJointLine(entry) || journeys.length === 0) return null;

  const ledger = jointLedger(journeys, { stopAt });
  if (ledger.axes.length === 0) return null;

  const rowOfKey = new Map<string, RouteEntry>();
  for (const row of rows) {
    const key = realisationKey(row);
    if (!rowOfKey.has(key)) rowOfKey.set(key, row);
  }

  const sameCompany = (a: Operator, b: Operator): boolean =>
    a === b || (a === "LWB" && b === "KMB") || (b === "LWB" && a === "KMB");

  const currentAxis = axisOf(ledger, entry) ?? ledger.axes[0]!;

  /** The row this company would open for an axis: its ordinary journey where it has one. */
  const rowForAxis = (axis: JointAxis): RouteEntry | undefined => {
    const realisations = axis.realisations;
    const mine = realisations.filter((real) => sameCompany(real.operator, entry.operator));
    const theirs = realisations.filter((real) => !sameCompany(real.operator, entry.operator));
    const ordinary = (list: typeof realisations) =>
      list.find((real) => (real.serviceType ?? 1) === 1 && real.variant === undefined) ?? list[0];
    const pick = ordinary(mine) ?? ordinary(theirs);
    return pick ? rowFor(rowOfKey, pick.key) : undefined;
  };

  /**
   * What a direction pill says: "Outbound", "Inbound".
   *
   * Ordinal, not the operator's own letter — the two companies letter their bounds
   * independently, so 101's KMB outbound is Citybus's inbound and a letter would describe a
   * different journey on each company's page of the same line. The order the axes come in is
   * the ledger's, the same for both companies, so the first pill is Outbound and the second
   * Inbound wherever the rider came from. Where a direction *goes* is the page heading and the
   * pills' accessible names, which are termini.
   */
  const boundLabel = (index: number): string | null => {
    if (index === 0) return translate(lang, "route.outbound");
    if (index === 1) return translate(lang, "route.inbound");
    // A third direction has no letter to be — three axes is not a shape the feeds publish, but
    // a terminus is always true, so it is the label that cannot be wrong.
    return null;
  };

  const axes: JointAxisChoice[] = [];
  for (const axis of ledger.axes) {
    const row = rowForAxis(axis);
    // An axis with no catalogue row is an axis whose page cannot be drawn — the ledger saw the
    // journey in a feed but the catalogue does not list it, which is a data mismatch and not a
    // switch. Leaving it out keeps every pill a pill that opens something.
    if (!row) continue;
    const to = pickName(axis.to.name, lang);
    axes.push({
      id: axis.id,
      label: boundLabel(axes.length) ?? to,
      title:
        axis.kind === "loop" ? to : `${pickName(axis.from.name, lang)} → ${to}`,
      active: axis.id === currentAxis.id,
      row,
    });
  }

  /*
   * The words on a pill must not depend on which company's page is open.
   *
   * `variantName` decides whether two short-workings would read the same by comparing them with
   * their siblings, so the siblings are the whole axis: every catalogue row of this direction,
   * both companies, each filed under the letter its own company uses. Handing it only the rows
   * of the company on screen was the wrong comparison — on the Citybus page a KMB short-working
   * had no KMB siblings to clash with and fell back to "Special trip 3", while the same journey
   * read "Special trip · Belcher's Street" on KMB's page. One line, one list, so one set of
   * words: each pill is named from the same axis-wide comparison from either page.
   */
  const siblings = currentAxis.realisations
    .map((real) => rowFor(rowOfKey, real.key))
    .filter((row): row is RouteEntry => row !== undefined);

  const entriesOfAxis = entriesOf(ledger, currentAxis.id);
  const choices: JointJourneyChoice[] = [];

  for (const entryOfAxis of entriesOfAxis) {
    const choice = choiceFor(entryOfAxis, {
      entry,
      currentAxis,
      rowOfKey,
      siblings,
      lang,
      sameCompany,
    });
    if (choice) choices.push(choice);
  }

  // Two pills reading the same is a pill nobody can act on: "Special trip" beside "Special
  // trip" is the KMB-only case where both short-workings differ by where they stop. The
  // destination is what differs, so that is what the second label says.
  const seen = new Map<string, number>();
  for (const journey of choices) seen.set(journey.label, (seen.get(journey.label) ?? 0) + 1);
  for (const journey of choices) {
    if ((seen.get(journey.label) ?? 0) < 2) continue;
    // The directory publishes termini in capitals; the pill reads better in the same
    // sentence case the rest of the page uses.
    const destination = displayName(pickName(journey.row.destination, lang));
    if (destination && !journey.label.includes(destination)) {
      journey.label = `${journey.label} · ${destination}`;
    }
  }

  return {
    axisKind: currentAxis.kind === "loop" ? "loop" : "bound",
    axes,
    journeys: choices,
  };
}

function choiceFor(
  journ: JointEntry,
  context: {
    entry: RouteEntry;
    currentAxis: JointAxis;
    rowOfKey: ReadonlyMap<string, RouteEntry>;
    siblings: readonly RouteEntry[];
    lang: Lang;
    sameCompany: (a: Operator, b: Operator) => boolean;
  },
): JointJourneyChoice | null {
  const { entry, rowOfKey, siblings, lang, sameCompany } = context;
  const realisation = journ.realisations;
  const mine = realisation.find((real) => sameCompany(real.operator, entry.operator));
  const theirs = realisation.find((real) => !sameCompany(real.operator, entry.operator));
  const real = mine ?? theirs;
  if (!real) return null;

  const row = rowFor(rowOfKey, real.key);
  if (!row) return null;

  const special =
    journ.kind === "special" || (row.serviceType ?? 1) !== 1 || row.variant !== undefined;

  return {
    id: journ.id,
    label: variantName(row, siblings.length > 0 ? siblings : [row], lang),
    special,
    reason: special ? (row.variant !== undefined ? "pattern" : "service") : null,
    active: isCurrentEntry(row, entry),
    row,
  };
}
