import { useEffect, useRef, useState } from "react";
import {
  stopDisplayOperators,
  stopKind,
  stopNameBase,
  upcomingOnly,
  cycleOperator,
  type Arrival,
  type LineFare,
  type RouteEntry,
  type StopCluster,
} from "@hkbus/core";
import type { LocationSource, LocationStatus } from "../data/location.js";
import { Card, Chevron, LoadErrorCard, SectionHeader, SkeletonRows, Stat } from "../components.js";
import { RailEtaPanel } from "./RailEtaPanel.js";
import {
  clockOf,
  displayName,
  distanceLabel,
  englishOrdinal,
  etaDescription,
  etaDisplay,
  LiveSignal,
  money,
  runnerOf,
  OperatorBadge,
  RouteBadge,
  routeLabel,
  MarkPills,
  lineOperatorName,
  clusterTitle,
  duplicatedNames,
  toneClasses,
} from "../ui.js";
import { presentArrivals, type LineGroup } from "../data/lines.js";
import { departureTimeForFollowing, entryForDeparture } from "../data/departure.js";
import { lineMarks, unclaimedMarks, type LineMark, type LineMarks } from "../lineLabels.js";
import { pickName, useLanguage, useT, type MessageKey, type Translate } from "../i18n.js";

export interface PinRow {
  pinId: string;
  line: LineGroup | null;
  stopName: string;
  /**
   * Every violet label this saved line carries, one list per departure plus the row's own —
   * decided by the same rule the stop screen uses, and built from the pin as well as the
   * arrivals so a special with nothing predicted yet is marked too.
   */
  marks: LineMarks;
  /**
   * What boarding this saved line at this kerb costs, and which question the number answers —
   * a section fare for a franchised bus, the route's own price for a minibus. Null while the
   * catalogue is still loading, or when the operator publishes no price for this stop.
   */
  fare: LineFare | null;
  loading: boolean;
  error?: boolean;
}

/** How many upcoming departures an opened saved line lists. Beyond that it is a timetable. */
const SAVED_LINE_DEPARTURES = 4;

/**
 * The same number answers two different questions, so the row says which one it is answering.
 *
 * A franchised bus is priced by section — the price at this kerb is what it costs to get on
 * here — while a green minibus publishes one price for the whole route. Both are "$7.4" to a
 * rider standing at the stop, and neither is a guess, but a screen reader deserves to hear the
 * difference rather than a bare amount.
 */
const fareDescription = (fare: LineFare, t: Translate) =>
  fare.basis === "boarding" ? t("fare.boardHere") : t("fare.full");

/**
 * The fare, as the row shows it: the number a rider reads, and — for a screen reader — which
 * question it answers, so "$14.5" is not mistaken for an end-to-end price it is not.
 */
function FareLabel({
  fare,
  arrivalOnly = false,
}: {
  fare: LineFare | null;
  arrivalOnly?: boolean;
}) {
  const t = useT();
  if (fare === null) return arrivalOnly ? <span>{t("stop.arrivalOnly")}</span> : null;
  return (
    <>
      {arrivalOnly && <span>{t("stop.arrivalOnly")}</span>}
      {!arrivalOnly && <span className="sr-only">{fareDescription(fare, t)} </span>}
      <span
        className="num shrink-0 font-medium text-muted"
        title={`${arrivalOnly ? t("stop.arrivalOnly") : fareDescription(fare, t)}: ${money(fare.amount)}`}
      >
        {money(fare.amount)}
      </span>
      <span aria-hidden="true" className="shrink-0">
        ·
      </span>
    </>
  );
}

/**
 * The saved-lines board, and how a rider rearranges it.
 *
 * Order used to be fixed at the moment a line was saved, which is the wrong moment: the trip
 * you check every morning is usually the one you saved last, at a stop you have since stopped
 * using. So the board is editable in place, two ways, because the two input devices need
 * different things:
 *
 *   dragging   a phone or a mouse. HTML5 drag needs `draggable` on the row and a drop target
 *              that calls `preventDefault` — without it the browser refuses the drop and the
 *              row springs back, which reads as the feature being broken.
 *   arrows     a keyboard, a screen reader, or a tap. Dragging is invisible to all three, so
 *              every row also gets Move up / Move down buttons, disabled at the ends.
 *
 * A move is applied to the data immediately (the board is in IndexedDB behind react-query), and
 * focus is put back on the same button afterwards: reordering re-renders the list, and without
 * this the row a sighted keyboard user just moved takes their focus with it into the page.
 */
function usePinBoard(rows: PinRow[], onMove: (pinId: string, toIndex: number) => void) {
  const { lang } = useLanguage();
  const [arranging, setArranging] = useState(false);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const focusAfter = useRef<{ pinId: string; direction: "up" | "down" } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());

  const nameOf = (row: PinRow) =>
    displayName(pickName(row.line?.destination, lang)) || displayName(row.stopName);

  const move = (pinId: string, toIndex: number, direction?: "up" | "down") => {
    const from = rows.findIndex((row) => row.pinId === pinId);
    if (from === -1 || toIndex === from || toIndex < 0 || toIndex >= rows.length) return;
    if (direction) focusAfter.current = { pinId, direction };
    onMove(pinId, toIndex);
  };

  // Focus returns to the button that caused the move, wherever the row now sits.
  useEffect(() => {
    const pending = focusAfter.current;
    if (!pending) return;
    focusAfter.current = null;
    buttons.current.get(`${pending.pinId}:${pending.direction}`)?.focus();
  }, [rows]);

  return {
    rows,
    arranging,
    canArrange: rows.length > 1,
    /*
     * Which rows are open. More than one can be: this is a rider comparing two lines, not a
     * menu, and closing the first to read the second loses the comparison.
     */
    isOpen: (pinId: string) => openIds.has(pinId),
    toggleOpen: (pinId: string) =>
      setOpenIds((current) => {
        const next = new Set(current);
        if (!next.delete(pinId)) next.add(pinId);
        return next;
      }),
    toggle: () => {
      setDragging(null);
      setOverIndex(null);
      setArranging((value) => !value);
    },
    startDrag: (event: React.DragEvent<HTMLLIElement>, pinId: string) => {
      setDragging(pinId);
      // The drag image is the whole row; without a plain-text payload Firefox will not start
      // the drag at all.
      event.dataTransfer.setData("text/plain", pinId);
      event.dataTransfer.effectAllowed = "move";
    },
    overRow: (event: React.DragEvent<HTMLLIElement>, index: number) => {
      if (!dragging) return;
      event.preventDefault(); // the drop is only allowed on a target that says it is one
      event.dataTransfer.dropEffect = "move";
      setOverIndex(index);
    },
    leaveRow: (index: number) => setOverIndex((current) => (current === index ? null : current)),
    drop: (event: React.DragEvent<HTMLLIElement>, index: number) => {
      event.preventDefault();
      const pinId = dragging ?? event.dataTransfer.getData("text/plain");
      setDragging(null);
      setOverIndex(null);
      if (pinId) move(pinId, index);
    },
    endDrag: () => {
      setDragging(null);
      setOverIndex(null);
    },
    isDragging: (pinId: string) => dragging === pinId,
    isOver: (index: number) => overIndex === index && dragging !== null,
    moveUp: (pinId: string, index: number) => move(pinId, index - 1, "up"),
    moveDown: (pinId: string, index: number) => move(pinId, index + 1, "down"),
    registerButton: (key: string, node: HTMLButtonElement | null) => {
      if (node) buttons.current.set(key, node);
      else buttons.current.delete(key);
    },
    describe: nameOf,
  };
}

/**
 * Franchised buses and green minibuses are different worlds — different kerbs, different
 * names, different decisions — so the board lists them in separate sections. Clusters are
 * homogeneous by construction (see clusterNearbyStops), so the badge set decides it.
 */
const isMinibusStop = (cluster: StopCluster) => stopKind(cluster) === "minibus";

export function StopsView({
  clusters,
  loading,
  error,
  position,
  locationStatus,
  onTrack,
  onUseDefault,
  locateError,
  pinRows,
  savedCount,
  onMovePin,
  onRemovePin,
  onSelect,
  onRetry,
  onClearCache,
  now,
  routes,
  onTraceDeparture,
}: {
  clusters: StopCluster[];
  loading: boolean;
  error: unknown | null;
  position: { lat: number; lng: number; label: string; source: LocationSource; accuracyM?: number };
  locationStatus: LocationStatus;
  /** Start following the device again — the way back from the default stop. */
  onTrack: () => void;
  onUseDefault: () => void;
  locateError: string | null;
  pinRows: PinRow[];
  savedCount: number;
  /** Put a saved line at position `toIndex` on the board. */
  onMovePin: (pinId: string, toIndex: number) => void;
  onRemovePin: (pinId: string) => void;
  onSelect: (cluster: StopCluster) => void;
  onRetry: () => void;
  onClearCache: () => void;
  now: number;
  /** Route catalogue evidence used to enable following only when a departure has a journey. */
  routes: readonly RouteEntry[];
  onTraceDeparture: (line: LineGroup, arrival: Arrival, ordinal: string) => void;
}) {
  const { lang } = useLanguage();
  const t = useT();
  const board = usePinBoard(pinRows, onMovePin);
  const busStops = clusters.filter((cluster) => !isMinibusStop(cluster));
  const minibusStops = clusters.filter(isMinibusStop);
  const locating = locationStatus === "locating";
  const usingFallback = position.source === "default";
  /** The device is being watched right now — i.e. the board will move on its own. */
  const tracking = position.source === "gps";
  const heading = usingFallback ? t("location.title") : t("location.mineHeading");

  return (
    <div className="home-content space-y-5">
      <Card id="main-section-location" className="location-card scroll-mt-5 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
              {locating && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent"
                />
              )}
              {locating ? t("location.finding") : heading}
            </p>
            <p className="mt-0.5 break-words text-[15px] font-semibold">
              {locating && usingFallback ? t("location.asking") : position.label}
            </p>
          </div>
          {/*
            No Update button: the position is watched, not sampled, so there is nothing to
            press. What is left is the state of that watch, said plainly — following, or
            stopped on the default stop with the one way back.
          */}
          {tracking ? (
            <span className="flex shrink-0 items-center gap-1.5 rounded-lg bg-live-soft px-2.5 py-1.5 text-[11px] font-semibold text-live">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-live" />
              {t("location.following")}
            </span>
          ) : usingFallback ? (
            <button
              type="button"
              onClick={onTrack}
              className="shrink-0 rounded-lg border border-border bg-raised px-2.5 py-1.5 text-[12px] font-semibold text-accent transition-colors hover:bg-sunken"
            >
              {t("location.follow")}
            </button>
          ) : null}
        </div>

        {locateError && (
          <div className="mt-3 rounded-lg bg-warn-soft px-3 py-2">
            <p className="text-xs font-medium text-warn">{t(locateError as MessageKey)}</p>
            {usingFallback ? (
              <button
                type="button"
                onClick={onUseDefault}
                className="mt-1.5 text-xs font-semibold text-warn underline underline-offset-2"
              >
                {t("location.keepDefault")}
              </button>
            ) : null}
          </div>
        )}

        <dl className="mt-4 grid grid-cols-3 gap-2">
          <Stat label={t("board.busStops")} value={loading ? "—" : String(busStops.length)} />
          <Stat
            label={t("board.minibusStops")}
            value={loading ? "—" : String(minibusStops.length)}
          />
          <Stat label={t("board.savedCount")} value={String(savedCount)} />
        </dl>
      </Card>

      {position.source !== "default" && (
        <div id="main-section-rail-arrivals" className="scroll-mt-5">
          <RailEtaPanel position={position} />
        </div>
      )}

      {board.rows.length > 0 && (
        <Card id="main-section-saved-lines" className="scroll-mt-5">
          <SectionHeader
            title={t("saved.title")}
            hint={`${board.rows.length}`}
            action={
              board.canArrange ? (
                <button
                  type="button"
                  onClick={board.toggle}
                  aria-pressed={board.arranging}
                  className="shrink-0 rounded-lg border border-border bg-raised px-2.5 py-1 text-[12px] font-semibold text-accent transition-colors hover:bg-sunken"
                >
                  {board.arranging ? t("saved.done") : t("saved.reorder")}
                </button>
              ) : (
                <span className="shrink-0 text-xs text-faint">{board.rows.length}</span>
              )
            }
          />
          {board.arranging && (
            <p className="border-b border-border bg-sunken px-4 py-2 text-[11px] text-muted">
              {t("saved.arrangeHint")}
            </p>
          )}
          <ul className="divide-y divide-border" aria-label={t("saved.title")}>
            {board.rows.map((row, index) => {
              const { pinId, line, stopName, fare, loading: pinLoading } = row;
              /*
               * The labels of one bus, not of the number.
               *
               * A remark belongs to the departure that carries it — the 07:40 school-day trip is
               * not the 08:10 — so the board reads the marks off the arrivals it is about to
               * show, and a saved line with nothing marked looks exactly like the ordinary
               * service it is.
               */
              const marks = row.marks;
              /*
               * One row per bus, not one row per listing. A resolved duplicate stays one entry;
               * an unresolved one is restored to every announced pattern, exactly as on the
               * stop screen, so both boards answer with the same entries.
               */
              const presented = line ? presentArrivals(line.arrivals, routes) : [];
              // A bus that has left is not a countdown: a saved line cannot sit on yesterday's
              // time either. The presented list is already collapsed/expanded, so filtering is
              // the only step left.
              const arrivals = upcomingOnly(presented, now);
              const departures = arrivals;
              const nextArrivalOnly = departures[0]?.arrivalOnly ?? line?.arrivalOnly ?? false;
              /* Each surviving bus keeps its own labels: the marks were read per arrival. */
              const marksOf = (arrival: (typeof arrivals)[number]): LineMark[] => {
                const index = presented.indexOf(arrival);
                return index >= 0
                  ? (marks.departures[index] ?? [])
                  : line
                    ? (lineMarks({ ...line, arrivals: [arrival] }, { lang }).departures[0] ?? [])
                    : [];
              };
              /**
               * The marks of the line no bus can carry: its own service, a pattern the kerb does
               * not identify. On the saved board these describe the row itself, so they are
               * printed beside the next bus's own labels — and alone when nothing is predicted.
               */
              const rowMarks = unclaimedMarks(marks);
              const nextMarks = departures[0] ? [...marksOf(departures[0]), ...rowMarks] : rowMarks;
              const display = etaDisplay(departures[0] ?? null, now, lang);
              const tone = toneClasses(display.tone);
              const name = board.describe(row);
              // One row per line and direction: it prints the first upcoming departure's
              // terminus, as the stop row does, falling back to the line's own when nothing
              // is upcoming.
              const destination = displayName(
                pickName(departures[0]?.destination ?? line?.destination, lang),
              );
              const open = board.isOpen(pinId);
              return (
                <li
                  key={pinId}
                  draggable={board.arranging}
                  onDragStart={(event) => board.startDrag(event, pinId)}
                  onDragOver={(event) => board.overRow(event, index)}
                  onDragLeave={() => board.leaveRow(index)}
                  onDrop={(event) => board.drop(event, index)}
                  onDragEnd={board.endDrag}
                  className={[
                    board.arranging ? "cursor-grab active:cursor-grabbing" : "",
                    board.isDragging(pinId) ? "opacity-40" : "",
                    // Where the row will land: a line across the top edge of the row it is
                    // about to sit above reads as an insertion, where a filled row reads as a
                    // selection.
                    board.isOver(index)
                      ? "shadow-[inset_0_2px_0_0_var(--accent)] bg-accent-soft"
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div className="flex items-center gap-1">
                    {board.arranging && (
                      <span
                        aria-hidden="true"
                        className="select-none pl-3 text-[15px] leading-none text-faint"
                        title={t("saved.drag")}
                      >
                        ⠿
                      </span>
                    )}
                    {board.arranging ? (
                      /* Editing the order: the row is a handle, not a link. Opening a panel
                         mid-drag would move the row out from under the pointer. */
                      <div className="flex min-w-0 flex-1 items-start gap-3 py-2.5 pl-2 pr-4">
                        {line ? (
                          <RouteBadge
                            label={routeLabel(line.service)}
                            operator={cycleOperator(departures, line.operator)}
                            operators={line.operators}
                          />
                        ) : (
                          <span className="w-16 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-[14px] font-semibold">{destination}</p>
                          <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs text-faint">
                            <FareLabel fare={fare} arrivalOnly={nextArrivalOnly} />
                            <span className="min-w-0 break-words">{displayName(stopName)}</span>
                          </p>
                        </div>
                        <span className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            ref={(node) => board.registerButton(`${pinId}:up`, node)}
                            onClick={() => board.moveUp(pinId, index)}
                            disabled={index === 0}
                            aria-label={t("saved.moveUpAria", { name })}
                            title={t("saved.moveUp")}
                            className="rounded-lg px-1.5 py-1 text-[15px] leading-none text-muted transition-colors hover:bg-raised disabled:opacity-25"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            ref={(node) => board.registerButton(`${pinId}:down`, node)}
                            onClick={() => board.moveDown(pinId, index)}
                            disabled={index === board.rows.length - 1}
                            aria-label={t("saved.moveDownAria", { name })}
                            title={t("saved.moveDown")}
                            className="rounded-lg px-1.5 py-1 text-[15px] leading-none text-muted transition-colors hover:bg-raised disabled:opacity-25"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemovePin(pinId)}
                            aria-label={t("saved.removeAria", { name })}
                            title={t("saved.remove")}
                            className="rounded-lg px-1.5 py-1 text-[17px] leading-none text-warn"
                          >
                            ★
                          </button>
                        </span>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => board.toggleOpen(pinId)}
                          aria-expanded={open}
                          aria-controls={`saved-line-${pinId}`}
                          aria-label={t(open ? "saved.hideAria" : "saved.showAria", {
                            name,
                            stop: displayName(stopName),
                          })}
                          className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-left"
                        >
                          {line ? (
                            <RouteBadge
                              label={routeLabel(line.service)}
                              operator={cycleOperator(departures, line.operator)}
                              operators={line.operators}
                            />
                          ) : (
                            <span className="w-16 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">
                              <span className="min-w-0 truncate">{destination}</span>
                              {line && line.operators.length > 1 && departures[0] && (
                                <OperatorBadge
                                  operator={runnerOf(departures[0])}
                                  route={routeLabel(departures[0].service)}
                                  compact
                                />
                              )}
                            </p>
                            <p className="flex items-baseline gap-1.5 text-xs text-faint">
                              <FareLabel fare={fare} arrivalOnly={nextArrivalOnly} />
                              <span className="min-w-0 truncate">{displayName(stopName)}</span>
                            </p>
                            {/* The label of the bus this row counts down to, on the row itself:
                                it is that bus's attribute, not a heading for the saved line. */}
                            {!pinLoading && !open && !board.arranging && nextMarks.length > 0 && (
                              <div className="mt-1">
                                <MarkPills marks={nextMarks} />
                              </div>
                            )}
                          </div>
                          <span className="shrink-0 text-right">
                            <span
                              className={`flex items-center justify-end gap-1 text-[15px] font-semibold leading-none ${tone.text}`}
                            >
                              {!pinLoading && display.tone === "live" && <LiveSignal />}
                              <span className="num" aria-hidden="true">
                                {pinLoading ? "…" : display.primary}
                              </span>
                              {!pinLoading && (
                                <span className="sr-only">{etaDescription(display, lang)}</span>
                              )}
                            </span>
                            {!pinLoading && display.secondary && (
                              <span className={`num mt-1 block text-[11px] ${tone.sub}`}>
                                {display.secondary}
                              </span>
                            )}
                          </span>
                          <Chevron open={open} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemovePin(pinId)}
                          aria-label={t("saved.remove")}
                          title={t("saved.remove")}
                          className="shrink-0 px-3 py-2 text-[17px] leading-none text-warn"
                        >
                          ★
                        </button>
                      </>
                    )}
                  </div>

                  {row.error && (
                    <p role="status" className="px-4 pb-2 text-xs text-danger">
                      {t("saved.loadError")}
                    </p>
                  )}
                  {open && !board.arranging && (
                    <div
                      id={`saved-line-${pinId}`}
                      className="border-t border-border bg-sunken px-4 py-3"
                    >
                      {/*
                        Why the row opens at all: a board row is one line for the destination and
                        one for the stop, and the fare now shares that second line — so the two
                        names a rider cannot reconstruct ("Cheung Sha Wan (Kom Tsun Street)",
                        "Two International Finance Centre, Man Yiu Street") are exactly the ones
                        that get cut. The panel prints them whole, at the panel's width.
                      */}
                      <p className="text-[13px] font-semibold leading-snug text-text break-words">
                        {destination}
                      </p>
                      <p className="mt-1 text-[12px] leading-snug text-faint break-words">
                        {line
                          ? `${lineOperatorName(line.operators, line.service, line.operators.length === 1, lang)} · `
                          : null}
                        {fare !== null ? (
                          <span className="num font-medium text-muted">
                            {nextArrivalOnly ? t("stop.arrivalOnly") : fareDescription(fare, t)}:{" "}
                            {money(fare.amount)}
                          </span>
                        ) : (
                          <span>{t("fare.noPublished")}</span>
                        )}
                      </p>
                      <p className="mt-1 text-[12px] leading-snug text-faint break-words">
                        {displayName(stopName)}
                      </p>

                      {/*
                        What is true of the saved line rather than of one bus — its own service,
                        a pattern the kerb does not identify. A line with nothing predicted says
                        it here, where there is no departure to carry it.
                      */}
                      {rowMarks.length > 0 && (
                        <div className="mt-2">
                          <MarkPills marks={rowMarks} />
                        </div>
                      )}

                      {departures.length > 0 ? (
                        <ul className="mt-2 space-y-1">
                          {departures.slice(0, SAVED_LINE_DEPARTURES).map((arrival, i) => {
                            const when = etaDisplay(arrival, now, lang);
                            const whenTone = toneClasses(when.tone);
                            // The labels themselves, each naming its attribute: a sparkle beside
                            // the clock would leave the one thing the remark is for — "school
                            // days only" — unreadable.
                            const busMarks = marksOf(arrival);
                            const ordinal =
                              i === 0
                                ? t("eta.next")
                                : i === 1
                                  ? t("eta.then")
                                  : t("eta.ordinal", {
                                      ordinal:
                                        lang === "tc" ? String(i + 1) : englishOrdinal(i + 1),
                                    });
                            const traceLine =
                              line &&
                              departureTimeForFollowing(arrival) !== null &&
                              entryForDeparture(arrival, routes, line.destination) !== null
                                ? line
                                : null;
                            const content = (
                              <>
                                <span className="flex min-w-0 items-baseline gap-1.5">
                                  <span className="num shrink-0 whitespace-nowrap text-faint">
                                    {i === 0 ? t("eta.next") : i === 1 ? t("eta.then") : ""}
                                  </span>
                                  <span className={`num shrink-0 font-semibold ${whenTone.text}`}>
                                    {when.primary}
                                  </span>
                                  <span className="sr-only">{etaDescription(when, lang)}</span>
                                  {/*
                                    This bus's label, in full, on the bus's own row: the panel is
                                    where the sentence the collapsed row had to cut off becomes
                                    readable, and it does not need a line of its own to do it.
                                  */}
                                  <MarkPills marks={busMarks} />
                                  {arrival.arrivalOnly && (
                                    <span className="text-[11px] text-muted">
                                      {t("stop.arrivalOnly")}
                                    </span>
                                  )}
                                </span>
                                {when.secondary && (
                                  <span className={`num shrink-0 text-[12px] ${whenTone.sub}`}>
                                    {when.secondary}
                                  </span>
                                )}
                              </>
                            );
                            return (
                              <li key={`${arrival.etaIso ?? "none"}-${i}`}>
                                {traceLine ? (
                                  <button
                                    type="button"
                                    onClick={() => onTraceDeparture(traceLine, arrival, ordinal)}
                                    aria-label={t("stop.follow", {
                                      when: `${ordinal}, ${clockOf(arrival.etaIso!)}`,
                                    })}
                                    className="-mx-1 flex w-full items-baseline justify-between gap-3 rounded-lg px-1 py-0.5 text-left text-[13px] transition-colors hover:bg-raised"
                                  >
                                    {content}
                                    <span
                                      aria-hidden="true"
                                      className="shrink-0 text-[13px] text-faint"
                                    >
                                      ›
                                    </span>
                                  </button>
                                ) : (
                                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                                    {content}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        !row.error && (
                          <p className="mt-2 text-[13px] text-muted">
                            {pinLoading ? t("saved.checking") : t("saved.noPrediction")}
                          </p>
                        )
                      )}
                      {line && arrivals.length > SAVED_LINE_DEPARTURES && (
                        <p className="mt-1.5 text-[11px] text-faint">
                          {t("saved.more", { n: arrivals.length - SAVED_LINE_DEPARTURES })}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {error ? (
        <Card>
          <SectionHeader title={t("board.nearby")} />
          <LoadErrorCard error={error} onRetry={onRetry} onClearCache={onClearCache} />
        </Card>
      ) : (
        <>
          <StopGroup
            id="main-section-bus-stops"
            title={t("board.busStops")}
            subtitle={t("board.busStopsSub")}
            clusters={busStops}
            loading={loading}
            onSelect={onSelect}
          />
          <StopGroup
            id="main-section-minibus-stops"
            title={t("board.minibusStops")}
            subtitle={t("board.minibusSub")}
            clusters={minibusStops}
            loading={loading}
            onSelect={onSelect}
          />
          {!loading && clusters.length === 0 && (
            <Card>
              <SectionHeader title={t("board.nearby")} />
              <p className="px-4 py-4 text-sm text-muted">{t("board.none")}</p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function StopGroup({
  id,
  title,
  subtitle,
  clusters,
  loading,
  onSelect,
}: {
  id: string;
  title: string;
  subtitle: string;
  clusters: StopCluster[];
  loading: boolean;
  onSelect: (cluster: StopCluster) => void;
}) {
  const { lang } = useLanguage();
  const t = useT();
  if (!loading && clusters.length === 0) return null;

  // Two rows can share a name (poles either side of a terminus); keep the pole code then,
  // because it is the only thing distinguishing them.
  const ambiguous = duplicatedNames(clusters);

  return (
    <Card id={id} className="scroll-mt-5">
      <SectionHeader
        title={title}
        hint={loading ? t("app.loading") : `${clusters.length} · ${subtitle}`}
      />
      {loading && <SkeletonRows rows={4} showBadge={false} />}
      <ul className="divide-y divide-border">
        {clusters.map((cluster) => (
          <li key={cluster.id}>
            <button
              type="button"
              onClick={() => onSelect(cluster)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-sunken"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold leading-tight">
                  {clusterTitle(cluster, ambiguous.has(stopNameBase(cluster.name)), lang) ||
                    t("stop.unnamed")}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {stopDisplayOperators(cluster).map((op) => (
                    <OperatorBadge key={op} operator={op} compact />
                  ))}
                  <span className="num text-[11px] text-faint">
                    {distanceLabel(cluster.distanceM)}
                  </span>
                </div>
              </div>
              <Chevron />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
