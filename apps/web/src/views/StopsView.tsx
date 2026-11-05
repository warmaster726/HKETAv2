import { useEffect, useRef, useState } from "react";
import { stopKind, stopNameBase, type LineFare, type StopCluster } from "@hkbus/core";
import type { LocationSource, LocationStatus } from "../data/location.js";
import { Card, Chevron, LoadErrorCard, SectionHeader, SkeletonRows, Stat } from "../components.js";
import {
  displayName,
  distanceLabel,
  etaDescription,
  etaDisplay,
  LiveSignal,
  money,
  operatorNames,
  runnerOf,
  OperatorBadge,
  RemarkMessages,
  RouteBadge,
  routeLabel,
  SpecialTag,
  clusterTitle,
  duplicatedNames,
  toneClasses,
} from "../ui.js";
import type { LineGroup } from "../data/lines.js";
import { departureViolet } from "../lineLabels.js";

export interface PinRow {
  pinId: string;
  line: LineGroup | null;
  stopName: string;
  /**
   * What boarding this saved line at this kerb costs, and which question the number answers —
   * a section fare for a franchised bus, the route's own price for a minibus. Null while the
   * catalogue is still loading, or when the operator publishes no price for this stop.
   */
  fare: LineFare | null;
  loading: boolean;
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
const fareDescription = (fare: LineFare) =>
  fare.basis === "boarding" ? "Fare to board here" : "Full fare";

/**
 * The fare, as the row shows it: the number a rider reads, and — for a screen reader — which
 * question it answers, so "$14.5" is not mistaken for an end-to-end price it is not.
 */
function FareLabel({ fare }: { fare: LineFare | null }) {
  if (fare === null) return null;
  return (
    <>
      <span className="sr-only">{fareDescription(fare)} </span>
      <span
        className="num shrink-0 font-medium text-muted"
        title={`${fareDescription(fare)}: ${money(fare.amount)}`}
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
  const [arranging, setArranging] = useState(false);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const focusAfter = useRef<{ pinId: string; direction: "up" | "down" } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());

  const nameOf = (row: PinRow) =>
    displayName(row.line?.destination?.en || row.line?.destination?.tc) || displayName(row.stopName);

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
}: {
  clusters: StopCluster[];
  loading: boolean;
  error: unknown | null;
  position: { label: string; source: LocationSource; accuracyM?: number };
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
}) {
  const board = usePinBoard(pinRows, onMovePin);
  const busStops = clusters.filter((cluster) => !isMinibusStop(cluster));
  const minibusStops = clusters.filter(isMinibusStop);
  const locating = locationStatus === "locating";
  const usingFallback = position.source === "default";
  /** The device is being watched right now — i.e. the board will move on its own. */
  const tracking =
    position.source === "gps" ||
    (position.source === "cached" && locationStatus !== "denied" && locationStatus !== "insecure");
  const heading = usingFallback
    ? "Default location"
    : position.source === "cached"
      ? "Last known location"
      : "My location";

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
              {locating && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent"
                />
              )}
              {locating ? "Finding your location" : heading}
            </p>
            <p className="mt-0.5 truncate text-[15px] font-semibold">
              {locating && usingFallback ? "Asking your device…" : position.label}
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
              Following
            </span>
          ) : usingFallback ? (
            <button
              type="button"
              onClick={onTrack}
              className="shrink-0 rounded-lg border border-border bg-raised px-2.5 py-1.5 text-[12px] font-semibold text-accent transition-colors hover:bg-sunken"
            >
              Follow me
            </button>
          ) : null}
        </div>

        {locateError && (
          <div className="mt-3 rounded-lg bg-warn-soft px-3 py-2">
            <p className="text-xs font-medium text-warn">{locateError}</p>
            {usingFallback ? (
              <button
                type="button"
                onClick={onUseDefault}
                className="mt-1.5 text-xs font-semibold text-warn underline underline-offset-2"
              >
                Keep the default stop and browse from there
              </button>
            ) : null}
          </div>
        )}

        <dl className="mt-4 grid grid-cols-3 gap-2">
          <Stat label="Bus stops" value={loading ? "—" : String(busStops.length)} />
          <Stat label="Minibus stops" value={loading ? "—" : String(minibusStops.length)} />
          <Stat label="Saved lines" value={String(savedCount)} />
        </dl>
      </Card>

      {board.rows.length > 0 && (
        <Card>
          <SectionHeader
            title="Saved lines"
            hint={`${board.rows.length}`}
            action={
              board.canArrange ? (
                <button
                  type="button"
                  onClick={board.toggle}
                  aria-pressed={board.arranging}
                  className="shrink-0 rounded-lg border border-border bg-raised px-2.5 py-1 text-[12px] font-semibold text-accent transition-colors hover:bg-sunken"
                >
                  {board.arranging ? "Done" : "Reorder"}
                </button>
              ) : (
                <span className="shrink-0 text-xs text-faint">{board.rows.length}</span>
              )
            }
          />
          {board.arranging && (
            <p className="border-b border-border bg-sunken px-4 py-2 text-[11px] text-muted">
              Drag a row by its handle, or use the arrows, to set the order.
            </p>
          )}
          <ul className="divide-y divide-border" aria-label="Saved lines">
            {board.rows.map((row, index) => {
              const { pinId, line, stopName, fare, loading: pinLoading } = row;
              /*
               * The violet of one bus, not of the number.
               *
               * A remark belongs to the departure that carries it — the 07:40 school-day trip is
               * not the 08:10 — so the board reads the marks off the arrivals it is about to
               * show, and a saved line with nothing marked looks exactly like the ordinary
               * service it is.
               */
              const violets = line ? departureViolet(line.arrivals) : [];
              // A jointly operated number arrives from two companies, so each departure says
              // which one it is: the badge on the row names the next bus, not every bus.
              const joint = (line?.operators.length ?? 0) > 1;
              const display = etaDisplay(line?.arrivals[0] ?? null, now);
              const tone = toneClasses(display.tone);
              const name = board.describe(row);
              const destination = displayName(line?.destination?.en || line?.destination?.tc);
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
                        title="Drag to reorder"
                      >
                        ⠿
                      </span>
                    )}
                    {board.arranging ? (
                      /* Editing the order: the row is a handle, not a link. Opening a panel
                         mid-drag would move the row out from under the pointer. */
                      <div className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-2 pr-4">
                        {line ? (
                          <RouteBadge label={routeLabel(line.service)} operator={line.operator} />
                        ) : (
                          <span className="w-16 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold">{destination}</p>
                          <p className="flex items-baseline gap-1.5 text-xs text-faint">
                            <FareLabel fare={fare} />
                            <span className="min-w-0 truncate">{displayName(stopName)}</span>
                          </p>
                        </div>
                        <span className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            ref={(node) => board.registerButton(`${pinId}:up`, node)}
                            onClick={() => board.moveUp(pinId, index)}
                            disabled={index === 0}
                            aria-label={`Move ${name} up`}
                            title="Move up"
                            className="rounded-lg px-1.5 py-1 text-[15px] leading-none text-muted transition-colors hover:bg-raised disabled:opacity-25"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            ref={(node) => board.registerButton(`${pinId}:down`, node)}
                            onClick={() => board.moveDown(pinId, index)}
                            disabled={index === board.rows.length - 1}
                            aria-label={`Move ${name} down`}
                            title="Move down"
                            className="rounded-lg px-1.5 py-1 text-[15px] leading-none text-muted transition-colors hover:bg-raised disabled:opacity-25"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemovePin(pinId)}
                            aria-label={`Remove ${name} from saved lines`}
                            title="Remove saved line"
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
                          aria-label={`${open ? "Hide" : "Show"} details for ${name} at ${displayName(stopName)}`}
                          className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-left"
                        >
                          {line ? (
                            <RouteBadge label={routeLabel(line.service)} operator={line.operator} />
                          ) : (
                            <span className="w-16 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">
                              <span className="min-w-0 truncate">{destination}</span>
                              {/*
                                The next bus's own remark, and only that: this row is counting
                                down to one departure, so the label describes that one. A line
                                whose next bus is ordinary shows no pill at all.
                              */}
                              {!open && violets[0] && (violets[0].special || violets[0].text) && (
                                <SpecialTag text={violets[0].text} maxWidth="max-w-full" />
                              )}
                              {joint && line?.arrivals[0] && (
                                <OperatorBadge operator={runnerOf(line.arrivals[0])} compact />
                              )}
                            </p>
                            <p className="flex items-baseline gap-1.5 text-xs text-faint">
                              <FareLabel fare={fare} />
                              <span className="min-w-0 truncate">{displayName(stopName)}</span>
                            </p>
                          </div>
                          <span className="shrink-0 text-right">
                            <span
                              className={`flex items-center justify-end gap-1 text-[15px] font-semibold leading-none ${tone.text}`}
                            >
                              {!pinLoading && display.tone === "live" && <LiveSignal />}
                              <span className="num" aria-hidden="true">
                                {pinLoading ? "…" : display.primary}
                              </span>
                              {!pinLoading && <span className="sr-only">{etaDescription(display)}</span>}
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
                          aria-label="Remove saved line"
                          title="Remove saved line"
                          className="shrink-0 px-3 py-2 text-[17px] leading-none text-warn"
                        >
                          ★
                        </button>
                      </>
                    )}
                  </div>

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
                          ? `${operatorNames(line.operators, line.operators.length === 1)} · `
                          : null}
                        {fare !== null ? (
                          <span className="num font-medium text-muted">
                            {fareDescription(fare)}: {money(fare.amount)}
                          </span>
                        ) : (
                          <span>No published fare for this stop</span>
                        )}
                      </p>
                      <p className="mt-1 text-[12px] leading-snug text-faint break-words">
                        {displayName(stopName)}
                      </p>

                      {line && line.arrivals.length > 0 ? (
                        <ul className="mt-2 space-y-1">
                          {line.arrivals.slice(0, SAVED_LINE_DEPARTURES).map((arrival, i) => {
                            const when = etaDisplay(arrival, now);
                            const whenTone = toneClasses(when.tone);
                            const violet = violets[i];
                            // The words themselves: a sparkle beside the clock would leave the
                            // one thing the remark is for — "school days only" — unreadable.
                            const words = violet
                              ? violet.text ?? (violet.special ? "Special trip" : null)
                              : null;
                            return (
                              <li key={`${arrival.etaIso ?? "none"}-${i}`} className="text-[13px]">
                                <div className="flex items-baseline justify-between gap-3">
                                  <span className="flex min-w-0 items-baseline gap-1.5">
                                    <span className="num shrink-0 text-faint">
                                      {i === 0 ? "Next" : i === 1 ? "Then" : ""}
                                    </span>
                                    <span className={`num shrink-0 font-semibold ${whenTone.text}`}>
                                      {when.primary}
                                    </span>
                                    <span className="sr-only">{etaDescription(when)}</span>
                                    {joint && <OperatorBadge operator={runnerOf(arrival)} compact />}
                                  </span>
                                  {when.secondary && (
                                    <span className={`num shrink-0 text-[12px] ${whenTone.sub}`}>
                                      {when.secondary}
                                    </span>
                                  )}
                                </div>
                                {/*
                                  The label of this bus, in full, under the bus it belongs to.
                                  Wrapping is the point: this panel is where the sentence the
                                  collapsed row had to cut off becomes readable.
                                */}
                                {words && (
                                  <div className="mt-1">
                                    <RemarkMessages labels={[words]} />
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="mt-2 text-[13px] text-muted">
                          {pinLoading ? "Checking the feed…" : "No prediction for this line right now."}
                        </p>
                      )}
                      {line && line.arrivals.length > SAVED_LINE_DEPARTURES && (
                        <p className="mt-1.5 text-[11px] text-faint">
                          +{line.arrivals.length - SAVED_LINE_DEPARTURES} more later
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
          <SectionHeader title="Nearby stops" />
          <LoadErrorCard error={error} onRetry={onRetry} onClearCache={onClearCache} />
        </Card>
      ) : (
        <>
          <StopGroup
            title="Bus stops"
            subtitle="KMB · LWB · Citybus"
            clusters={busStops}
            loading={loading}
            onSelect={onSelect}
          />
          <StopGroup
            title="Minibus stops"
            subtitle="Green minibus"
            clusters={minibusStops}
            loading={loading}
            onSelect={onSelect}
          />
          {!loading && clusters.length === 0 && (
            <Card>
              <SectionHeader title="Nearby stops" />
              <p className="px-4 py-4 text-sm text-muted">No stops within 500 m.</p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function StopGroup({
  title,
  subtitle,
  clusters,
  loading,
  onSelect,
}: {
  title: string;
  subtitle: string;
  clusters: StopCluster[];
  loading: boolean;
  onSelect: (cluster: StopCluster) => void;
}) {
  if (!loading && clusters.length === 0) return null;

  // Two rows can share a name (poles either side of a terminus); keep the pole code then,
  // because it is the only thing distinguishing them.
  const ambiguous = duplicatedNames(clusters);

  return (
    <Card>
      <SectionHeader
        title={title}
        hint={loading ? "Loading…" : `${clusters.length} · ${subtitle}`}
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
                  {clusterTitle(cluster, ambiguous.has(stopNameBase(cluster.name))) ||
                    "Unnamed stop"}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {cluster.operators.map((op) => (
                    <OperatorBadge key={op} operator={op} compact />
                  ))}
                  <span className="num text-[11px] text-faint">{distanceLabel(cluster.distanceM)}</span>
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
