import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  boardingFare,
  fareTableForDate,
  boardingFareStatus,
  callAtStop,
  entryKey,
  fareTableKey,
  isCurrentEntry,
  gmbFlatFare,
  gmbFullFare,
  gmbStopFare,
  haversineMeters,
  lowestFare,
  patternNote,
  routeRowKey,
  followDepartureBestEffort,
  type FollowSession,
  type FollowedDepartureContext,
  type FollowedStop,
  type Operator,
  type RouteEntry,
  type StopInfo,
} from "@hkbus/core";
import { isCircularRoute } from "@hkbus/domain";
import { BackBar, Card, Chevron, SectionHeader, SkeletonRows } from "../components.js";
import { useLanguage, useT } from "../i18n.js";
import { entryMarks, journeyMark, type LineMark } from "../lineLabels.js";
import {
  clockOf,
  displayName,
  distanceLabel,
  entryCode,
  money,
  operatorNames,
  regionName,
  MarkContents,
  MarkPills,
  pickName,
  RouteBadge,
  plateOperator,
  stopLabel,
  useIsClipped,
  journeyName,
} from "../ui.js";
import { fetchRouteStops, fetchRouteTimeline, routeStopsKey } from "../data/routes.js";
import { localDepartureInstanceIdAtPatternOrigin } from "../data/departure.js";
import type { JointLineChoices } from "../data/jointLine.js";
import { gmbFareBook, gmbRegionOf, stopFareBook, type StopIndex } from "../data/stopIndex.js";

/** The selector shell and its active pills share one fixed corner radius. */
const TOGGLE_RADIUS = "rounded-2xl";

/** One group of switches: a segmented control drawn with theme tokens. */
function ToggleGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`flex w-fit max-w-full flex-wrap items-center gap-0.5 ${TOGGLE_RADIUS} border border-border bg-raised p-0.5`}
    >
      {children}
    </div>
  );
}

/** One switch inside a group. Disabled means "this operator does not run it that way". */
/**
 * One pill of a switch: a direction, a service type, a journey.
 *
 * A pill for a journey that is not the number's ordinary service carries the app's own violet
 * mark — the diamond, the attribute it names, then the words — instead of a bare label with a
 * diamond stuck beside it. `MarkContents` is the same element the stop screen's rows and the
 * line page's header draw, so "✦ Service · Special trip" is one thing in the app: a KMB service
 * type and a Citybus alternate pattern are marked the same way, in the same violet, wherever a
 * rider meets them. Violet is not a selection state here — it says what the bus is, so it shows
 * whether or not the pill is the one on screen; being on screen is the tint behind it.
 */
function TogglePill({
  active,
  mark = null,
  disabled = false,
  onClick,
  ariaLabel,
  title,
  children,
}: {
  active: boolean;
  mark?: LineMark | null;
  disabled?: boolean;
  onClick: () => void;
  ariaLabel?: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`flex min-w-0 max-w-full flex-wrap items-center gap-1 ${TOGGLE_RADIUS} px-2.5 py-1 text-left text-[11px] font-semibold transition-colors ${
        active
          ? mark
            ? "bg-special-soft text-special"
            : "bg-accent-soft text-accent"
          : disabled
            ? "text-faint/50"
            : mark
              ? "text-special hover:bg-special-soft"
              : "text-muted hover:bg-sunken"
      }`}
    >
      {mark ? <MarkContents mark={mark} /> : children}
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
  /** Same native journey/call's prediction window at selection, excluding joint partners. */
  times?: readonly number[];
  /** Existing origin-confirmed local ID carried in from a matched mid-stop event. */
  departureInstanceId?: string;
  /** The tapped row was a scheduled timetable departure, not a live prediction. */
  scheduled?: boolean;
}

export function RouteView({
  entry,
  index,
  now,
  origin,
  variants,
  operators,
  directions,
  joint = null,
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
  now: number;
  origin: { lat: number; lng: number };
  /** Every published variant of this line, ordinary service first. */
  variants: RouteEntry[];
  /**
   * Every company that runs this number, when it is a jointly operated one.
   *
   * A cross-harbour number is one line to a rider and two companies' data to us, so the page is
   * one page: it is painted in both companies' colours, it names both, and it does not ask the
   * rider which company's bus they meant.
   */
  operators: readonly Operator[];
  /** The same line in each direction, for the direction switch. */
  directions: { O: RouteEntry | null; I: RouteEntry | null };
  /**
   * The same switches for a jointly operated number, built from the joint ledger.
   *
   * Present only when this number is run by two companies and both companies' stop sequences
   * have arrived; null means the page falls back to its own `service_type` pills, which is what
   * every other number uses. `variants` and `directions` are ignored when it is present — the
   * two companies' letters and service types do not line up, so there is nothing to merge.
   */
  joint?: JointLineChoices | null;
  onBack: () => void;
  onSwitchDirection: (next: RouteEntry) => void;
  onSwitchVariant: (next: RouteEntry) => void;
  onOpenStop: (stop: StopInfo, followedContext?: FollowedDepartureContext) => void;
  /** What the back button returns to — the stop, line or list you came from. */
  backLabel: string;
  /** Present when the view was opened by tapping one departure at a stop. */
  anchor?: DepartureAnchor | null;
  onClearAnchor?: () => void;
}) {
  const { lang } = useLanguage();
  const t = useT();
  const standardJourneyLabel = t("stop.standard");
  /*
   * The line's own violet, read off the journey pill that is pressed.
   *
   * A joint number elects its standard per number, not per company code, so the row that is
   * plain for its operator can still be the number's alternate — R8's direct run is that. When
   * the plate asked the row and the switch asked the ledger, the two answered differently: one
   * page carried a violet tag over a violet pill, the next carried none, and the same journey
   * was described in different words depending on which company's row had been opened. The
   * verdict now comes from the switch, which is what the rider is looking at.
   */
  const pressedJourney = joint?.journeys.find((journey) => journey.active) ?? null;
  const jointPatternSelector = Boolean(joint && joint.journeys.length > 1);
  const routePatternSelector = !joint && variants.length > 1;
  const patternSelector = jointPatternSelector || routePatternSelector;
  const selectedJointPatternNumber =
    jointPatternSelector && pressedJourney
      ? joint!.journeys.findIndex((journey) => journey.id === pressedJourney.id) + 1
      : 0;
  const selectedRoutePatternNumber = routePatternSelector
    ? variants.findIndex((row) => isCurrentEntry(row, entry)) + 1
    : 0;
  const selectedPatternNumber = selectedJointPatternNumber || selectedRoutePatternNumber;
  const selectedPatternLabel =
    selectedPatternNumber > 0 ? t("route.pattern.number", { n: selectedPatternNumber }) : "";
  const selectedPatternName = jointPatternSelector
    ? pressedJourney?.special
      ? pressedJourney.label
      : ""
    : routePatternSelector
      ? journeyName(entry, variants, lang)
      : "";
  const marks: LineMark[] =
    joint && pressedJourney
      ? jointPatternSelector && pressedJourney.special
        ? [
            {
              reason: pressedJourney.reason ?? "pattern",
              text: selectedPatternLabel,
              special: true,
            } as LineMark,
          ]
        : journeyMark(pressedJourney, pressedJourney.row, lang)
      : routePatternSelector && selectedPatternName
        ? entryMarks(entry, variants, lang).map((mark) => ({ ...mark, text: selectedPatternLabel }))
        : entryMarks(entry, variants, lang);
  // A minibus is published under a region, and the region is part of its name — "新界區專線小巴"
  // tells a rider which of the three routes numbered 69 this page is.
  const operatorLine = regionName(gmbRegionOf(index, entry), lang);
  const key = routeStopsKey(entry);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["route-stops", key],
    queryFn: ({ signal }) => fetchRouteStops(entry, index, origin, signal),
    staleTime: 10 * 60 * 1000,
  });
  const rows = data?.rows ?? [];
  const published = data?.published ?? 0;

  /*
   * How far each call is from the rider, measured from the position as it is now.
   *
   * A row's baked-in `distanceM` was measured when its stop list was fetched, and that
   * answer is cached for ten minutes under a key that does not include the rider's
   * position — so it describes where the rider was, not where they are. The stop's own
   * coordinates are on the row either way, so the distance is re-measured here and the
   * cached figure only stands in for a stop the directory cannot place (which has no
   * coordinates to measure from, and no distance to print).
   */
  const awayM = (row: { stop: { lat: number; lng: number }; distanceM: number }): number =>
    Number.isFinite(row.stop.lat) && Number.isFinite(row.stop.lng)
      ? haversineMeters(origin, row.stop)
      : row.distanceM;

  /*
   * Is this line a loop?
   *
   * Asked of the published route, not of a list: the two ends naming the same place, or the
   * stop list coming back to the stop it started at (Citybus 12A, whose ends name different
   * places and whose sixteenth stop is its first). Until the list arrives the catalogue decides,
   * so the switch never appears for a loop and then disappears.
   */
  const circularStops = rows.length
    ? rows.map((row) => ({ id: `${row.stop.operator}:${row.stop.stopId}`, name: row.stop.name }))
    : (entry.stops ?? []).map((id) => ({
        id: `${entry.operator}:${id}`,
        name: index.byKey.get(`${entry.operator}:${id}`)?.name,
      }));
  const circular = isCircularRoute({
    origin: entry.origin,
    destination: entry.destination,
    stops: circularStops.map((stop) => stop.id),
    stopNames: circularStops.map((stop) => stop.name),
  });

  // What boarding costs, stop by stop. One table per (operator, number, direction); the
  // stops not listed in it cost the full fare, which is why most rows repeat one number.
  const fareBook = stopFareBook();
  const rawFareTable =
    fareBook[fareTableKey(entry.operator, entry.code, entry.direction, entry.routeId)];
  const fareTable = fareTableForDate(rawFareTable);
  /*
   * A green minibus has no franchised-style stop fare table. TD publishes route totals and,
   * for some routes, a named-section matrix. Flat matrices are already priced per stop. A
   * sectional matrix is used here only when every named boundary aligns, in order, to a unique
   * stop in TD's native route sequence; ambiguous routes stay unpriced per stop, while the
   * header retains the route's full and cheapest fares.
   */
  const gmb = gmbFareBook();
  const gmbKey = entry.routeId !== undefined ? `${entry.routeId}|${entry.routeSeq ?? 0}` : null;
  const gmbFlat =
    entry.operator === "GMB" ? gmbFlatFare(gmb.flat, entry.routeId, entry.routeSeq) : null;
  const gmbLowest =
    entry.operator === "GMB" && gmbKey !== null && gmbFlat === null
      ? (gmb.lowest[gmbKey] ?? null)
      : null;
  const cheapest = gmbFlat !== null ? null : (lowestFare(fareTable) ?? gmbLowest);
  /*
   * What the whole route costs, for the header.
   *
   * The minibus header uses TD's route-level FULL_FARE. Destination-specific TD fares remain
   * in the OD matrix; the current stop fare column uses the exact fare to the sequence's final
   * stop rather than deriving a value from section names.
   */
  const fullFare =
    entry.operator === "GMB"
      ? (gmbFullFare(gmb.full, entry.routeId, entry.routeSeq) ?? entry.fare ?? null)
      : entry.operator === "NLB"
        ? fareTable?.full || null
        : (entry.fare ?? null);
  const fareAt = (stopId: string) => {
    const mapped =
      entry.operator === "GMB"
        ? gmbStopFare(gmb.byStop, entry.routeId, entry.routeSeq, stopId)
        : undefined;
    return mapped !== undefined
      ? mapped
      : (gmbFlat ??
          boardingFare(
            fareBook,
            entry.operator,
            entry.code,
            entry.direction,
            stopId,
            entry.routeId,
            new Date(),
          ));
  };
  /*
   * A blank fare column means one of two things, and the route screen is the one place both
   * appear side by side: "nobody boards here" (KMB's tunnel interchanges and every line's
   * terminating stop, Citybus's drop-off-only tail) or "this journey has no published prices".
   * Telling them apart is the difference between an answer and a hole in the table.
   */
  const fareStatusAt = (stopId: string) => {
    const mapped =
      entry.operator === "GMB"
        ? gmbStopFare(gmb.byStop, entry.routeId, entry.routeSeq, stopId)
        : undefined;
    return mapped !== undefined
      ? mapped === null
        ? "unpublished"
        : "priced"
      : gmbFlat !== null
        ? "priced"
        : boardingFareStatus(
            fareBook,
            entry.operator,
            entry.code,
            entry.direction,
            stopId,
            entry.routeId,
            new Date(),
          );
  };

  /*
   * Following one bus along the route from a tapped departure.
   *
   * The rider wants the same bus's ETA at all stops it has not yet reached, including earlier
   * route calls when the bus is still approaching the tapped middle stop. Feeds provide no stable
   * vehicle identity, so the view requests each stop's own predictions and correlates them by
   * native call order. Passed stops stay blank; ambiguous times are not presented as certain.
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
  const anchorRow = anchor ? callAtStop(rows, anchor.stopKey, anchor.seq, true) : null;
  const anchorSeq = anchorRow?.seq ?? null;
  // Only mint a session-local token when the tap resolves to this exact pattern's own first
  // native call. Short workings naturally begin at a later sequence on the ordinary route.
  const departureInstanceId =
    anchor?.departureInstanceId ??
    (anchor && anchorSeq !== null
      ? localDepartureInstanceIdAtPatternOrigin(
          entry,
          rows.map((row) => ({ seq: row.seq, stop: row.stop })),
          {
            stopKey: anchor.stopKey,
            seq: anchorSeq,
            atMs: anchor.atMs,
          },
        )
      : null);

  const variantKeys = variants.map(routeStopsKey);
  const timeline = useQuery({
    queryKey: ["route-timeline", key, rows.map(routeRowKey).join(","), variantKeys],
    queryFn: ({ signal }) => fetchRouteTimeline(entry, rows, index, signal, variants),
    enabled: Boolean(anchorRow) && rows.length > 0,
    staleTime: 15_000,
    // The bus is moving; a rider watching this screen should see the chain move with it.
    refetchInterval: 25_000,
  });

  // Remembered timestamps belong to this exact native call list, not just its row numbers.
  const followKey = `${key}:${JSON.stringify(variantKeys)}:${rows.map(routeRowKey).join(",")}:${anchor?.stopKey ?? ""}:${anchor?.seq ?? ""}:${anchor?.atMs ?? ""}:${departureInstanceId ?? ""}:${anchor?.scheduled === true}`;
  const followMemory = useRef<{ key: string; session: FollowSession } | null>(null);
  const timelineUsable =
    timeline.data && !timeline.isError && now - timeline.dataUpdatedAt <= 60_000;
  const followed =
    anchor && anchorSeq !== null
      ? followDepartureBestEffort(
          rows.map((row) => ({
            seq: row.seq,
            times: timelineUsable ? (timeline.data!.byCall.get(routeRowKey(row)) ?? []) : [],
            // A timetable reprint is matched with the predictions — the operator's number is
            // the operator's number — but it has to reach the screen as what it is.
            scheduled: timelineUsable
              ? (timeline.data!.scheduledByCall?.get(routeRowKey(row)) ?? [])
              : [],
          })),
          anchorSeq,
          anchor.atMs,
          {
            now,
            observedAt: timelineUsable ? timeline.dataUpdatedAt : Number.NEGATIVE_INFINITY,
            initialWindow: anchor.times,
            departureInstanceId,
            scheduledAnchor: anchor.scheduled === true,
            previous:
              followMemory.current?.key === followKey ? followMemory.current.session : undefined,
          },
        )
      : null;
  useEffect(() => {
    if (followed) followMemory.current = { key: followKey, session: followed.session };
    else followMemory.current = null;
  }, [followKey, followed]);
  const followingLoading =
    Boolean(anchor) && (isLoading || timeline.isFetching || timeline.isLoading);
  const lookupFailed = (row: (typeof rows)[number]) =>
    timeline.isError || (timelineUsable && timeline.data?.failedCalls?.has(routeRowKey(row)));
  const traced = new Map<number, FollowedStop>(
    followed?.stops.map((stop) => [stop.seq, stop]) ?? [],
  );
  const hasCurrentMatch = followed?.stops.some((stop) => stop.atMs !== null);
  const predictionStatus = (state: FollowedStop["state"]) =>
    t(state === "anchor" ? "route.selectedPrediction" : "route.inferredPrediction");
  /**
   * What the number beside a stop actually is.
   *
   * Following hands back the operator's own timestamps, and the operator publishes two kinds:
   * a live prediction and a timetable reprint. Both are this departure's time; only one of them
   * is tracking. The heading already says which kind of departure is being followed, and no
   * visible word is printed beside the number on this page — a scheduled time is yellow, and
   * this status is its tooltip and accessible wording. A live chain whose next call falls back
   * to the printed timetable is exactly the case a rider would otherwise misread.
   */
  const followedStatus = (stop: FollowedStop) =>
    stop.basis === "scheduled" ? t("route.scheduledPrediction") : predictionStatus(stop.state);
  /**
   * A gap is either "the operator published nothing at this call" or "it published numbers,
   * none of which can be shown as this departure". Only the second is a mismatch; both are
   * gaps, and neither is ever filled with another bus.
   */
  const gapReason = (row: (typeof rows)[number]) => {
    if (lookupFailed(row)) return "failed";
    const reason = traced.get(row.seq)?.reason;
    if (reason === "unmatched") return "unmatched";
    return "none";
  };

  /** Show upstream ETA cells only while the tapped departure is still ahead of the rider. */
  const followsCall = (seq: number) =>
    Boolean(anchor) &&
    anchorSeq !== null &&
    (seq >= anchorSeq || (anchor!.atMs >= now && seq < anchorSeq));

  const anchorLabel = anchor ? clockOf(new Date(anchor.atMs).toISOString()) : "";
  const anchorName = anchorRow?.stop.name ?? null;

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
            <RouteBadge
              label={entryCode(entry)}
              operator={plateOperator(entry.operator, operators)}
              operators={operators}
            />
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
                {displayName(pickName(entry.destination, lang))}
              </h1>
              <p
                ref={originRef}
                className={`mt-0.5 text-[12px] text-muted ${headerOpen ? "break-words" : "truncate"}`}
              >
                {t("route.from", { origin: displayName(pickName(entry.origin, lang)) })}
              </p>
              {(headerOpen || clipped) && (
                <button
                  type="button"
                  onClick={() => setHeaderOpen((open) => !open)}
                  aria-expanded={headerOpen}
                  className="mt-1 rounded text-[11.5px] font-semibold text-accent hover:underline"
                >
                  {t(headerOpen ? "route.hideFullName" : "route.showFullName")}
                </button>
              )}
            </div>
          </div>

          <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
            {/*
              A minibus's region comes first; a joint number names both companies. The three
              sentences further down that speak for a *feed* — "publishes no time beyond here",
              "publishes no stop list" — keep naming one company, because that is all they know:
              the page is one page for both companies, but only one of their feeds is behind it.
            */}
            <span>{operatorLine ?? operatorNames(operators, false, lang, entry.code)}</span>
            {/*
              The line's own mark, in the same violet the stop screen uses: KMB's service type
              and Citybus's numbered alternate are one concept, and a rider who opened this page
              from a violet row should see the same violet here — naming the same attribute.
            */}
            {marks.length > 0 && (
              <span className="normal-case tracking-normal">
                <MarkPills marks={marks} />
              </span>
            )}
            {fullFare !== null && (
              // The price of the whole journey, which is what the operators publish: KMB's
              // own stop list falls from $8.2 to $5.8 along 1A, so boarding short costs less
              // than this. Adults only — Citybus also publishes child and senior fares, but
              // the one figure a row can carry without a label is the full adult fare.
              <span className="normal-case tracking-normal">
                {t("route.fullFare", { fare: money(fullFare) })}
                {/* A mid-route kerb pays the section fare, not this one. Saying so in the
                    header is the difference between a price and the price you pay. */}
                {cheapest !== null && t("route.fromFare", { fare: money(cheapest) })}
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
          {/*
            Two switches on the line view: which way the bus runs, and which service variant
            it is. Operators that split a number by service_type get the second one.

            A loop gets no direction switch at all. There is nothing to switch to — its second
            bound does not exist — so the pill reading "Inbound" on Citybus 12A is a button that
            either sits disabled or leads to an empty screen. The chip says what the route is
            instead, which is the answer the rider wanted when they reached for the switch.
          */}
          <div className="mt-2 space-y-2">
            {joint ? (
              /*
               * A jointly operated number, switched as one line.
               *
               * The two companies letter their directions independently, so a letter cannot be
               * the label: 101's KMB outbound is Citybus's inbound, and one line has to read
               * the same from both companies' pages of it. The pills are therefore ordinal —
               * Outbound, Inbound, in the ledger's order — and each one carries where it goes
               * ("Shau Kei Wan → Tsim Sha Tsui (Mody Road)") as its accessible name.
               *
               * The journeys below are the ledger's entries: one pill per journey, both
               * companies' versions of it folded together, sparkled where the journey is not
               * the number's ordinary service. Tapping one opens the row that runs it, so the
               * stops, fare and times underneath stay the ones that bus actually has. Which
               * company that is belongs to the bus, not to the switch — it is said in the stop
               * view and the saved lines list, where each departure is badged.
               */
              <>
                {joint.axisKind === "loop" ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted">{t("route.direction")}</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent">
                      {t("route.circular")}
                    </span>
                  </div>
                ) : (
                  <ToggleGroup label={t("route.direction")}>
                    {joint.axes.map((axis) => (
                      <TogglePill
                        key={axis.id}
                        active={axis.active}
                        onClick={() => !axis.active && onSwitchDirection(axis.row)}
                      >
                        <span title={axis.title}>{axis.label}</span>
                      </TogglePill>
                    ))}
                  </ToggleGroup>
                )}

                {joint.journeys.length > 1 && (
                  <ToggleGroup label={t("stop.variant")}>
                    {joint.journeys.map((journey, index) => {
                      const label = jointPatternSelector
                        ? t("route.pattern.number", { n: index + 1 })
                        : journey.label;
                      return (
                        <TogglePill
                          key={journey.id}
                          active={journey.active}
                          ariaLabel={
                            jointPatternSelector && journey.special
                              ? `${label}: ${journey.label}`
                              : undefined
                          }
                          title={
                            jointPatternSelector && journey.special ? journey.label : undefined
                          }
                          mark={
                            journey.reason
                              ? { reason: journey.reason, text: label, special: true }
                              : null
                          }
                          onClick={() => !journey.active && onSwitchVariant(journey.row)}
                        >
                          {label}
                        </TogglePill>
                      );
                    })}
                  </ToggleGroup>
                )}
              </>
            ) : (
              <>
                {circular ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted">{t("route.direction")}</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent">
                      {t("route.circular")}
                    </span>
                  </div>
                ) : (
                  <ToggleGroup label={t("route.direction")}>
                    <TogglePill
                      active={entry.direction === "O"}
                      disabled={!directions.O}
                      onClick={() => directions.O && onSwitchDirection(directions.O)}
                    >
                      {t("route.outbound")}
                    </TogglePill>
                    <TogglePill
                      active={entry.direction === "I"}
                      disabled={!directions.I}
                      onClick={() => directions.I && onSwitchDirection(directions.I)}
                    >
                      {t("route.inbound")}
                    </TogglePill>
                  </ToggleGroup>
                )}

                {/*
                  When a line has multiple journeys, every operator uses compact numbered
                  choices. The selected journey's published wording is shown just below the
                  controls and retained for accessibility.
                */}
                {variants.length > 1 && (
                  <ToggleGroup label={t("stop.variant")}>
                    {(() => {
                      const choices = variants.map((row) => {
                        const name = journeyName(row, variants, lang);
                        return { row, name, baseLabel: name || standardJourneyLabel };
                      });
                      const counts = new Map<string, number>();
                      for (const choice of choices) {
                        counts.set(choice.baseLabel, (counts.get(choice.baseLabel) ?? 0) + 1);
                      }
                      return choices.map(({ row, name, baseLabel }, index) => {
                        // Operator descriptions can be a full sentence. Keep selectors
                        // scannable, and show the selected journey's full wording below them.
                        const label = routePatternSelector
                          ? t("route.pattern.number", { n: index + 1 })
                          : name && (counts.get(baseLabel) ?? 0) > 1
                            ? `${baseLabel} · ${displayName(pickName(row.destination, lang))}`
                            : baseLabel;
                        return (
                          <TogglePill
                            key={entryKey(row)}
                            active={isCurrentEntry(row, entry)}
                            ariaLabel={
                              routePatternSelector && name ? `${label}: ${name}` : undefined
                            }
                            title={routePatternSelector && name ? name : undefined}
                            // The standard is a readable choice, not a violet exception.
                            mark={
                              name
                                ? {
                                    reason:
                                      row.operator === "CTB" || row.variant !== undefined
                                        ? "pattern"
                                        : "service",
                                    text: label,
                                    special: true,
                                  }
                                : null
                            }
                            onClick={() => !isCurrentEntry(row, entry) && onSwitchVariant(row)}
                          >
                            {label}
                          </TogglePill>
                        );
                      });
                    })()}
                  </ToggleGroup>
                )}
              </>
            )}
          </div>
          {patternSelector && selectedPatternName && (
            <div className="mt-2 rounded-xl bg-sunken px-3 py-2" aria-live="polite">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                {t("route.pattern.selected")} · {selectedPatternLabel}
              </p>
              <p className="mt-0.5 break-words text-[12px] leading-snug text-muted">
                {selectedPatternName}
              </p>
            </div>
          )}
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
                {t("route.patternBlock")}
              </p>
              <ul className="mt-1 space-y-1 text-[12px] leading-snug text-muted">
                {entry.patterns.map((pattern) => (
                  <li key={pattern.note}>
                    {patternNote(pattern, lang)}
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
                {t("route.followingDeparture", {
                  time: anchorLabel,
                  from: anchorName
                    ? t("route.followingFrom", { stop: stopLabel(anchorName, { lang }) })
                    : "",
                })}
              </p>
              <p className="mt-1 text-[11px] leading-snug text-muted">
                {t(
                  anchor.scheduled
                    ? "route.followingScheduledNotice"
                    : "route.followingEstimateNotice",
                )}
              </p>
              {followingLoading && (
                <p role="status" className="mt-2 flex items-center gap-2 text-[11px] text-muted">
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 animate-spin motion-reduce:animate-none rounded-full border-2 border-accent border-t-transparent"
                  />
                  {t("route.tracing")}
                </p>
              )}
              {!followingLoading && !hasCurrentMatch && (
                <p role="status" className="mt-1 text-[11px] leading-snug text-muted">
                  {t("route.followingUnavailable")}
                </p>
              )}
            </div>
            {onClearAnchor && (
              <button
                type="button"
                onClick={onClearAnchor}
                className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-accent hover:bg-sunken"
              >
                {t("route.stopTracing")}
              </button>
            )}
          </div>
        </Card>
      )}

      <Card>
        <SectionHeader
          title={t("route.stops")}
          hint={
            isLoading
              ? t("app.loading")
              : anchor && timeline.isLoading
                ? t("route.tracing")
                : t("route.stopsCount", { n: rows.length })
          }
        />

        {isError && <p className="px-4 py-4 text-sm text-danger">{t("route.stopsError")}</p>}
        {isLoading && <SkeletonRows rows={6} showBadge={false} />}
        {!isLoading && !isError && rows.length === 0 && (
          // Say which of the two causes it is — "no stop list published" is not the same
          // as "our directory is out of date", and the rider's next move differs.
          <p className="px-4 py-4 text-sm text-muted">
            {published === 0
              ? t("route.noPublished", {
                  operator: operatorNames([entry.operator], false, lang, entry.code),
                })
              : t("route.stopsMissing")}
          </p>
        )}

        <ul aria-busy={followingLoading} className="divide-y divide-border">
          {rows.map((row, position) => (
            // A loop calls its terminus twice, so the row's identity is the call — `routeRowKey`
            // — and not the stop. Keyed by stop, the two Chi Fu rows of 37B were one identity to
            // React, which then duplicated the child it could not tell apart: once per switch.
            <Fragment key={routeRowKey(row)}>
              <li>
                <button
                  type="button"
                  onClick={() => {
                    const match = traced.get(row.seq);
                    const followedContext =
                      !lookupFailed(row) &&
                      departureInstanceId &&
                      match &&
                      match.departureInstanceId === departureInstanceId &&
                      match.atMs !== null
                        ? {
                            departureInstanceId,
                            entry,
                            stop: row.stop,
                            seq: row.seq,
                            callOrdinal: position + 1,
                            atMs: match.atMs,
                          }
                        : undefined;
                    onOpenStop(row.stop, followedContext);
                  }}
                  className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-sunken ${
                    row === anchorRow ? "bg-accent-soft" : ""
                  }`}
                >
                  <span className="num w-6 shrink-0 text-right text-[11px] text-faint">
                    {row.seq}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[14px] font-semibold leading-tight">
                      {stopLabel(row.stop.name, { lang })}
                    </p>
                    {entry.optionalStops?.includes(row.stop.stopId) && (
                      <p className="mt-0.5 text-[11px] font-medium text-special">
                        {t("route.someDeparturesOnly")}
                      </p>
                    )}
                    <p className="num mt-0.5 text-[11px] text-faint">
                      {row === anchorRow
                        ? t("route.youTapped")
                        : Number.isFinite(awayM(row))
                          ? t("stop.away", { distance: distanceLabel(awayM(row)) })
                          : t("route.distanceUnknown")}
                    </p>
                  </div>
                  {published > 0 && row.seq === published ? (
                    <span className="shrink-0 text-right text-[11px] text-muted">
                      {t("stop.arrivalOnly")}
                    </span>
                  ) : typeof fareAt(row.stop.stopId) === "number" ? (
                    <span
                      className="num shrink-0 text-right text-[12px] font-semibold text-muted"
                      title={t("route.fareHere")}
                    >
                      {money(fareAt(row.stop.stopId) as number)}
                    </span>
                  ) : (
                    fareStatusAt(row.stop.stopId) === "no-boarding" && (
                      // Not a missing price: the operator sells no ticket at this kerb. A dash
                      // says "checked, nothing here" where an empty cell says "we forgot".
                      <span
                        className="num shrink-0 text-right text-[12px] font-semibold text-faint"
                        title={t("fare.noBoarding")}
                        aria-label={t("fare.noBoarding")}
                      >
                        —
                      </span>
                    )
                  )}
                  {followsCall(row.seq) && (
                    <span className="num shrink-0 text-right text-[13px] font-semibold text-accent">
                      {lookupFailed(row) && (
                        <span className="block text-[10px] font-normal text-muted">
                          {t("route.etaLookupFailed")}
                        </span>
                      )}
                      {traced.get(row.seq)?.atMs != null ? (
                        <span
                          className={
                            traced.get(row.seq)!.basis === "scheduled" ? "text-warn" : undefined
                          }
                          title={followedStatus(traced.get(row.seq)!)}
                        >
                          {clockOf(new Date(traced.get(row.seq)!.atMs!).toISOString())}
                          {/* No visible word beside a scheduled time on this page: the yellow
                              colour above (and the heading notice) carry it visually, and the
                              sr-only status below carries it accessibly. */}
                          <span className="sr-only"> {followedStatus(traced.get(row.seq)!)}</span>
                        </span>
                      ) : lookupFailed(row) ? (
                        ""
                      ) : followingLoading ? (
                        <span
                          aria-hidden="true"
                          className="inline-block h-3 w-10 animate-pulse motion-reduce:animate-none rounded bg-sunken"
                        />
                      ) : (
                        <span
                          className="text-muted"
                          title={
                            gapReason(row) === "unmatched"
                              ? t("route.unmatchedPrediction")
                              : t("route.noFollowPrediction")
                          }
                          aria-label={
                            gapReason(row) === "unmatched"
                              ? t("route.unmatchedPrediction")
                              : t("route.noFollowPrediction")
                          }
                        >
                          —
                        </span>
                      )}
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
