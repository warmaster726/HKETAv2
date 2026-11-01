import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Arrival, StopCluster } from "@hkbus/core";
import { fetchClusterLines, type LineGroup } from "../data/lines.js";
import type { StopIndex } from "../data/stopIndex.js";
import { Card, Chevron } from "../components.js";
import {
  clockOf,
  displayName,
  etaDisplay,
  OPERATOR_NAME,
  OperatorBadge,
  RouteBadge,
  routeLabel,
} from "../ui.js";

const POLL_MS = 30_000;
const MAX_LISTED_DEPARTURES = 5;

export function StopDetailView({
  cluster,
  index,
  now,
  realtimeOnly,
  onToggleRealtime,
  onBack,
  hasPin,
  pinIdFor,
  onTogglePin,
}: {
  cluster: StopCluster;
  index: StopIndex;
  now: number;
  realtimeOnly: boolean;
  onToggleRealtime: () => void;
  onBack: () => void;
  hasPin: (pinId: string) => boolean;
  pinIdFor: (line: LineGroup) => string;
  onTogglePin: (line: LineGroup) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const { data: lines = [], isLoading, isError, dataUpdatedAt } = useQuery({
    queryKey: ["lines", cluster.id],
    queryFn: ({ signal }) => fetchClusterLines(cluster, index, signal),
    refetchInterval: POLL_MS,
    staleTime: 15_000,
  });

  const toggle = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const hiddenScheduled = lines.reduce(
    (n, line) => n + line.arrivals.filter((a) => a.state === "scheduled").length,
    0,
  );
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
        <div className="flex items-start gap-2 p-4">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to nearby stops"
            className="-ml-1 mt-0.5 flex items-center gap-1 rounded-lg px-1.5 py-1 text-[13px] font-semibold text-accent hover:bg-sunken"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12.5 4.5 7 10l5.5 5.5" />
            </svg>
            Stops
          </button>
        </div>

        <div className="-mt-1 px-4 pb-4">
          <h1 className="text-[19px] font-semibold leading-snug tracking-tight">
            {cluster.name.en || cluster.name.tc || "Unnamed stop"}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {cluster.operators.map((op) => (
              <OperatorBadge key={op} operator={op} />
            ))}
            <span className="font-mono text-[11px] tabular-nums text-faint">
              {Math.round(cluster.distanceM)} m away
            </span>
            {updated && <span className="text-[11px] text-faint">· updated {updated}</span>}
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Prediction filter">
            <button
              type="button"
              onClick={realtimeOnly ? undefined : onToggleRealtime}
              aria-pressed={realtimeOnly}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                realtimeOnly
                  ? "border-live/40 bg-live-soft text-live"
                  : "border-border bg-raised text-muted hover:text-text"
              }`}
            >
              Live predictions only
            </button>
            <button
              type="button"
              onClick={realtimeOnly ? onToggleRealtime : undefined}
              aria-pressed={!realtimeOnly}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                !realtimeOnly
                  ? "border-warn/40 bg-warn-soft text-warn"
                  : "border-border bg-raised text-muted hover:text-text"
              }`}
            >
              Include scheduled
            </button>
          </div>
          {realtimeOnly && hiddenScheduled > 0 && (
            <p className="mt-2 text-[11px] text-faint">
              {hiddenScheduled} scheduled {hiddenScheduled === 1 ? "time" : "times"} hidden — these come from the
              timetable, not from vehicle tracking.
            </p>
          )}
        </div>
      </Card>

      <Card>
        <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">Lines at this stop</h2>
          <span className="shrink-0 text-xs text-faint">
            {isLoading ? "Loading…" : `${lines.length} ${lines.length === 1 ? "line" : "lines"}`}
          </span>
        </div>

        {isError && <p className="px-4 py-4 text-sm text-danger">Could not load arrivals for this stop.</p>}
        {isLoading && <p className="px-4 py-4 text-sm text-muted">Loading lines…</p>}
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
                realtimeOnly={realtimeOnly}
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
  realtimeOnly,
}: {
  line: LineGroup;
  now: number;
  expanded: boolean;
  onToggle: () => void;
  pinned: boolean;
  onPin: () => void;
  realtimeOnly: boolean;
}) {
  const visible = realtimeOnly ? line.arrivals.filter((a) => a.state !== "scheduled") : line.arrivals;
  const hiddenScheduled = line.arrivals.length - visible.length;
  const first = visible[0] ?? null;
  const display = etaDisplay(first, now);
  const later = visible.slice(1, MAX_LISTED_DEPARTURES).filter((a) => Boolean(a.etaIso));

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
              {later.length > 0 && ` · then ${later.map((a) => clockOf(a.etaIso!)).join(", ")}`}
              {visible.length === 0 && hiddenScheduled > 0 && " · scheduled only"}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <p
              className={`font-mono text-[15px] font-semibold leading-none tabular-nums ${
                display.tone === "live" ? "text-text" : display.tone === "scheduled" ? "text-warn" : "text-faint"
              }`}
            >
              {display.primary}
            </p>
            {display.secondary && (
              <p className="mt-1 font-mono text-[11px] tabular-nums text-faint">{display.secondary}</p>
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
          {visible.length === 0 ? (
            <p className="text-[13px] text-muted">
              No live prediction for this line right now
              {hiddenScheduled > 0 ? ` — ${hiddenScheduled} scheduled ${hiddenScheduled === 1 ? "time" : "times"} hidden.` : "."}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {visible.slice(0, MAX_LISTED_DEPARTURES).map((arrival, i) => (
                <DepartureRow key={`${arrival.etaIso}-${i}`} arrival={arrival} index={i} now={now} />
              ))}
            </ul>
          )}
          {visible.length > MAX_LISTED_DEPARTURES && (
            <p className="mt-2 text-[11px] text-faint">
              +{visible.length - MAX_LISTED_DEPARTURES} more later
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DepartureRow({ arrival, index, now }: { arrival: Arrival; index: number; now: number }) {
  const display = etaDisplay(arrival, now);
  const ordinal = ["Next", "Then", "3rd", "4th", "5th"][index] ?? `${index + 1}th`;
  return (
    <li className="flex items-center gap-3 text-[13px]">
      <span className="w-10 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-faint">
        {ordinal}
      </span>
      <span
        className={`min-w-0 flex-1 font-mono tabular-nums ${
          display.tone === "scheduled" ? "text-warn" : display.tone === "live" ? "text-text" : "text-faint"
        }`}
      >
        {display.primary}
        {display.tone === "scheduled" && <span className="ml-1 text-[11px] text-faint">(timetable)</span>}
      </span>
      <span className="shrink-0 font-mono text-[12px] tabular-nums text-faint">
        {arrival.etaIso ? clockOf(arrival.etaIso) : "—"}
      </span>
    </li>
  );
}
