import { useCallback, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import {
  alternateIndex,
  serviceBoardingFare,
  variantLabel,
  type Arrival,
  type Operator,
  type RouteEntry,
  type StopAlternate,
  type StopCluster,
} from "@hkbus/core";
import { clusterPoles, fetchPoleLines, mergePoleLines, type LineGroup } from "../data/lines.js";
import { stopFareBook, type StopIndex } from "../data/stopIndex.js";
import { BackBar, Card, Chevron, SkeletonRows } from "../components.js";
import {
  clockOf,
  displayName,
  distanceLabel,
  ellipsize,
  etaDescription,
  etaDisplay,
  arrivalServiceType,
  arrivalServiceTypes,
  runnerOf,
  specialDepartures,
  LiveSignal,
  money,
  operatorNames,
  RemarkMessages,
  SpecialMark,
  SpecialTag,
  VariantTag,
  OperatorBadge,
  remarkTag,
  RouteBadge,
  routeLabel,
  sentenceCase,
  stopLabel,
  toneClasses,
} from "../ui.js";

const POLL_MS = 30_000;
const MAX_LISTED_DEPARTURES = 5;

export function StopDetailView({
  cluster,
  index,
  routes,
  now,
  backLabel,
  onBack,
  hasPin,
  pinIdFor,
  onTogglePin,
  onTraceDeparture,
}: {
  cluster: StopCluster;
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
  /** Follow one departure down its route, in the line view. */
  onTraceDeparture: (line: LineGroup, arrival: Arrival, ordinal: string) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // One query per pole: each answers independently, so the list fills in as poles reply
  // rather than freezing until the slowest one does.
  const poles = useMemo(() => clusterPoles(cluster), [cluster]);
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
  const lines = useMemo(
    () => mergePoleLines(answered.map((q) => q.data!)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [answered.map((q) => q.dataUpdatedAt).join(",")],
  );

  const isLoading = answered.length === 0;
  const isError = poleQueries.length > 0 && poleQueries.every((q) => q.isError);
  const dataUpdatedAt = answered.reduce((latest, q) => Math.max(latest, q.dataUpdatedAt || 0), 0);

  /*
   * Whether the kerb itself identifies a Citybus pattern (see `alternateIndex` in core). Built
   * from the catalogue, which arrives in the background: until it does, nothing is marked,
   * because "not loaded" and "this kerb says nothing" must not look the same on screen.
   */
  const alternateAt = useMemo(() => alternateIndex(routes), [routes]);
  const alternateOf = useCallback(
    (line: LineGroup): StopAlternate | null =>
      alternateAt(
        {
          operator: line.service.operator,
          route: line.service.kind === "gmb" ? line.service.routeCode ?? undefined : line.service.route,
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

  return (
    <div className="space-y-4">
      <Card>
        <BackBar label={backLabel} onBack={onBack} />

        <div className="px-4 pb-4 pt-1">
          <h1 className="text-[19px] font-semibold leading-snug tracking-tight">
            {stopLabel(cluster.name) || "Unnamed stop"}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {cluster.operators.map((op) => (
              <OperatorBadge key={op} operator={op} />
            ))}
            <span className="font-mono text-[11px] tabular-nums text-faint">
              {distanceLabel(cluster.distanceM)} away
            </span>
            {updated && <span className="text-[11px] text-faint">· updated {updated}</span>}
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">Lines at this stop</h2>
          <span className="shrink-0 text-xs text-faint">
            {isLoading
              ? "Loading…"
              : `${lines.length} ${lines.length === 1 ? "line" : "lines"}${
                  pending > 0 ? ` · ${poles.length - pending}/${poles.length} stops` : ""
                }`}
          </span>
        </div>

        {/* Real time is green with a signal; timetable times are yellow. Nothing to read. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-sunken px-4 py-2 text-[11px]">
          <span className="flex items-center gap-1.5 font-semibold text-live">
            <LiveSignal />
            <span className="num">5 min</span>
          </span>
          <span className="num font-semibold text-warn">12:45</span>
          <span className="ml-auto text-faint">Tap a line for later departures</span>
        </div>

        {isError && <p className="px-4 py-4 text-sm text-danger">Could not load arrivals for this stop.</p>}
        {isLoading && <SkeletonRows rows={5} />}
        {!isLoading && !isError && lines.length === 0 && (
          <p className="px-4 py-4 text-sm text-muted">No lines are listed for this stop.</p>
        )}

        <ul className="divide-y divide-border">
          {lines.map((line) => (
            <li key={line.key}>
              <LineRow
                line={line}
                now={now}
                expanded={expanded.has(line.key)}
                onToggle={() => toggle(line.key)}
                pinned={hasPin(pinIdFor(line))}
                alternate={alternateOf(line)}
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

function LineRow({
  line,
  now,
  expanded,
  onToggle,
  pinned,
  alternate,
  onPin,
  onTraceDeparture,
}: {
  line: LineGroup;
  now: number;
  expanded: boolean;
  onToggle: () => void;
  pinned: boolean;
  /** Set when this kerb is called at by one Citybus pattern only. */
  alternate: StopAlternate | null;
  onPin: () => void;
  onTraceDeparture: (line: LineGroup, arrival: Arrival, ordinal: string) => void;
}) {
  const arrivals = line.arrivals;
  // The row's summary is one bus per time: a route published under two service types
  // carries the same departure twice, which would otherwise read as "then 00:30, 00:30".
  const collapsed = collapseByTime(arrivals);
  const first = collapsed[0] ?? null;
  const display = etaDisplay(first, now);
  const tone = toneClasses(display.tone);
  const later = collapsed.slice(1, MAX_LISTED_DEPARTURES).filter((a) => Boolean(a.etaIso));
  // Rows the operator listed but has no time for ("no prediction" placeholders) would fill
  // the expanded list with three identical lines; the line itself is still shown.
  const listed = arrivals.filter((a) => Boolean(a.etaIso)).slice(0, MAX_LISTED_DEPARTURES);

  // Only departures that are special in their own right — not the same bus re-published
  // under a variant code — get a badge.
  const specials = new Set(specialDepartures(arrivals));
  const special = first ? specials.has(first) : false;
  const specialText = special ? sentenceCase(remarkTag(first)) : null;
  const firstRemark = special ? null : sentenceCase(remarkTag(first));
  // Every remark the operator attaches to this line here, not just the one the first bus
  // carries: the row has space for one truncated note, the open panel has space for all of it.
  const remarks = [
    ...new Set(
      arrivals
        .map((arrival) => sentenceCase(remarkTag(arrival)))
        .filter((remark): remark is string => Boolean(remark)),
    ),
  ];
  /*
   * What the violet labels say, once there is room to say it.
   *
   * `remarks` already holds every remark the operator attaches to this line at this stop. A
   * departure can be special without carrying any remark at all — the feed marks the service
   * type, not the trip — and in the collapsed row that is the pill reading "Special trip".
   * The open panel has to say the same thing, or opening the row would lose it.
   */
  /*
   * A Citybus pattern the kerb identifies adds its own violet label — and, opened, its own
   * message. It is a statement about the whole line here rather than about one bus, which is
   * all the stop can honestly support (see `alternateIndex`).
   */
  const alternateLabel = alternate ? variantLabel(alternate.entry, alternate.siblings) : null;
  // The operator's own sentence for the pattern, or nothing: the pill already says which
  // alternate this is, and a message that repeats "Alternate 2" tells a rider nothing twice.
  const alternateNote =
    alternate?.entry.description && (alternate.entry.description.en || alternate.entry.description.tc)
      ? `This pattern: ${displayName(alternate.entry.description.en || alternate.entry.description.tc)}`
      : null;
  const labels = [
    ...(special && !specialText ? ["Special trip"] : []),
    ...remarks,
    ...(alternateNote ? [alternateNote] : []),
  ];
  const joint = line.operators.length > 1;
  const fare = serviceBoardingFare(stopFareBook(), line.service, line.stop.stopId);

  /*
   * A line at a stop can be published under more than one service_type — a short-working
   * and the ordinary service, or the same bus listed twice. Where that happens the
   * departures are filterable by variant here, in the line itself, rather than only being
   * marked with a badge you cannot act on.
   */
  const types = arrivalServiceTypes(listed);
  const [variant, setVariant] = useState<number | null>(null);
  const shown = collapseByTime(
    variant === null ? listed : listed.filter((a) => arrivalServiceType(a) === variant),
  );

  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Hide" : "Show"} departures for ${routeLabel(line.service)}`}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <RouteBadge
            label={routeLabel(line.service)}
            operator={line.operator}
            operators={line.operators}
          />

          {/* A hard edge: the caption and its pills belong to this column, and a pill that
              does not fit truncates here rather than printing over the prediction beside it. */}
          <div className="min-w-0 flex-1 overflow-hidden">
            <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">
              <span className="min-w-0 truncate">{displayName(line.destination?.en || line.destination?.tc)}</span>
              {/* On a joint route the rider needs to know whose bus the next one is. */}
              {joint && first && <OperatorBadge operator={runnerOf(first)} compact />}
              {/* The pill is the collapsed row's whole answer to "why is this one violet":
                  one line, cut to fit. Open, the panel prints those labels in full, so the
                  pill would be a second, worse copy of the same sentence. */}
              {(special || alternate) && !expanded && (
                <SpecialTag text={special ? specialText : alternateLabel} maxWidth="max-w-full" />
              )}
            </p>
            {/* Two lines, not one: on a phone the column is barely 100 px and the minibus
                variant name is the thing that tells two rows apart — truncating it to
                "Minibus · Special Se…" hides exactly the information it was added for. */}
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-faint">
              <span className={joint ? "font-medium text-muted" : undefined}>
                {operatorNames(line.operators, joint)}
              </span>
              {/*
                What boarding this line here costs. A section fare is common — 112 is $9.3
                at North Point and $5.7 after the harbour crossing — so this is the number a
                rider standing at the pole actually pays, not the end-to-end fare.
              */}
              {fare !== null && <span className="num font-medium text-muted"> · {money(fare)}</span>}
              {/* Every minibus run says which service it is, in one neutral voice: the
                  operator's own word for a variant ("Busy Hour", "Express Service"), or
                  "Normal" for the ordinary run. Red is kept for the departures the feed
                  itself marks special — a service name is not a warning, and when both
                  kinds were printed in red a rider could no longer tell them apart. */}
              {line.service.kind === "gmb" && (
                <>
                  <VariantTag
                    maxWidth="max-w-[10rem]"
                    text={
                      line.description && (line.description.en || line.description.tc)
                        ? displayName(line.description.en || line.description.tc)
                        : "Normal"
                    }
                  />
                  {" "}
                </>
              )}
              {/* The open panel carries this remark in full as its own message, so the
                  truncated copy goes with the pill: one sentence, printed once. */}
              {firstRemark && !expanded && (
                <span className="font-medium text-special"> · {ellipsize(firstRemark)}</span>
              )}
              {later.length > 0 && (
                <>
                  {" · then "}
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
          </div>

          <div className="shrink-0 text-right">
            <p className={`flex items-center justify-end gap-1 text-[15px] font-semibold leading-none ${tone.text}`}>
              {display.tone === "live" && <LiveSignal />}
              <span className="num" aria-hidden="true">
                {display.primary}
              </span>
              <span className="sr-only">{etaDescription(display)}</span>
            </p>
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
          aria-label={pinned ? "Remove saved line" : "Save this line"}
          title={pinned ? "Remove saved line" : "Save this line"}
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
              {displayName(line.destination?.en || line.destination?.tc) || "—"}
            </p>
            {/* Every remark the operator makes about this line here, each its own message. */}
            <RemarkMessages labels={labels} />
            <p>
              {operatorNames(line.operators, joint)}
              {fare !== null && (
                <span className="num font-medium text-muted"> · {money(fare)} boarding here</span>
              )}
              {line.service.kind === "gmb" && (
                <>
                  {" "}
                  <VariantTag
                    text={
                      line.description && (line.description.en || line.description.tc)
                        ? displayName(line.description.en || line.description.tc)
                        : "Normal"
                    }
                  />
                </>
              )}
            </p>
          </div>

          {types.length > 1 && (
            <div
              role="group"
              aria-label="Service variant"
              className="mb-2 flex flex-wrap items-center gap-1.5"
            >
              <VariantChip active={variant === null} onClick={() => setVariant(null)}>
                All
              </VariantChip>
              {types.map((type) => (
                <VariantChip
                  key={type}
                  active={variant === type}
                  special={type !== 1}
                  onClick={() => setVariant(variant === type ? null : type)}
                >
                  {type === 1 ? "Standard" : type === 2 ? "Special" : `Special ${type}`}
                </VariantChip>
              ))}
            </div>
          )}

          {listed.length === 0 ? (
            <p className="text-[13px] text-muted">No prediction for this line right now.</p>
          ) : shown.length === 0 ? (
            <p className="text-[13px] text-muted">No {variant === 1 ? "standard" : "special"} departure for this line right now.</p>
          ) : (
            <ul className="space-y-1.5">
              {shown.map((arrival, i) => (
                <DepartureRow
                  key={`${arrival.etaIso}-${i}`}
                  arrival={arrival}
                  index={i}
                  now={now}
                  lineOperator={joint ? line.operator : null}
                  special={specials.has(arrival)}
                  onTrace={() => onTraceDeparture(line, arrival, ordinalOf(i))}
                />
              ))}
            </ul>
          )}
          {arrivals.length > MAX_LISTED_DEPARTURES && (
            <p className="mt-2 text-[11px] text-faint">
              +{arrivals.length - MAX_LISTED_DEPARTURES} more later
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * One row per arrival time.
 *
 * A route published under two service types carries the same bus twice at the same minute.
 * Showing both would read as two buses, so the ordinary service wins the slot — unless the
 * rider has filtered to the special variant, in which case they are asking for exactly that
 * row and it is shown.
 */
function collapseByTime(list: readonly Arrival[]): Arrival[] {
  const byTime = new Map<string, Arrival>();
  for (const arrival of list) {
    const key = arrival.etaIso ?? `none:${byTime.size}`;
    const existing = byTime.get(key);
    if (!existing || (arrivalServiceType(existing) !== 1 && arrivalServiceType(arrival) === 1)) {
      byTime.set(key, arrival);
    }
  }
  return [...byTime.values()];
}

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
  special,
  onTrace,
}: {
  arrival: Arrival;
  index: number;
  now: number;
  /** Set only on a jointly operated line: who runs *this* bus, if the feed says. */
  lineOperator: Operator | null;
  /** Marked by the line, which knows whether a normal bus runs at the same time. */
  special: boolean;
  /** Follow this bus down the route. Absent when the departure has no time to follow. */
  onTrace?: () => void;
}) {
  const display = etaDisplay(arrival, now);
  const tone = toneClasses(display.tone);
  const ordinal = ordinalOf(index);
  const scheduled = arrival.state === "scheduled";
  // On a jointly operated route every departure names its own company, because the row
  // above it names two.
  const runner = runnerOf(arrival);
  const showRunner = lineOperator !== null;

  const body = (
    <>
      <span className="w-10 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-faint">
        {ordinal}
      </span>
      <span className={`flex min-w-0 flex-1 items-center gap-1 ${tone.text}`}>
        {display.tone === "live" && <LiveSignal />}
        <span className="num" aria-hidden="true">
          {display.primary}
        </span>
        <span className="sr-only">{etaDescription(display)}</span>
        {/* The label itself is printed in full in the message row above this list; a
            departure only needs to say that it is the special one. */}
        {(special || remarkTag(arrival)) && (
          <SpecialMark text={sentenceCase(remarkTag(arrival))} />
        )}
        {showRunner && <OperatorBadge operator={runner} compact />}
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
  if (!onTrace) return <li className="flex items-center gap-3 text-[13px]">{body}</li>;
  return (
    <li>
      <button
        type="button"
        onClick={onTrace}
        aria-label={`Follow this departure down the route — ${ordinal}, ${clockOf(arrival.etaIso ?? new Date().toISOString())}`}
        className="-mx-1 flex w-full items-center gap-3 rounded-lg px-1 py-0.5 text-left transition-colors hover:bg-raised"
      >
        {body}
      </button>
    </li>
  );
}

/** "Next", "Then", "3rd" … as the expanded list words the order. */
function ordinalOf(index: number): string {
  return ["Next", "Then", "3rd", "4th", "5th"][index] ?? `${index + 1}th`;
}
