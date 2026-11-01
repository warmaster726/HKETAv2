import type { StopCluster, StopSearchHit } from "@hkbus/core";
import { Card, Chevron, LoadErrorCard, SectionHeader } from "../components.js";
import { displayName, distanceLabel, OperatorBadge } from "../ui.js";


/** Search box pinned above the board — the fastest way to a stop you already know. */
export function StopSearchBar({
  value,
  onChange,
  resultCount,
  ready,
}: {
  value: string;
  onChange: (next: string) => void;
  resultCount: number;
  ready: boolean;
}) {
  return (
    <div className="relative" role="search">
      <label htmlFor="stop-search" className="sr-only">
        Search for a bus stop
      </label>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint"
      >
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="9" cy="9" r="5.25" />
          <path d="m13 13 3.5 3.5" />
        </svg>
      </span>
      <input
        id="stop-search"
        type="search"
        inputMode="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder="Search stops — e.g. Central Ferry, 尖沙咀"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onChange("");
        }}
        className="h-11 w-full rounded-xl border border-border bg-raised pl-9 pr-10 text-[15px] text-text placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:bg-sunken hover:text-text"
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M6 6l8 8M14 6l-8 8" />
          </svg>
        </button>
      ) : (
        <span className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-faint">
          {ready ? "" : "…"}
        </span>
      )}
      <span aria-live="polite" className="sr-only">
        {value ? `${resultCount} stops found` : ""}
      </span>
    </div>
  );
}

export function SearchResults({
  query,
  hits,
  ready,
  error = null,
  onRetry,
  onClearCache,
  onSelect,
}: {
  query: string;
  hits: StopSearchHit[];
  ready: boolean;
  error?: unknown | null;
  onRetry: () => void;
  onClearCache: () => void;
  onSelect: (cluster: StopCluster) => void;
}) {
  const busHits = hits.filter((hit) => hit.cluster.operators.some((op) => op !== "GMB"));
  const minibusHits = hits.filter((hit) => hit.cluster.operators.every((op) => op === "GMB"));

  return (
    <Card>
      <SectionHeader
        title="Search results"
        hint={ready ? `${hits.length} ${hits.length === 1 ? "stop" : "stops"}` : "loading…"}
      />

      {error ? (
        <LoadErrorCard error={error} onRetry={onRetry} onClearCache={onClearCache} />
      ) : null}
      {!ready && !error && <p className="px-4 py-4 text-sm text-muted">Loading the stop directory…</p>}

      {ready && !error && hits.length === 0 && (
        <p className="px-4 py-4 text-sm text-muted">
          No stop matches “{query}”. Try fewer letters — punctuation and spacing are
          ignored, and “hkust” finds “H.K.U.S.T.”
        </p>
      )}

      {busHits.length > 0 && minibusHits.length > 0 && (
        <p className="border-b border-border bg-sunken px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
          Bus stops
        </p>
      )}
      <HitList hits={busHits} onSelect={onSelect} />

      {busHits.length > 0 && minibusHits.length > 0 && (
        <p className="border-y border-border bg-sunken px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
          Minibus stops
        </p>
      )}
      <HitList hits={minibusHits} onSelect={onSelect} />
    </Card>
  );
}

function HitList({
  hits,
  onSelect,
}: {
  hits: StopSearchHit[];
  onSelect: (cluster: StopCluster) => void;
}) {
  return (
    <ul className="divide-y divide-border">
      {hits.map(({ cluster, matchedText }) => (
          <li key={cluster.id}>
            <button
              type="button"
              onClick={() => onSelect(cluster)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-sunken"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold leading-tight">
                  {displayName(cluster.name.en || cluster.name.tc) || displayName(matchedText)}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {cluster.operators.map((op) => (
                    <OperatorBadge key={op} operator={op} compact />
                  ))}
                  <span className="num text-[11px] text-faint">
                    {distanceLabel(cluster.distanceM)}
                  </span>
                </div>
              </div>
              <Chevron />
            </button>
          </li>
        ))}
      </ul>
  );
}
