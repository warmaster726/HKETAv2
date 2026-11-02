import { useQuery } from "@tanstack/react-query";
import { isCurrentEntry, isSpecialVariant, variantLabel, type RouteEntry, type StopInfo } from "@hkbus/core";
import { Card, Chevron, SectionHeader, SkeletonRows } from "../components.js";
import { displayName, distanceLabel, OPERATOR_NAME, RouteBadge, stopLabel } from "../ui.js";
import { fetchRouteStops } from "../data/routes.js";
import type { StopIndex } from "../data/stopIndex.js";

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
  variants,
  directions,
  onBack,
  onSwitchDirection,
  onSwitchVariant,
  onOpenStop,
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

          <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-faint">
            {[OPERATOR_NAME[entry.operator], isSpecialVariant(entry) ? variantLabel(entry) : ""]
              .filter(Boolean)
              .join(" · ")}
          </p>

          {/*
            Two switches, both always present on the line view: which way the bus runs, and
            which service variant it is. Operators that split a number by service_type get
            the second one; every operator gets the first.
          */}
          <div className="mt-2 space-y-2">
            {entry.operator !== "GMB" && (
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
            )}

            {variants.length > 1 && (
              <ToggleGroup label="Service variant">
                {variants.map((variant) => (
                  <TogglePill
                    key={`${variant.serviceType ?? 0}:${variant.routeSeq ?? 0}`}
                    active={isCurrentEntry(variant, entry)}
                    special={isSpecialVariant(variant)}
                    onClick={() =>
                      !isCurrentEntry(variant, entry) && onSwitchVariant(variant)
                    }
                  >
                    {variantLabel(variant)}
                  </TogglePill>
                ))}
              </ToggleGroup>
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
                    {stopLabel(row.stop.name)}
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
