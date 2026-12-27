import { useCallback, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import {
  stopDisplayOperators,
  entriesOfBound,
  alternateIndex,
  patternSeqIndex,
  cycleOperator,
  haversineMeters,
  serviceBoardingFare,
  type Arrival,
  type FollowedDepartureContext,
  type Operator,
  type RouteEntry,
  type StopAlternate,
  type StopCluster,
  isHolidayFareDay,
  upcomingOnly,
  nextOperatorDepartures,
  stopPoleQueries,
} from "@hkbus/core";
import { departureTimeForFollowing, entryForDeparture } from "../data/departure.js";
import { onePerTime, sortLinesByNextArrival } from "@hkbus/domain";
import {
  scopedStopLines,
  fetchPoleLines,
  presentArrivals,
  type LineGroup,
  type StopBoardArrival,
} from "../data/lines.js";
import { gmbFareBook, stopFareBook, type StopIndex } from "../data/stopIndex.js";
import { lineMarks, unclaimedMarks, type LineMark } from "../lineLabels.js";
import { useLanguage, useT, type Lang, type Translate } from "../i18n.js";
import { BackBar, Card, Chevron, SkeletonRows } from "../components.js";
import {
  clockOf,
  displayName,
  distanceLabel,
  englishOrdinal,
  etaDescription,
  etaDisplay,
  arrivalServiceType,
  runnerOf,
  LiveSignal,
  money,
  pickName,
  MarkPills,
  lineOperatorName,
  OperatorBadge,
  RouteBadge,
  routeLabel,
  clusterTitle,
  toneClasses,
  remarkTag,
  journeyName as catalogueJourneyName,
} from "../ui.js";

const POLL_MS = 30_000;
/**
 * How old a stop's last successful answer may be before the header says so.
 *
 * The feeds are polled every 30 s; five minutes of failure is not a hiccup, it is a picture
 * that has stopped moving, and the times in it are no longer being refreshed behind the rider.
 */
const DATA_STALE_MS = 5 * 60 * 1000;

const MAX_LISTED_DEPARTURES = 5;

export function StopDetailView({
  cluster,
  origin,
  index,
  routes,
  now,
  backLabel,
  onBack,
  hasPin,
  pinIdFor,
  onTogglePin,
  onTraceDeparture,
  followedContext,
}: {
  cluster: StopCluster;
  /**
   * Where the rider is standing, for the header's "… away". The cluster's own `distanceM`
   * is only a snapshot taken wherever it was built — a cluster projected from the stop
   * itself even reports 0 m — so when an origin is given the distance is measured from it
   * to the cluster's nearest pole, and re-measured as the rider moves.
   */
  origin?: { lat: number; lng: number };
  index: StopIndex;
  /** The catalogue, for the one thing a Citybus kerb can tell us about a pattern. */
  routes: readonly RouteEntry[];
  now: number;
  /** What the back button returns to — the stop, line or list you came from. */
  backLabel: string;
  onBack: () => void;
  hasPin: (pinId: string) => boolean;
  pinIdFor: (line: LineGroup) => string;
  onTogglePin: (line: LineGroup) => void;
  /** Follow one automatically resolved departure down its route, in the line view. */
  onTraceDeparture: (line: LineGroup, arrival: Arrival, ordinal: string) => void;
  /** Origin-confirmed departure context carried when this stop was opened from its line. */
  followedContext?: FollowedDepartureContext;
}) {
  const { lang } = useLanguage();
  const t = useT();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // How far the stop is from the rider, measured now: the nearest of the cluster's poles
  // to `origin`. Falls back to the cluster's own figure when no origin was handed down
  // (a caller that only has the cluster) or when no pole carries coordinates.
  const distanceM = useMemo(() => {
    if (!origin) return cluster.distanceM;
    const poles = cluster.poles?.length
      ? cluster.poles
      : cluster.members?.length
        ? cluster.members
        : [cluster];
    const distances = poles.map((pole) => haversineMeters(origin, pole)).filter(Number.isFinite);
    return distances.length ? Math.min(...distances) : cluster.distanceM;
  }, [cluster, origin]);

  // One query per pole: each answers independently, so the list fills in as poles reply
  // rather than freezing until the slowest one does.
  const plan = useMemo(() => stopPoleQueries(cluster, index.stops), [cluster, index.stops]);
  const poles = plan.map((query) => query.pole);
  const poleQueries = useQueries({
    queries: poles.map((pole) => ({
      queryKey: ["pole-lines", pole.operator, pole.stopId],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchPoleLines(pole, index, signal),
      refetchInterval: POLL_MS,
      staleTime: 15_000,
    })),
  });

  const answered = poleQueries.filter((q) => q.data !== undefined);
  const pending = poles.length - answered.length;
  // Annotate arrival-only calls at each native pole before scoped/joint merging.
  // Keep all rows and predictions, regardless of fare; unknown order stays unlabelled.
  const merged = useMemo(
    () =>
      scopedStopLines(
        plan,
        poleQueries.map((q) => q.data),
        stopFareBook(),
        routes,
        followedContext,
      ),
    // The fare book loads with the catalogue; both must trigger a fresh arrival-only check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan, routes, followedContext, poleQueries.map((q) => q.dataUpdatedAt).join(",")],
  );
  const lines = useMemo(() => sortLinesByNextArrival(merged, now), [merged, now]);

  const isLoading = answered.length === 0;
  const isError = poleQueries.length > 0 && poleQueries.every((q) => q.isError);
  const dataUpdatedAt = answered.reduce((latest, q) => Math.max(latest, q.dataUpdatedAt || 0), 0);

  /*
   * Whether the kerb itself identifies a Citybus pattern (see `alternateIndex` in core). Built
   * from the catalogue, which arrives in the background: until it does, nothing is marked,
   * because "not loaded" and "this kerb says nothing" must not look the same on screen.
   */
  const alternateAt = useMemo(() => alternateIndex(routes), [routes]);
  /*
   * The same question for a single bus, where the kerb is shared and cannot answer: the feed's
   * own sequence puts each departure on the pattern whose call order has this kerb at that
   * position (`patternSeqIndex`). Without it an ordinary 969 and its night variant, standing at
   * one kerb, made one row of times with the night service unmarked.
   */
  const patternAt = useMemo(() => patternSeqIndex(routes), [routes]);
  const alternateOf = useCallback(
    (line: LineGroup): StopAlternate | null =>
      alternateAt(
        {
          operator: line.service.operator,
          route:
            line.service.kind === "gmb"
              ? (line.service.routeCode ?? undefined)
              : line.service.route,
          direction: "direction" in line.service ? line.service.direction : undefined,
        },
        line.stop.stopId,
      ),
    [alternateAt],
  );
  const toggle = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const updated = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Hong_Kong",
      })
    : null;
  /*
   * How old is this picture?
   *
   * A refresh that keeps failing leaves the last successful answer on screen, and its stamp —
   * "updated 08:31" — is the only thing that tells the truth about it. Past a few minutes the
   * rider should see that the picture has stopped moving, rather than reading old times as if
   * they were being counted down.
   */
  const stale = dataUpdatedAt !== 0 && now - dataUpdatedAt > DATA_STALE_MS;

  return (
    <div className="space-y-4">
      <Card>
        <BackBar label={backLabel} onBack={onBack} />

        <div className="px-4 pb-4 pt-1">
          <h1 className="text-[19px] font-semibold leading-snug tracking-tight">
            {clusterTitle(cluster, true, lang) || t("stop.unnamed")}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {stopDisplayOperators(cluster).map((op) => (
              <OperatorBadge key={op} operator={op} />
            ))}
            <span className="font-mono text-[11px] tabular-nums text-faint">
              {t("stop.away", { distance: distanceLabel(distanceM) })}
            </span>
            {updated && (
              <span className={`text-[11px] ${stale ? "font-medium text-danger" : "text-faint"}`}>
                ·{" "}
                {stale
                  ? t("stop.updatedStale", { time: updated })
                  : t("stop.updated", { time: updated })}
              </span>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">
            {t("stop.lines")}
          </h2>
          <span className="shrink-0 text-xs text-faint">
            {isLoading
              ? t("app.loading")
              : `${t("stop.linesCount", { n: lines.length })}${
                  pending > 0
                    ? ` · ${t("stop.poles", { done: poles.length - pending, total: poles.length })}`
                    : ""
                }`}
          </span>
        </div>

        {/* Real time is green with a signal; timetable times are yellow. Nothing to read. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-sunken px-4 py-2 text-[11px]">
          <span className="flex items-center gap-1.5 font-semibold text-live">
            <LiveSignal />
            <span className="num">{t("eta.minutes", { n: 5 })}</span>
          </span>
          <span className="num font-semibold text-warn">12:45</span>
          <span className="ml-auto text-faint">{t("stop.tapLine")}</span>
        </div>

        {isError && <p className="px-4 py-4 text-sm text-danger">{t("stop.loadError")}</p>}
        {isLoading && <SkeletonRows rows={5} />}
        {!isLoading && !isError && lines.length === 0 && (
          <p className="px-4 py-4 text-sm text-muted">{t("stop.noLines")}</p>
        )}

        <ul className="divide-y divide-border">
          {lines.map((line) => (
            <li key={line.key}>
              <StopLineRow
                line={line}
                stopOperator={cluster.members[0]?.operator ?? cluster.operators[0] ?? line.operator}
                now={now}
                expanded={expanded.has(line.key)}
                onToggle={() => toggle(line.key)}
                pinned={hasPin(pinIdFor(line))}
                alternate={alternateOf(line)}
                patternAt={patternAt}
                catalogue={routes}
                onPin={() => onTogglePin(line)}
                onTraceDeparture={onTraceDeparture}
              />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ line row -- */

export function StopLineRow({
  line,
  stopOperator,
  now,
  expanded,
  onToggle,
  pinned,
  alternate,
  patternAt,
  catalogue,
  onPin,
  onTraceDeparture,
}: {
  line: LineGroup;
  catalogue?: readonly RouteEntry[];
  /** The opened stop, not the company selected by a merged feed row. */
  stopOperator: Operator;
  now: number;
  expanded: boolean;
  onToggle: () => void;
  pinned: boolean;
  /** Set when this kerb is called at by one Citybus pattern only. */
  alternate: StopAlternate | null;
  /** Which pattern one departure is, from the sequence the feed published for it. */
  patternAt: (
    line: { operator?: string; route?: string; routeCode?: string | null; direction?: string },
    stopId: string,
    seq: number,
  ) => StopAlternate | null;
  onPin: () => void;
  onTraceDeparture: (line: LineGroup, arrival: Arrival, ordinal: string) => void;
}) {
  const { lang } = useLanguage();
  const t = useT();
  /*
   * A bus that has left is not a countdown.
   *
   * The rule lives in @hkbus/core (`upcomingOnly`) and is applied here, at the top of the row,
   * so that everything derived from this list — the next bus, the later times, the marks — is
   * talking about buses that are still coming. An old payload therefore retires itself: at
   * 10:30 a timetable time of 08:31 is simply not there any more, instead of sitting under a
   * "next bus" heading for the rest of the session.
   */
  const arrivals = upcomingOnly(line.arrivals, now);
  const day = { holiday: isHolidayFareDay(now) };
  // The row's summary is one bus per time: a route published under two service types
  // carries the same departure twice, which would otherwise read as "then 00:30, 00:30".
  const collapsed = collapseByTime(arrivals);
  const first = collapsed[0] ?? null;
  /*
   * One row per line and direction, however many patterns run that way: the destination it
   * prints is the first upcoming departure's own terminus, re-read here as the clock moves, so
   * a short-working that is next names its short terminus and the ordinary bus behind it is
   * named on its own row in the opened list. With nothing upcoming the builder's destination
   * (the earliest published, or the listed line's) is all there is to print.
   */
  const destinationOf = (arrival: StopBoardArrival | null) =>
    arrival?.destination?.en || arrival?.destination?.tc ? arrival.destination : null;
  const rowDestination = destinationOf(first) ?? line.destination;
  const destinationKeyOf = (names: StopBoardArrival["destination"] | null | undefined) =>
    (names?.en || names?.tc || "").trim().toUpperCase();
  const rowDestinationKey = destinationKeyOf(rowDestination);
  const display = etaDisplay(first, now, lang);
  const tone = toneClasses(display.tone);
  const later = collapsed
    .slice(1, MAX_LISTED_DEPARTURES)
    .filter((arrival) => departureTimeForFollowing(arrival) !== null);
  /*
   * The expanded list is one entry per actual ETA when the shared pattern is resolved. When it
   * is not, `presentArrivals` restores every announced pattern, so the rider sees all the
   * entries the operator published instead of one ambiguous representative.
   */
  const presented = presentArrivals(arrivals, catalogue);
  // Rows with no usable timestamp ("no prediction" placeholders) would fill the expanded list
  // with identical lines. Live ETAs and scheduled-only clock times are both followable anchors.
  const withTime = presented.filter((arrival) => departureTimeForFollowing(arrival) !== null);

  /*
   * The violet labels, one list per departure, each naming the attribute it speaks about.
   *
   * They belong to the buses, not to the row: a heading above the list says the same thing about
   * the ordinary bus three lines down, which is exactly the mistake this screen used to make.
   * `marks.row` is what a line with nothing predicted carries in place of a bus.
   */
  const marks = lineMarks(
    { ...line, arrivals: presented },
    { alternate, patternAt, catalogue, lang },
  );
  const specials = new Set(
    presented.filter((_, i) => marks.departures[i]?.some((mark) => mark.special)),
  );
  const hasSpecialDeparture = withTime.some((arrival) => specials.has(arrival));
  /** The marks of the departure a row is counting down to, in the order the row shows them. */
  const marksOf = (arrival: StopBoardArrival | null): LineMark[] => {
    if (arrival === null) return marks.row;
    const index = presented.indexOf(arrival);
    return index >= 0
      ? (marks.departures[index] ?? [])
      : (lineMarks({ ...line, arrivals: [arrival] }, { alternate, patternAt, catalogue, lang })
          .departures[0] ?? []);
  };
  const nextMarks = marksOf(first);
  // A journey remark already printed as a violet departure mark needs no second plain-text copy.
  const firstRemark = nextMarks.some((mark) => mark.reason === "departure")
    ? null
    : remarkTag(first, lang);
  const arrivalOnly = line.arrivalOnly === true;
  /** The marks the line owns and no departure can (see `unclaimedMarks`). */
  const unclaimed = unclaimedMarks(marks);
  /**
   * What the closed row prints.
   *
   * A bus has been predicted, so its own marks are the whole answer: a pattern the line can run
   * but this bus does not belong to is not this bus's business, and printing it under a
   * countdown reads as a claim about that bus. With nothing predicted there is no bus to speak
   * for, and then the line's own marks are what the row has to say.
   */
  const rowMarks = first !== null ? nextMarks : unclaimed;
  const joint = line.operators.length > 1;
  /*
   * One price, chosen by the date.
   *
   * New Lantao Bus publishes a holiday fare beside its weekday one, and printing both would ask
   * the rider to work out which they are about to pay. `day` is the Hong Kong date at the moment
   * the row renders, so the row re-prices itself at midnight without a reload.
   */
  const fare = serviceBoardingFare(
    stopFareBook(),
    line.service,
    line.stop.stopId,
    gmbFareBook().flat,
    day,
    gmbFareBook().byStop,
  );

  /*
   * A line at a stop can be published under more than one service_type — a short-working
   * and the ordinary service, or the same bus listed twice. Where that happens the
   * departures are filterable by variant here, in the line itself, rather than only being
   * marked with a badge you cannot act on.
   */
  /*
   * The service types present at this kerb *now*, and the one being looked at.
   *
   * The choice is a view of the departures, so it has to follow them: a filter for service
   * type 2 kept pointing at a type that had stopped running, which left the panel saying "no
   * special buses" with no chip lit to press and no way back to the list — the ordinary buses
   * were still arriving above it. A selection that no longer names anything falls back to
   * showing everything.
   */
  const [variant, setVariant] = useState<number | null>(null);
  const serviceTypesFor = (arrival: StopBoardArrival): number[] => {
    // A restored duplicate entry is its own announced pattern: filtering to that pattern must
    // show this entry, not every candidate the unresolved group still carries as evidence.
    if (arrival.announcedPattern) return [arrivalServiceType(arrival)];
    // Reconciliation can retain several native service types for one displayed bus. If the
    // timetable or call sequence has already resolved that bus, only the resolved type is a
    // real filter match; the discarded candidates must not create a redundant chip or make
    // this departure appear under the wrong service.
    const entry = catalogue
      ? entryForDeparture(arrival, catalogue, line.destination)
      : (arrival.resolution?.entry ?? null);
    if (entry) return [entry.serviceType ?? 1];
    const candidates = arrival.alternatives?.length ? arrival.alternatives : [arrival];
    return [...new Set(candidates.map(arrivalServiceType))].sort((a, b) => a - b);
  };
  // Freeze the presented records before applying a view filter. Otherwise filtering away one
  // copied service can erase the evidence that made its remaining counterpart ambiguous, or
  // merge a different subset into a row that cannot be followed.
  const collapsedWithTime = withTime;
  const typesByArrival = new Map(
    collapsedWithTime.map((arrival) => [arrival, serviceTypesFor(arrival)]),
  );
  const noPredictionTypes = arrivals
    .filter((arrival) => arrival.gtfsNoPrediction)
    .flatMap(serviceTypesFor);
  const types = [...new Set([...[...typesByArrival.values()].flat(), ...noPredictionTypes])].sort(
    (a, b) => a - b,
  );
  const activeVariant = variant !== null && types.includes(variant) ? variant : null;
  const journeyName = (type: number) => {
    const resolution = withTime.find((arrival) =>
      arrival.resolution?.siblings.some((entry) => entry.serviceType === type),
    )?.resolution;
    const entry = resolution?.siblings.find((entry) => entry.serviceType === type);
    if (!entry) {
      // Service type 1 is the ordinary service; without a catalogue row it must not acquire a
      // stand-in "Journey 1" chip. A later type with no row has no better words to offer.
      return type === 1 ? "" : t("route.variant.journeyN", { n: types.indexOf(type) + 1 });
    }
    const siblings = catalogue ? entriesOfBound(catalogue, entry) : resolution!.siblings;
    return catalogueJourneyName(entry, siblings, lang);
  };
  // Filter the stable, collapsed list before capping it: capping first hid a special bus that
  // sat beyond the fifth departure, while filtering first without freezing copies could change
  // whether a row still carried enough evidence to follow.
  const matching =
    activeVariant === null
      ? collapsedWithTime
      : collapsedWithTime.filter((arrival) => typesByArrival.get(arrival)?.includes(activeVariant));
  const listed = matching.slice(0, MAX_LISTED_DEPARTURES);
  const hidden = matching.length - listed.length;
  const shown = listed;
  /*
   * Patterns of this line can end at different places, and the row heading names only the next
   * bus's terminus. A listed departure running to another terminus says so on its own row —
   * beside the violet mark that already names its pattern — or the rider cannot tell which of
   * the times in the opened list is the bus that goes where the heading says.
   */
  const multipleDestinations =
    new Set(collapsedWithTime.map((arrival) => destinationKeyOf(arrival.destination))).size > 1;
  // A filter controls visibility only: following still resolves this unchanged, pre-collapsed
  // record, never a service type chosen from the filter. Live and scheduled timestamps are valid.
  const canTraceDeparture = (arrival: StopBoardArrival) =>
    departureTimeForFollowing(arrival) !== null &&
    (catalogue
      ? (arrival.resolution?.status === "resolved" ||
          (!arrival.journeyAmbiguous && arrival.resolution?.status !== "ambiguous")) &&
        entryForDeparture(arrival, catalogue, line.destination) !== null
      : arrival.resolution?.status === "resolved" ||
        (arrival.resolution?.status !== "ambiguous" && !arrival.journeyAmbiguous));

  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={t(expanded ? "stop.hideDepartures" : "stop.showDepartures", {
            route: routeLabel(line.service),
          })}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          {/*
            With a predicted bus, the plate follows that bus's operator. Without an upcoming
            time, a joint route uses the opened stop's colour, not a placeholder or stale cycle.
            The joint-company strip remains in either case.
          */}
          <RouteBadge
            label={routeLabel(line.service)}
            operator={
              joint && withTime.length === 0 ? stopOperator : cycleOperator(arrivals, line.operator)
            }
            operators={line.operators}
          />

          {/* A hard edge: the caption and its pills belong to this column, and a pill that
              does not fit truncates here rather than printing over the prediction beside it. */}
          <div className="min-w-0 flex-1 overflow-hidden">
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[14px] font-semibold leading-tight">
              <span className="min-w-0 max-w-full line-clamp-2">
                {displayName(pickName(rowDestination, lang))}
              </span>
              {arrivalOnly && (
                <span className="shrink-0 text-[11px] font-medium text-muted">
                  {" "}
                  · {t("stop.arrivalOnly")}
                </span>
              )}
              {/* On a joint route the rider needs to know whose bus the next one is. */}
              {joint && first?.etaIso && (
                <OperatorBadge
                  operator={runnerOf(first)}
                  route={routeLabel(first.service)}
                  compact
                />
              )}
            </p>
            {/* Two lines, not one: on a phone the column is barely 100 px and the minibus
                variant name is the thing that tells two rows apart — truncating it to
                "Minibus · Special Se…" hides exactly the information it was added for. */}
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-faint">
              {firstRemark && <span className="font-medium text-muted">{firstRemark} · </span>}
              <span className={joint ? "font-medium text-muted" : undefined}>
                {lineOperatorName(line.operators, line.service, joint, lang)}
              </span>
              {/*
                What boarding this line here costs. A section fare is common — 112 is $9.3
                at North Point and $5.7 after the harbour crossing — so this is the number a
                rider standing at the pole actually pays, not the end-to-end fare.
              */}
              {fare !== null && (
                <span className="num font-medium text-muted"> · {money(fare)}</span>
              )}
              {/* A minibus run the operator named is a mark like any other — grey while the
                  name describes how the route always runs, violet when the name is the reason
                  this journey differs. It rides on the departures, not here. */}
              {later.length > 0 && (
                <>
                  {t("stop.then")}
                  {later.map((a, i) => (
                    <span
                      key={`${a.etaIso}-${i}`}
                      className={
                        a.state === "scheduled"
                          ? "font-medium text-warn"
                          : a.state === "live"
                            ? "font-medium text-live"
                            : undefined
                      }
                    >
                      {i > 0 ? ", " : ""}
                      {specials.has(a) && (
                        <span aria-hidden="true" className="text-special">
                          ◆
                        </span>
                      )}
                      {clockOf(a.etaIso!)}
                    </span>
                  ))}
                </>
              )}
            </p>
            {joint && expanded && (
              <div className="mt-1 space-y-0.5">
                {nextOperatorDepartures(arrivals, line.operators, now).map(
                  ({ operator, arrival: bus }) => {
                    const info = etaDisplay(bus, now, lang);
                    const price = bus
                      ? serviceBoardingFare(
                          stopFareBook(),
                          bus.service,
                          bus.stop.stopId,
                          gmbFareBook().flat,
                          undefined,
                          gmbFareBook().byStop,
                        )
                      : null;
                    return (
                      <div
                        key={operator}
                        className="flex flex-wrap items-center gap-1 text-[11px] text-muted"
                      >
                        <OperatorBadge
                          operator={operator}
                          route={routeLabel(line.service)}
                          compact
                        />
                        <span className="num">
                          {info.primary}
                          {info.secondary ? ` · ${info.secondary}` : ""}
                        </span>
                        {price !== null && <span className="num"> · {money(price)}</span>}
                        {bus?.arrivalOnly && <span> · {t("stop.arrivalOnly")}</span>}
                      </div>
                    );
                  },
                )}
              </div>
            )}
            {/*
              The label of the bus this row is counting down to: it is that bus's attribute, not
              a heading for the row, so it sits inside the row — under the caption, where the
              column can wrap it, rather than in the countdown's ~100 px. One pill here; the
              opened list prints every mark of every departure in full.
            */}
            {!expanded && rowMarks.length > 0 && (
              <div className="mt-1">
                <MarkPills marks={rowMarks} />
              </div>
            )}
          </div>

          <div className="shrink-0 text-right">
            <p
              className={`flex items-center justify-end gap-1 text-[15px] font-semibold leading-none ${tone.text}`}
            >
              {display.tone === "live" && <LiveSignal />}
              <span className="num" aria-hidden="true">
                {display.primary}
              </span>
              <span className="sr-only">{etaDescription(display, lang)}</span>
            </p>
            {!arrivalOnly && first?.arrivalOnly && (
              <p className="mt-1 text-[11px] text-muted">{t("stop.arrivalOnly")}</p>
            )}
            {display.secondary && (
              <p className={`num mt-1 text-[11px] ${tone.sub}`}>{display.secondary}</p>
            )}
          </div>

          <Chevron open={expanded} />
        </button>

        <button
          type="button"
          onClick={onPin}
          aria-pressed={pinned}
          aria-label={t(pinned ? "stop.unsave" : "stop.save")}
          title={t(pinned ? "stop.unsave" : "stop.save")}
          className={`shrink-0 rounded-lg px-1 py-1 text-[17px] leading-none transition-colors ${
            pinned ? "text-warn" : "text-faint hover:text-text"
          }`}
        >
          {pinned ? "★" : "☆"}
        </button>
      </div>

      {expanded && (
        <div className="border-t border-border bg-sunken px-4 py-3">
          {/*
            The row is a list item: one line for the destination, two for everything else,
            because a row that grows to five lines stops being a list. Opening it is where the
            text it had to cut goes — the whole destination, the operators, the fare at this
            kerb, the operator's own name for the service, and every remark in full, wrapped
            at the panel's full width instead of a 125 px column.
          */}
          <div className="mb-2 space-y-1.5 text-[11.5px] leading-snug text-faint">
            {/*
              The destination, in full, first and on its own line. The collapsed row gives it
              one line beside a badge, and "Happy Valley (Upper)" fits where "Kowloon Bay
              (Zero Carbon Building)" does not — so the open panel prints the whole thing at
              the panel's width instead of relying on the row to have shown enough of it.
            */}
            <p className="break-words text-[13px] font-semibold leading-snug text-text">
              {displayName(pickName(rowDestination, lang))}
              {arrivalOnly && (
                <span className="font-medium text-muted"> · {t("stop.arrivalOnly")}</span>
              )}
            </p>
            <p>
              {lineOperatorName(line.operators, line.service, joint, lang)}
              {fare !== null && (
                <span className="num font-medium text-muted">
                  {arrivalOnly
                    ? ` · ${money(fare)}`
                    : t("stop.boardingHere", { fare: money(fare) })}
                </span>
              )}
            </p>
            {/*
              What is true of the line rather than of one bus — the patterns that call at this
              kerb without any one of them being identified by it. The departures carry their
              own marks; this is the part no departure can claim.
            */}
            {unclaimed.length > 0 && (
              <div>
                <MarkPills marks={unclaimed} />
              </div>
            )}
          </div>

          {types.length > 1 && hasSpecialDeparture && (
            <div
              role="group"
              aria-label={t("stop.variant")}
              className="mb-2 flex flex-wrap items-center gap-1.5"
            >
              <VariantChip active={activeVariant === null} onClick={() => setVariant(null)}>
                {t("stop.all")}
              </VariantChip>
              {types.map((type) => {
                const noPrediction = arrivals.some(
                  (arrival) => arrival.gtfsNoPrediction && arrivalServiceType(arrival) === type,
                );
                const name = journeyName(type);
                if (!name && !noPrediction) return null;
                return (
                  <VariantChip
                    key={type}
                    active={activeVariant === type}
                    special={Boolean(name) && type !== 1}
                    onClick={() => setVariant(activeVariant === type ? null : type)}
                  >
                    {name || t("stop.standard")}
                  </VariantChip>
                );
              })}
            </div>
          )}

          {activeVariant !== null && matching.length === 0 ? (
            <p className="text-[13px] text-muted">{t("stop.noneJourney")}</p>
          ) : listed.length === 0 ? (
            <p className="text-[13px] text-muted">{t("stop.noPrediction")}</p>
          ) : shown.length === 0 ? (
            <p className="text-[13px] text-muted">{t("stop.noneJourney")}</p>
          ) : (
            <ul className="space-y-1.5">
              {shown.map((arrival, i) => (
                <DepartureRow
                  key={`${arrival.etaIso}-${i}`}
                  arrival={arrival}
                  index={i}
                  now={now}
                  lineOperator={joint ? line.operator : null}
                  marks={marksOf(arrival)}
                  destination={
                    multipleDestinations &&
                    destinationKeyOf(arrival.destination) !== rowDestinationKey
                      ? arrival.destination
                      : null
                  }
                  onTrace={
                    canTraceDeparture(arrival)
                      ? () => onTraceDeparture(line, arrival, ordinalOf(i, t, lang))
                      : undefined
                  }
                />
              ))}
            </ul>
          )}
          {hidden > 0 && (
            <p className="mt-2 text-[11px] text-faint">{t("stop.more", { n: hidden })}</p>
          )}
        </div>
      )}
    </div>
  );
}

/*
 * One row per arrival time: `onePerTime` in @hkbus/domain, because the saved board needs the
 * same rule and two copies of it had already drifted apart.
 */
const collapseByTime = onePerTime;
/** One variant filter pill. The special ones carry the same diamond as the badge. */
function VariantChip({
  active,
  special = false,
  onClick,
  children,
}: {
  active: boolean;
  special?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
        active
          ? special
            ? "border-special bg-special-soft text-special"
            : "border-accent bg-accent-soft text-accent"
          : special
            ? "border-special bg-special-soft text-special hover:bg-raised"
            : "border-border bg-raised text-muted hover:bg-sunken"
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

function DepartureRow({
  arrival,
  index,
  now,
  lineOperator,
  marks,
  destination,
  onTrace,
}: {
  arrival: StopBoardArrival;
  index: number;
  now: number;
  /** Set only on a jointly operated line: who runs *this* bus, if the feed says. */
  lineOperator: Operator | null;
  /** This departure's violet labels, each naming its attribute. */
  marks: readonly LineMark[];
  /**
   * This departure's own terminus, when its pattern ends somewhere other than the terminus
   * the row heading names. Null for an ordinary same-terminus list, where repeating the
   * heading on every row would only be noise.
   */
  destination?: StopBoardArrival["destination"] | null;
  /** Follow this bus down the route when its pattern is resolved automatically. */
  onTrace?: () => void;
}) {
  const { lang } = useLanguage();
  const t = useT();
  const display = etaDisplay(arrival, now, lang);
  const tone = toneClasses(display.tone);
  const ordinal = ordinalOf(index, t, lang);
  const remark = marks.some((mark) => mark.reason === "departure")
    ? null
    : remarkTag(arrival, lang);
  const departureDestination = destination
    ? displayName(pickName(destination, lang)) || null
    : null;
  const scheduled = arrival.state === "scheduled";
  // On a jointly operated route every departure names its own company, because the row
  // above it names two.
  const runner = runnerOf(arrival);
  const showRunner = lineOperator !== null;

  const body = (
    <>
      {/* Wide enough for the longest word of the label (「DEPARTURE」), two lines deep: the
          countdown column starts in the same place on every row, and the label no longer prints
          over the time beside it. */}
      <span className="w-[4.5rem] shrink-0 text-[11px] font-semibold uppercase leading-tight tracking-wider text-faint">
        {ordinal}
      </span>
      <span className={`flex min-w-0 flex-1 flex-wrap items-center gap-1 ${tone.text}`}>
        {display.tone === "live" && <LiveSignal />}
        <span className="num whitespace-nowrap" aria-hidden="true">
          {display.primary}
        </span>
        <span className="sr-only">{etaDescription(display, lang)}</span>
        {/* Derived special-service and pattern labels belong to this bus and stay as marks. */}
        <MarkPills marks={marks} />
        {departureDestination && (
          <span className="basis-full min-w-0 break-words text-[11px] font-medium leading-snug text-muted">
            {departureDestination}
          </span>
        )}
        {remark && (
          <span className="basis-full min-w-0 break-words text-[11px] font-normal leading-snug text-muted">
            {remark}
          </span>
        )}
        {showRunner && (
          <OperatorBadge operator={runner} route={routeLabel(arrival.service)} compact />
        )}
        {arrival.arrivalOnly && (
          <span className="text-[11px] text-muted"> · {t("stop.arrivalOnly")}</span>
        )}
      </span>
      <span className={`num shrink-0 text-[12px] ${tone.sub}`}>
        {arrival.etaIso && !scheduled ? clockOf(arrival.etaIso) : ""}
      </span>
      {onTrace && (
        <span aria-hidden="true" className="shrink-0 text-[13px] text-faint">
          ›
        </span>
      )}
    </>
  );

  /*
   * A departure is tappable because a time on its own answers "when does the next bus come",
   * not "where will this one be in ten minutes". Following it down the route is the next
   * question a rider asks, and it needs this exact bus — so the tap carries the departure
   * into the line view rather than opening the route clean.
   */
  if (!onTrace)
    return (
      <li>
        <div className="flex items-center gap-3 text-[13px]">{body}</div>
      </li>
    );
  return (
    <li>
      <button
        type="button"
        onClick={onTrace}
        aria-label={t("stop.follow", {
          when: `${ordinalOf(index, t, lang)}, ${clockOf(arrival.etaIso ?? new Date().toISOString())}${
            departureDestination ? `, ${departureDestination}` : ""
          }`,
        })}
        className="-mx-1 flex w-full items-center gap-3 rounded-lg px-1 py-0.5 text-left transition-colors hover:bg-raised"
      >
        {body}
      </button>
    </li>
  );
}

/**
 * "Next", "Then", "3rd departure" … as the expanded list words the order.
 *
 * English needs the ordinal suffix ("3 departure" is not a sentence); Chinese writes the plain
 * number, 第 3 班. The wording itself stays one shared key, so the two languages keep saying the
 * same thing.
 */
function ordinalOf(index: number, t: Translate, lang: Lang): string {
  if (index === 0) return t("eta.next");
  if (index === 1) return t("eta.then");
  const n = index + 1;
  return t("eta.ordinal", { ordinal: lang === "tc" ? String(n) : englishOrdinal(n) });
}
