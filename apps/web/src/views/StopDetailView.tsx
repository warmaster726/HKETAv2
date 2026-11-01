import { useCallback, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import type { Arrival, StopCluster } from "@hkbus/core";
import { clusterPoles, fetchPoleLines, mergePoleLines, type LineGroup } from "../data/lines.js";
import type { StopIndex } from "../data/stopIndex.js";
import { Card, Chevron, SkeletonRows } from "../components.js";
import {
  clockOf,
  displayName,
  distanceLabel,
  ellipsize,
  etaDisplay,
  OPERATOR_NAME,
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
  now,
  onBack,
  hasPin,
  pinIdFor,
  onTogglePin,
}: {
  cluster: StopCluster;
  index: StopIndex;
  now: number;
  onBack: () => void;
  hasPin: (pinId: string) => boolean;
  pinIdFor: (line: LineGroup) => string;
  onTogglePin: (line: LineGroup) => void;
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
        <div className="flex items-start gap-2 p-4 pb-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to nearby stops"
            className="-ml-1 flex items-center gap-1 rounded-lg px-1.5 py-1 text-[13px] font-semibold text-accent hover:bg-sunken"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12.5 4.5 7 10l5.5 5.5" />
            </svg>
            Stops
          </button>
        </div>

        <div className="px-4 pb-4 pt-1">
          <h1 className="text-[19px] font-semibold leading-snug tracking-tight">
            {stopLabel(cluster.name, cluster.poles.length) || "Unnamed stop"}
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

        {/* Both kinds of time are always shown; this legend is what separates them. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-sunken px-4 py-2 text-[11px] text-muted">
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-live" />
            Live prediction
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-warn" />
            Scheduled (timetable)
          </span>
          <span className="text-faint">Tap a line for later departures</span>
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
                onPin={() => onTogglePin(line)}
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
  onPin,
}: {
  line: LineGroup;
  now: number;
  expanded: boolean;
  onToggle: () => void;
  pinned: boolean;
  onPin: () => void;
}) {
  const arrivals = line.arrivals;
  const first = arrivals[0] ?? null;
  const display = etaDisplay(first, now);
  const tone = toneClasses(display.tone);
  const later = arrivals.slice(1, MAX_LISTED_DEPARTURES).filter((a) => Boolean(a.etaIso));
  const firstRemark = sentenceCase(remarkTag(first));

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
          <RouteBadge label={routeLabel(line.service)} operator={line.operator} />

          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-semibold leading-tight">
              {displayName(line.destination?.en || line.destination?.tc)}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-faint">
              {OPERATOR_NAME[line.operator]}
              {firstRemark && (
                <span className="font-medium text-warn"> · {ellipsize(firstRemark)}</span>
              )}
              {later.length > 0 && (
                <>
                  {" · then "}
                  {later.map((a, i) => (
                    <span
                      key={`${a.etaIso}-${i}`}
                      className={a.state === "scheduled" ? "font-medium text-warn" : undefined}
                    >
                      {i > 0 ? ", " : ""}
                      {clockOf(a.etaIso!)}
                    </span>
                  ))}
                </>
              )}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <p className={`num text-[15px] font-semibold leading-none ${tone.text}`}>{display.primary}</p>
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
          {arrivals.length === 0 ? (
            <p className="text-[13px] text-muted">No prediction for this line right now.</p>
          ) : (
            <ul className="space-y-1.5">
              {arrivals.slice(0, MAX_LISTED_DEPARTURES).map((arrival, i) => (
                <DepartureRow key={`${arrival.etaIso}-${i}`} arrival={arrival} index={i} now={now} />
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

function DepartureRow({ arrival, index, now }: { arrival: Arrival; index: number; now: number }) {
  const display = etaDisplay(arrival, now);
  const tone = toneClasses(display.tone);
  const ordinal = ["Next", "Then", "3rd", "4th", "5th"][index] ?? `${index + 1}th`;
  const scheduled = arrival.state === "scheduled";

  return (
    <li className="flex items-center gap-3 text-[13px]">
      <span className="w-10 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-faint">
        {ordinal}
      </span>
      <span className={`num min-w-0 flex-1 ${tone.text}`}>
        {display.primary}
        {scheduled && <span className="ml-1.5 text-[11px] font-medium">· scheduled</span>}
      </span>
      <span className={`num shrink-0 text-[12px] ${tone.sub}`}>
        {arrival.etaIso && !scheduled ? clockOf(arrival.etaIso) : ""}
        {remarkTag(arrival) && (
          <span className="ml-1.5 font-medium text-warn">{sentenceCase(remarkTag(arrival))}</span>
        )}
      </span>
    </li>
  );
}
