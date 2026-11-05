import { Fragment, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  boardingFare,
  boardingFareStatus,
  entryKey,
  fareTableKey,
  isCurrentEntry,
  isSpecialVariant,
  lowestFare,
  traceDeparture,
  variantLabel,
  type RouteEntry,
  type StopInfo,
} from "@hkbus/core";
import { BackBar, Card, Chevron, SectionHeader, SkeletonRows } from "../components.js";
import {
  clockOf,
  displayName,
  distanceLabel,
  entryCode,
  money,
  OPERATOR_NAME,
  RemarkMessages,
  RouteBadge,
  stopLabel,
  useIsClipped,
  VariantTag,
} from "../ui.js";
import { fetchRouteStops, fetchRouteTimeline, fetchRunningVariants } from "../data/routes.js";
import { stopFareBook, type StopIndex } from "../data/stopIndex.js";

/** One group of switches: a segmented control drawn with theme tokens. */
function ToggleGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-full border border-border bg-raised p-0.5"
    >
      {children}
    </div>
  );
}

/** One switch inside a group. Disabled means "this operator does not run it that way". */
function TogglePill({
  active,
  special = false,
  disabled = false,
  onClick,
  children,
}: {
  active: boolean;
  special?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
        active
          ? special
            ? "bg-special-soft text-special"
            : "bg-accent-soft text-accent"
          : disabled
            ? "text-faint/50"
            : "text-muted hover:bg-sunken"
      }`}
    >
      {special && (
        <svg viewBox="0 0 12 12" aria-hidden="true" className="h-2.5 w-2.5" fill="currentColor">
          <path d="M6 0l1.6 4.4L12 6 7.6 7.6 6 12 4.4 7.6 0 6l4.4-1.6z" />
        </svg>
      )}
      {children}
    </button>
  );
}

/**
 * One route, end to end.
 *
 * Route search would be half a feature if picking "5C" only told you it exists, so this
 * lists the actual stop sequence with how far each stop is from you — the way you would
 * read the route map on the pole, but filtered to what is walkable.
 */
/** The departure a rider tapped at a stop, carried into the line view. */
export interface DepartureAnchor {
  /** `OPERATOR:stopId` of the stop it was tapped at. */
  stopKey: string;
  /** Its position on the route, when the feed gave one. */
  seq: number | null;
  /** The departure's own time, epoch milliseconds. */
  atMs: number;
  /** Which bus of the three at that stop it was, for the label ("2nd"). */
  ordinal: string;
}

export function RouteView({
  entry,
  index,
  origin,
  variants,
  directions,
  anchor,
  backLabel,
  onBack,
  onSwitchDirection,
  onSwitchVariant,
  onOpenStop,
  onClearAnchor,
}: {
  entry: RouteEntry;
  index: StopIndex;
  origin: { lat: number; lng: number };
  /** Every published variant of this line, ordinary service first. */
  variants: RouteEntry[];
  /** The same line in each direction, for the direction switch. */
  directions: { O: RouteEntry | null; I: RouteEntry | null };
  onBack: () => void;
  onSwitchDirection: (next: RouteEntry) => void;
  onSwitchVariant: (next: RouteEntry) => void;
  onOpenStop: (stop: StopInfo) => void;
  /** What the back button returns to — the stop, line or list you came from. */
  backLabel: string;
  /** Present when the view was opened by tapping one departure at a stop. */
  anchor?: DepartureAnchor | null;
  onClearAnchor?: () => void;
}) {
  const key = [
    entry.operator,
    entry.code,
    entry.direction,
    entry.serviceType ?? "",
    entry.routeSeq ?? "",
    // A Citybus number can run two different stop lists; without this the second one was
    // served the first one's cached answer and the switch appeared to do nothing.
    entry.variant ?? "",
  ].join(":");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["route-stops", key],
    queryFn: ({ signal }) => fetchRouteStops(entry, index, origin, signal),
    staleTime: 10 * 60 * 1000,
  });
  const rows = data?.rows ?? [];
  const published = data?.published ?? 0;

  // What boarding costs, stop by stop. One table per (operator, number, direction); the
  // stops not listed in it cost the full fare, which is why most rows repeat one number.
  const fareBook = stopFareBook();
  const fareTable = fareBook[fareTableKey(entry.operator, entry.code, entry.direction)];
  const cheapest = lowestFare(fareTable);
  const fareAt = (stopId: string) =>
    boardingFare(fareBook, entry.operator, entry.code, entry.direction, stopId);
  /*
   * A blank fare column means one of two things, and the route screen is the one place both
   * appear side by side: "nobody boards here" (KMB's tunnel interchanges and every line's
   * terminating stop, Citybus's drop-off-only tail) or "this journey has no published prices".
   * Telling them apart is the difference between an answer and a hole in the table.
   */
  const fareStatusAt = (stopId: string) =>
    boardingFareStatus(fareBook, entry.operator, entry.code, entry.direction, stopId);
  const hasNoBoarding = rows.some((row) => fareStatusAt(row.stop.stopId) === "no-boarding");

  /*
   * Following one bus down the route.
   *
   * The rider tapped a departure; what they want to know is when that same bus reaches the
   * rest of the stops. No operator publishes a vehicle id, so this asks every stop for its
   * own predictions (one call for KMB, one per stop for the others, cached) and lets
   * `traceDeparture` pick the one that fits the chain — see packages/core/src/timeline.ts.
   */
  /*
   * Which stop of *this* list the tap was at.
   *
   * The stop it tapped is the authority, not the number the feed sent with the arrival: the
   * ETA feed and the route-stop list number a route differently when a stop is missing from
   * the directory (Citybus 7 at Central Ferry: ETA says seq 1, the list says 2), and on a
   * jointly operated route the two companies number their own directions in opposite ways.
   * The tapped stop's key is the one identifier both sides agree on.
   */
  const anchorSeq = anchor
    ? (rows.find((row) => `${row.stop.operator}:${row.stop.stopId}` === anchor.stopKey)?.seq ?? anchor.seq)
    : null;

  const timeline = useQuery({
    queryKey: ["route-timeline", key, anchorSeq],
    queryFn: ({ signal }) => fetchRouteTimeline(entry, rows, index, signal),
    enabled: Boolean(anchor) && rows.length > 0,
    staleTime: 15_000,
    // The bus is moving; a rider watching this screen should see the chain move with it.
    refetchInterval: 25_000,
  });

  /*
   * Which variants are actually out there.
   *
   * A stop list can only say what is coming to that kerb. Whether the special service is
   * running at all today is a route-level question, and KMB answers it per service type —
   * one call each, so this is asked once per route the rider opens, not per stop.
   */
  const variantTypes = [...new Set(variants.map((variant) => variant.serviceType ?? 1))];
  const running = useQuery({
    queryKey: ["route-running", entry.operator, entry.code, entry.direction, variantTypes.join(",")],
    queryFn: ({ signal }) => fetchRunningVariants(entry, variantTypes, signal),
    enabled: variantTypes.length > 1 && (entry.operator === "KMB" || entry.operator === "LWB"),
    staleTime: 30_000,
    refetchInterval: 45_000,
  });

  const traced = new Map<number, { atMs: number | null; state: string }>();
  if (anchor && anchorSeq !== null && timeline.data) {
    const predictions = rows.map((row) => ({
      seq: row.seq,
      times: timeline.data.byStop.get(`${row.stop.operator}:${row.stop.stopId}`) ?? [],
    }));
    for (const stop of traceDeparture(predictions, anchorSeq, anchor.atMs)) {
      traced.set(stop.seq, { atMs: stop.atMs, state: stop.state });
    }
  }
  /*
   * Where the operator stops predicting.
   *
   * The feeds list only the next two or three buses per stop, which for a long route is about
   * twenty-five minutes of insight. Past that the bus is simply beyond what anyone has
   * published yet, so those rows get a single dividing line instead of twenty dashes.
   */
  const tracedSeqs = rows.filter((row) => traced.get(row.seq)?.atMs != null).map((row) => row.seq);
  const firstTraced = tracedSeqs.length > 0 ? Math.min(...tracedSeqs) : null;
  const lastTraced = tracedSeqs.length > 0 ? Math.max(...tracedSeqs) : null;
  const earlierUnknown = anchor && firstTraced !== null && (rows[0]?.seq ?? 0) < firstTraced;

  /** Past the ends of what the operator publishes, where the divider speaks instead of a dash. */
  const beyondPrediction = (seq: number) =>
    (lastTraced !== null && seq > lastTraced) || (firstTraced !== null && seq < firstTraced);

  const anchorLabel = anchor ? clockOf(new Date(anchor.atMs).toISOString()) : "";
  const anchorName = anchor
    ? (rows.find((row) => `${row.stop.operator}:${row.stop.stopId}` === anchor.stopKey)?.stop.name ?? null)
    : null;

  /**
   * One sentence saying which service variants have buses on the road now.
   *
   * Only KMB and LWB publish service types per arrival, so only they get this; the others
   * fall through to null and the line is not drawn at all.
   */
  const runningTypes = running.data ?? [];
  const runningLine = (() => {
    if (variantTypes.length < 2 || runningTypes.length === 0) return null;
    const standard = runningTypes.includes(1);
    const specials = runningTypes.filter((type) => type !== 1);
    if (specials.length > 0 && standard) {
      return `Running now: the standard service and ${specials.length === 1 ? "one special" : `${specials.length} special`} variant${specials.length === 1 ? "" : "s"}.`;
    }
    if (specials.length > 0) return "Running now: the special service only — no standard bus is out.";
    return "Running now: the standard service only — no special bus is out.";
  })();

  /**
   * The route's own two names, which are the only text on this screen that can be longer
   * than the card. Nothing is hidden behind the toggle unless something is actually cut.
   */
  const [headerOpen, setHeaderOpen] = useState(false);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const originRef = useRef<HTMLParagraphElement | null>(null);
  const clipped = useIsClipped(
    `${entry.operator}:${entryCode(entry)}:${entry.direction}:${entry.variant ?? ""}`,
    headerOpen,
    titleRef,
    originRef,
  );

  return (
    <div className="space-y-4">
      <Card>
        <BackBar label={backLabel} onBack={onBack} />

        <div className="px-4 pb-4 pt-1">
          <div className="flex items-center gap-3">
            <RouteBadge label={entryCode(entry)} operator={entry.operator} />
            <div className="min-w-0">
              {/*
                Both names come from the operator and can be long — "Kowloon Bay (Zero Carbon
                Building)" beside a route badge on a 390 px phone is cut in half. Collapsed,
                one line each, so the card keeps its shape; opened, they take as many lines as
                they need, because "from Kowloon Bay (Zero Carbon Buildi…" is not a place.
              */}
              <h1
                ref={titleRef}
                className={`text-[19px] font-semibold leading-snug tracking-tight ${
                  headerOpen ? "break-words" : "truncate"
                }`}
              >
                {displayName(entry.destination.en || entry.destination.tc) || "—"}
              </h1>
              <p
                ref={originRef}
                className={`mt-0.5 text-[12px] text-muted ${headerOpen ? "break-words" : "truncate"}`}
              >
                from {displayName(entry.origin.en || entry.origin.tc) || "—"}
              </p>
              {(headerOpen || clipped) && (
                <button
                  type="button"
                  onClick={() => setHeaderOpen((open) => !open)}
                  aria-expanded={headerOpen}
                  className="mt-1 rounded text-[11.5px] font-semibold text-accent hover:underline"
                >
                  {headerOpen ? "Show less" : "Show full name"}
                </button>
              )}
            </div>
          </div>

          <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
            <span>{OPERATOR_NAME[entry.operator]}</span>
            {isSpecialVariant(entry) && <span>· {variantLabel(entry, variants)}</span>}
            {entry.operator === "GMB" && (
              <span className="normal-case tracking-normal">
                <VariantTag
                  text={
                    entry.description && (entry.description.en || entry.description.tc)
                      ? displayName(entry.description.en || entry.description.tc)
                      : "Normal"
                  }
                />
              </span>
            )}
            {typeof entry.fare === "number" && (
              // The price of the whole journey, which is what the operators publish: KMB's
              // own stop list falls from $8.2 to $5.8 along 1A, so boarding short costs less
              // than this. Adults only — Citybus also publishes child and senior fares, but
              // the one figure a row can carry without a label is the full adult fare.
              <span className="normal-case tracking-normal">
                · Full fare {money(entry.fare)}
                {/* A mid-route kerb pays the section fare, not this one. Saying so in the
                    header is the difference between a price and the price you pay. */}
                {cheapest !== null && ` · from ${money(cheapest)}`}
                {hasNoBoarding && " · — no boarding"}
              </span>
            )}
          </p>

          {/*
            What this pattern is, in the operator's terms.
            
            Two Citybus patterns of one number can share both termini and differ only in the
            middle, which no destination and no pill can express. The build names the stop
            where they part company, so the rider who picked the second pill can see what it
            bought: "via Wilson Trail · not via Chung Hom Kok Fire Station".
          */}
          {entry.operator === "CTB" && entry.variant !== undefined && entry.description && (
            // The same violet a KMB special departure's remark gets, because it is the same
            // kind of statement: this bus is not the plain all-day one, and here is how. The
            // note names every stop that differs and wraps rather than truncates — it is the
            // whole reason a rider chose this pattern over the one above it.
            <div className="mt-2">
              <RemarkMessages
                labels={[`This pattern: ${displayName(entry.description.en || entry.description.tc)}`]}
              />
            </div>
          )}
          {/*
            Two switches, both always present on the line view: which way the bus runs, and
            which service variant it is. Operators that split a number by service_type get
            the second one; every operator gets the first.
          */}
          <div className="mt-2 space-y-2">
            <ToggleGroup label="Direction">
              <TogglePill
                active={entry.direction === "O"}
                disabled={!directions.O}
                onClick={() => directions.O && onSwitchDirection(directions.O)}
              >
                Outbound
              </TogglePill>
              <TogglePill
                active={entry.direction === "I"}
                disabled={!directions.I}
                onClick={() => directions.I && onSwitchDirection(directions.I)}
              >
                Inbound
              </TogglePill>
            </ToggleGroup>

            {variants.length > 1 && (
              <ToggleGroup label="Service variant">
                {variants.map((variant) => (
                  <TogglePill
                    key={entryKey(variant)}
                    active={isCurrentEntry(variant, entry)}
                    special={isSpecialVariant(variant)}
                    onClick={() =>
                      !isCurrentEntry(variant, entry) && onSwitchVariant(variant)
                    }
                  >
                    {variantLabel(variant, variants)}
                  </TogglePill>
                ))}
              </ToggleGroup>
            )}

            {/*
              Which variants are on the road, not which are on the timetable.

              The switch above lists what the operator publishes; this says what it is
              running today. Without it a rider could see a Special pill and have no way to
              tell whether it means "this bus" or "this service, some days". Nothing is
              claimed when no variant answered, because "no data" and "no special today" are
              different statements.
            */}
            {runningLine && (
              <p className="text-[11.5px] leading-snug text-faint">{runningLine}</p>
            )}
          </div>
          {/*
            Citybus runs some numbers as several patterns — same number, different hours or a
            different routeing — and its feed says nothing about which is which. The operator
            does, on the route page, so those descriptions are carried through to here:
            "Monday to Friday only, Morning Peak only" is the difference between a bus that is
            coming and a bus that only runs on weekday mornings. The pattern belongs to the
            direction shown, so it moves when the direction switch does.
          */}
          {entry.patterns && entry.patterns.length > 0 && (
            <div className="mt-2.5 rounded-lg bg-sunken px-2.5 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                Service patterns
              </p>
              <ul className="mt-1 space-y-1 text-[12px] leading-snug text-muted">
                {entry.patterns.map((pattern) => (
                  <li key={pattern.note}>
                    {pattern.note}
                    {typeof pattern.fare === "number" && pattern.fare !== entry.fare && (
                      <span className="text-faint"> · {money(pattern.fare)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Card>

      {anchor && (
        <Card>
          <div className="flex items-start gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold">
                Following the <span className="num">{anchorLabel}</span> departure
                {anchorName ? ` from ${stopLabel(anchorName)}` : ""}
              </p>
              <p className="mt-1 text-[11px] leading-snug text-muted">
                Each stop shows when <em>this bus</em> is predicted to reach it, from the
                operator’s own predictions. A dash means no time is listed for it there — it is
                not a guess.
              </p>
            </div>
            {onClearAnchor && (
              <button
                type="button"
                onClick={onClearAnchor}
                className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-accent hover:bg-sunken"
              >
                Stop
              </button>
            )}
          </div>
        </Card>
      )}

      <Card>
        <SectionHeader
          title="Stops on this route"
          hint={
            isLoading
              ? "Loading…"
              : anchor && timeline.isLoading
                ? "Tracing…"
                : `${rows.length} stops`
          }
        />

        {isError && (
          <p className="px-4 py-4 text-sm text-danger">
            Could not load this route’s stops. Check your connection and try again.
          </p>
        )}
        {isLoading && <SkeletonRows rows={6} showBadge={false} />}
        {!isLoading && !isError && rows.length === 0 && (
          // Say which of the two causes it is — "no stop list published" is not the same
          // as "our directory is out of date", and the rider's next move differs.
          <p className="px-4 py-4 text-sm text-muted">
            {published === 0
              ? `${OPERATOR_NAME[entry.operator]} publishes no stop list for this route, so there is nothing to show. You can still see arrivals by opening the stop itself.`
              : "This route's stops are missing from the local stop directory. Reload the app to fetch a newer directory."}
          </p>
        )}

        <ul className="divide-y divide-border">
          {earlierUnknown && (
            <li className="bg-sunken px-4 py-2 text-[11px] font-medium text-muted">
              {OPERATOR_NAME[entry.operator]} lists no time for this bus at the stops before here —
              open a stop to see the buses it lists now.
            </li>
          )}
          {rows.map((row, position) => (
            <Fragment key={`${row.stop.operator}:${row.stop.stopId}`}>
            {anchor &&
              lastTraced !== null &&
              row.seq > lastTraced &&
              (position === 0 || (rows[position - 1]?.seq ?? 0) <= lastTraced) && (
                <li className="bg-sunken px-4 py-2 text-[11px] font-medium text-muted">
                  {OPERATOR_NAME[entry.operator]} lists no time for this bus at the stops after here
                  — open a stop to see the buses it lists now.
                </li>
              )}
            <li>
              <button
                type="button"
                onClick={() => onOpenStop(row.stop)}
                className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-sunken ${
                  `${row.stop.operator}:${row.stop.stopId}` === anchor?.stopKey ? "bg-accent-soft" : ""
                }`}
              >
                <span className="num w-6 shrink-0 text-right text-[11px] text-faint">{row.seq}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold leading-tight">
                    {stopLabel(row.stop.name)}
                  </p>
                  <p className="num mt-0.5 text-[11px] text-faint">
                    {`${row.stop.operator}:${row.stop.stopId}` === anchor?.stopKey
                      ? "You tapped this stop"
                      : Number.isFinite(row.distanceM)
                        ? `${distanceLabel(row.distanceM)} away`
                        : "distance unavailable"}
                  </p>
                </div>
                {typeof fareAt(row.stop.stopId) === "number" ? (
                  <span
                    className="num shrink-0 text-right text-[12px] font-semibold text-muted"
                    title="Fare when boarding here"
                  >
                    {money(fareAt(row.stop.stopId) as number)}
                  </span>
                ) : (
                  fareStatusAt(row.stop.stopId) === "no-boarding" && (
                    // Not a missing price: the operator sells no ticket at this kerb. A dash
                    // says "checked, nothing here" where an empty cell says "we forgot".
                    <span
                      className="num shrink-0 text-right text-[12px] font-semibold text-faint"
                      title="No fare when boarding here — the bus does not pick up at this stop"
                      aria-label="No fare when boarding here"
                    >
                      —
                    </span>
                  )
                )}
                {anchor && (
                  <span className="num shrink-0 text-right text-[13px] font-semibold text-accent">
                    {beyondPrediction(row.seq)
                      ? "" // the divider above already said why
                      : traced.get(row.seq)?.atMs != null
                        ? clockOf(new Date(traced.get(row.seq)!.atMs!).toISOString())
                        : timeline.isLoading
                          ? ""
                          : "—"}
                  </span>
                )}
                <Chevron />
              </button>
            </li>
            </Fragment>
          ))}
        </ul>
      </Card>
    </div>
  );
}
