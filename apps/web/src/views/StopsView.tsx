import { stopKind, stopNameBase, type StopCluster } from "@hkbus/core";
import type { LocationSource, LocationStatus } from "../data/location.js";
import { Card, Chevron, LoadErrorCard, SectionHeader, SkeletonRows, Stat } from "../components.js";
import {
  displayName,
  distanceLabel,
  etaDescription,
  etaDisplay,
  LiveSignal,
  runnerOf,
  OperatorBadge,
  RouteBadge,
  routeLabel,
  clusterTitle,
  duplicatedNames,
  toneClasses,
} from "../ui.js";
import type { LineGroup } from "../data/lines.js";

export interface PinRow {
  pinId: string;
  line: LineGroup | null;
  stopName: string;
  loading: boolean;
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
  onLocate,
  onUseDefault,
  locateError,
  waitingForFix,
  pinRows,
  savedCount,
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
  onLocate: () => void;
  onUseDefault: () => void;
  locateError: string | null;
  waitingForFix: boolean;
  pinRows: PinRow[];
  savedCount: number;
  onRemovePin: (pinId: string) => void;
  onSelect: (cluster: StopCluster) => void;
  onRetry: () => void;
  onClearCache: () => void;
  now: number;
}) {
  const busStops = clusters.filter((cluster) => !isMinibusStop(cluster));
  const minibusStops = clusters.filter(isMinibusStop);
  const locating = locationStatus === "locating";
  const usingFallback = position.source === "default";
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
          <button
            type="button"
            onClick={onLocate}
            disabled={locating}
            aria-label={locating ? "Finding your location" : "Update my location"}
            className="shrink-0 rounded-lg border border-border bg-raised px-3 py-2 text-[13px] font-semibold text-accent transition-opacity hover:bg-sunken disabled:opacity-50"
          >
            {locating ? "Locating…" : "Update"}
          </button>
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

      {pinRows.length > 0 && (
        <Card>
          <SectionHeader title="Saved lines" hint={`${pinRows.length}`} />
          <ul className="divide-y divide-border">
            {pinRows.map(({ pinId, line, stopName, loading: pinLoading }) => {
              const display = etaDisplay(line?.arrivals[0] ?? null, now);
              const tone = toneClasses(display.tone);
              return (
                <li key={pinId} className="flex items-center gap-3 px-4 py-2.5">
                  {line ? (
                    <RouteBadge label={routeLabel(line.service)} operator={line.operator} />
                  ) : (
                    <span className="w-16 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-[14px] font-semibold">
                      <span className="min-w-0 truncate">
                        {line ? displayName(line.destination?.en || line.destination?.tc) : "—"}
                      </span>
                      {line && line.operators.length > 1 && line.arrivals[0] && (
                        <OperatorBadge operator={runnerOf(line.arrivals[0])} compact />
                      )}
                    </p>
                    <p className="truncate text-xs text-faint">{displayName(stopName)}</p>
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
                      <span className={`num mt-1 block text-[11px] ${tone.sub}`}>{display.secondary}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemovePin(pinId)}
                    aria-label="Remove saved line"
                    title="Remove saved line"
                    className="shrink-0 rounded-lg px-1.5 py-1 text-[17px] leading-none text-warn"
                  >
                    ★
                  </button>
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
