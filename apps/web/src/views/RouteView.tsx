import { useQuery } from "@tanstack/react-query";
import type { RouteEntry, StopInfo } from "@hkbus/core";
import { Card, Chevron, SectionHeader, SkeletonRows } from "../components.js";
import { bareStopLabel, directionLabel, displayName, distanceLabel, OPERATOR_NAME, RouteBadge } from "../ui.js";
import { fetchRouteStops } from "../data/routes.js";
import type { StopIndex } from "../data/stopIndex.js";

/** A catalogue row's badge text — route codes are always printed in capitals. */
function entryCode(entry: RouteEntry): string {
  return (entry.code || "").toUpperCase();
}

/**
 * One route, end to end.
 *
 * Route search would be half a feature if picking "5C" only told you it exists, so this
 * lists the actual stop sequence with how far each stop is from you — the way you would
 * read the route map on the pole, but filtered to what is walkable.
 */
export function RouteView({
  entry,
  index,
  origin,
  alternate,
  onBack,
  onSwitchDirection,
  onOpenStop,
}: {
  entry: RouteEntry;
  index: StopIndex;
  origin: { lat: number; lng: number };
  alternate: RouteEntry | null;
  onBack: () => void;
  onSwitchDirection: (next: RouteEntry) => void;
  onOpenStop: (stop: StopInfo) => void;
}) {
  const key = [
    entry.operator,
    entry.code,
    entry.direction,
    entry.serviceType ?? "",
    entry.routeSeq ?? "",
  ].join(":");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["route-stops", key],
    queryFn: ({ signal }) => fetchRouteStops(entry, index, origin, signal),
    staleTime: 10 * 60 * 1000,
  });
  const rows = data?.rows ?? [];
  const published = data?.published ?? 0;

  const directionWord = directionLabel(entry);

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
          <div className="flex items-center gap-3">
            <RouteBadge label={entryCode(entry)} operator={entry.operator} />
            <div className="min-w-0">
              <h1 className="truncate text-[19px] font-semibold leading-snug tracking-tight">
                {displayName(entry.destination.en || entry.destination.tc) || "—"}
              </h1>
              <p className="mt-0.5 truncate text-[12px] text-muted">
                from {displayName(entry.origin.en || entry.origin.tc) || "—"}
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-border bg-raised px-2.5 py-1 text-[11px] font-semibold text-muted">
              {[OPERATOR_NAME[entry.operator], directionWord].filter(Boolean).join(" · ")}
            </span>
            {alternate && directionWord && (
              <button
                type="button"
                onClick={() => onSwitchDirection(alternate)}
                className="rounded-full border border-border bg-raised px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-sunken"
              >
                Switch to {alternate.direction === "O" ? "outbound" : "inbound"}
              </button>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <SectionHeader
          title="Stops on this route"
          hint={isLoading ? "Loading…" : `${rows.length} stops`}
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
          {rows.map((row) => (
            <li key={`${row.stop.operator}:${row.stop.stopId}`}>
              <button
                type="button"
                onClick={() => onOpenStop(row.stop)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-sunken"
              >
                <span className="num w-6 shrink-0 text-right text-[11px] text-faint">{row.seq}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold leading-tight">
                    {bareStopLabel(row.stop.name)}
                  </p>
                  <p className="num mt-0.5 text-[11px] text-faint">{distanceLabel(row.distanceM)} away</p>
                </div>
                <Chevron />
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
