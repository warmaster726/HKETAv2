import { useEffect, useMemo, useRef, useState } from "react";
import {
  entryKey,
  isSpecialVariant,
  stopKind,
  stopNameBase,
  variantLabel,
  type RouteEntry,
  type RouteSearchHit,
  type StopCluster,
  type StopSearchHit,
} from "@hkbus/core";
import { LoadErrorCard, SkeletonRows } from "../components.js";
import {
  clusterTitle,
  directionLabel,
  displayName,
  distanceLabel,
  entryCode,
  duplicatedNames,
  OPERATOR_NAME,
  OperatorBadge,
  RouteBadge,
  SpecialTag,
} from "../ui.js";

/**
 * One search field for two kinds of answer.
 *
 * Results drop down over the page instead of replacing it, so you never lose the stop
 * you were looking at. Routes are listed first because a rider who types "5C" wants that
 * bus, while a rider who types "central" wants a place — the ranking decides, and both
 * kinds stay visible.
 */
export function SearchBox({
  query,
  onQueryChange,
  open: openRequested,
  onOpenChange,
  routeHits,
  stopHits,
  ready,
  error,
  onSelectRoute,
  onSelectStop,
  onRetry,
  onClearCache,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  /** Whether the panel is showing; the typed text is owned by the caller and outlives it. */
  open: boolean;
  onOpenChange: (next: boolean) => void;
  routeHits: RouteSearchHit[];
  stopHits: StopSearchHit[];
  ready: boolean;
  error: unknown | null;
  onSelectRoute: (entry: RouteEntry) => void;
  onSelectStop: (cluster: StopCluster) => void;
  onRetry: () => void;
  onClearCache: () => void;
}) {
  const hasQuery = query.trim().length > 0;
  const open = openRequested && hasQuery;

  /**
   * A code match and a "goes there" match are different answers: typing "5C" asks for
   * that bus, typing "tsim sha tsui" asks for a place. Code matches sit above the stops,
   * terminus matches below them, so neither buries the other.
   */
  const codeMatches = useMemo(() => {
    const codeHits = routeHits.filter((h) => h.match === "code");
    // A rider who typed the whole number is asking for that line, and that line can have
    // half a dozen service variants (101 has four outbound). Show them all rather than
    // cutting the list at six and silently hiding the special departures.
    const typed = query.trim().toUpperCase();
    const exact = codeHits.filter((h) => h.entry.code.toUpperCase() === typed);
    if (exact.length > 0) return exact.slice(0, 12);
    return codeHits.slice(0, 6);
  }, [routeHits, query]);
  const nameMatches = useMemo(() => routeHits.filter((h) => h.match === "name").slice(0, 4), [routeHits]);

  // Buses and minibuses are never the same stop here either: two groups, each keeping its
  // own relevance order, so a minibus stop is never hidden behind a bus stop's name.
  const busHits = useMemo(
    () => stopHits.filter((h) => stopKind(h.cluster) === "bus"),
    [stopHits],
  );
  const minibusHits = useMemo(
    () => stopHits.filter((h) => stopKind(h.cluster) === "minibus"),
    [stopHits],
  );
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  // One flat list so arrow keys walk routes and stops together.
  const items = useMemo(
    () => [
      ...codeMatches.map((hit) => ({ kind: "route" as const, hit })),
      ...busHits.map((hit) => ({ kind: "stop" as const, hit })),
      ...minibusHits.map((hit) => ({ kind: "stop" as const, hit })),
      ...nameMatches.map((hit) => ({ kind: "route" as const, hit })),
    ],
    [codeMatches, busHits, minibusHits, nameMatches],
  );

  useEffect(() => setActive(0), [query]);

  /*
   * Tapping elsewhere closes the panel but keeps the words in the box. The query is the
   * reader's context — clearing it on every tap outside meant retyping "wan chai" after
   * every look at a stop, which is exactly the sort of tidying that costs the user work.
   */
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, onOpenChange]);

  const choose = (index: number) => {
    const item = items[index];
    if (!item) return;
    if (item.kind === "route") onSelectRoute(item.hit.entry);
    else onSelectStop(item.hit.cluster);
    // Close, never clear: the same search is usually the next thing the reader wants.
    onOpenChange(false);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      // First Escape closes the results; a second one, with nothing to close, clears.
      if (open) onOpenChange(false);
      else onQueryChange("");
      return;
    }
    if (!open || items.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (i + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (i - 1 + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(active);
    }
  };

  // Two rows may legitimately carry the same name (poles either side of a terminus); the
  // pole code is then the only way to tell them apart, so it is kept.
  const ambiguous = useMemo(
    () => duplicatedNames(stopHits.map((hit) => hit.cluster)),
    [stopHits],
  );

  const busOffset = codeMatches.length;
  const minibusOffset = busOffset + busHits.length;
  const nameOffset = minibusOffset + minibusHits.length;

  return (
    // `z-30` keeps the field itself above the scrim: the scrim is a fixed, full-viewport
    // layer, and without this the box you are typing into is the one thing on the screen
    // that gets dimmed — the clear button and the caret included.
    <div className="relative z-30" ref={boxRef} role="search">
      <label htmlFor="stop-search" className="sr-only">
        Search stops or route numbers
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
      {/*
       * The field sits in the same layer as the list it opens: while the panel is showing, the
       * bar carries the panel's own drop shadow, so the two read as one floating surface
       * instead of a flat input with a card that happens to appear beneath it. The shadow goes
       * on a wrapper rather than the input, because the focus ring is a box-shadow too and the
       * focused input is exactly the state this needs to look right in.
       */}
      <div className={`rounded-xl transition-shadow ${open ? "dropdown-shadow" : ""}`}>
        <input
          id="stop-search"
          type="search"
          inputMode="search"
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder="Search a stop or route — Central Ferry, HKUST, 5C"
          role="combobox"
          aria-expanded={open}
          aria-controls="search-results"
          aria-autocomplete="list"
          aria-activedescendant={open && items.length > 0 ? `search-item-${active}` : undefined}
          onChange={(e) => {
            onQueryChange(e.target.value);
            onOpenChange(true);
          }}
          onFocus={() => {
            if (hasQuery) onOpenChange(true);
          }}
          onKeyDown={onKeyDown}
          className={`h-11 w-full rounded-xl border bg-raised pl-9 pr-10 text-[15px] text-text placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-accent/25 ${
            open ? "border-accent/40 focus:border-accent" : "border-border focus:border-accent"
          }`}
        />
      </div>
      {query ? (
        <button
          type="button"
          onClick={() => {
            onQueryChange("");
            onOpenChange(false);
          }}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:bg-sunken hover:text-text"
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M6 6l8 8M14 6l-8 8" />
          </svg>
        </button>
      ) : null}

      {/* A faint scrim is what makes the panel read as a layer instead of a wider card. */}
      {open && (
        <div
          aria-hidden="true"
          onClick={() => onOpenChange(false)}
          className="scrim fixed inset-0 z-20"
        />
      )}

      {open && (
        <div
          id="search-results"
          role="listbox"
          aria-label="Search results"
          className="dropdown-shadow absolute inset-x-0 top-full z-30 mt-2 max-h-[26rem] overflow-y-auto overscroll-contain rounded-xl border border-border bg-raised"
        >
          {error ? (
            <LoadErrorCard error={error} onRetry={onRetry} onClearCache={onClearCache} />
          ) : !ready ? (
            <SkeletonRows rows={3} />
          ) : items.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted">
              Nothing matches “{query.trim()}”. Try fewer letters — punctuation and spacing are
              ignored, and “hkust” finds “H.K.U.S.T.”
            </p>
          ) : (
            <>
              {codeMatches.length > 0 && <GroupLabel>Routes</GroupLabel>}
              {codeMatches.map((hit, i) => (
                <RouteRow
                  key={entryKey(hit.entry)}
                  entry={hit.entry}
                  siblings={codeMatches.map((m) => m.entry)}
                  active={active === i}
                  index={i}
                  onHover={() => setActive(i)}
                  onSelect={() => choose(i)}
                />
              ))}

              {busHits.length > 0 && <GroupLabel>Bus stops</GroupLabel>}
              {busHits.map((hit, i) => {
                const index = busOffset + i;
                return (
                  <StopRow
                    key={hit.cluster.id}
                    cluster={hit.cluster}
                    ambiguous={ambiguous.has(stopNameBase(hit.cluster.name))}
                    active={active === index}
                    index={index}
                    onHover={() => setActive(index)}
                    onSelect={() => choose(index)}
                  />
                );
              })}

              {minibusHits.length > 0 && <GroupLabel>Minibus stops</GroupLabel>}
              {minibusHits.map((hit, i) => {
                const index = minibusOffset + i;
                return (
                  <StopRow
                    key={hit.cluster.id}
                    cluster={hit.cluster}
                    ambiguous={ambiguous.has(stopNameBase(hit.cluster.name))}
                    active={active === index}
                    index={index}
                    onHover={() => setActive(index)}
                    onSelect={() => choose(index)}
                  />
                );
              })}

              {nameMatches.length > 0 && <GroupLabel>Routes going there</GroupLabel>}
              {nameMatches.map((hit, i) => {
                const index = nameOffset + i;
                return (
                  <RouteRow
                    key={`name:${entryKey(hit.entry)}`}
                    entry={hit.entry}
                    siblings={nameMatches.map((m) => m.entry)}
                    active={active === index}
                    index={index}
                    onHover={() => setActive(index)}
                    onSelect={() => choose(index)}
                  />
                );
              })}

              <p className="border-t border-border px-4 py-2 text-[11px] text-faint">
                ↑ ↓ to choose · Enter to open · Esc to close
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-b border-border bg-sunken px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
      {children}
    </p>
  );
}

function RouteRow({
  entry,
  siblings,
  active,
  index,
  onHover,
  onSelect,
}: {
  entry: RouteEntry;
  /** Every entry of this number in the list, so a variant can name what it changes. */
  siblings: RouteEntry[];
  active: boolean;
  index: number;
  onHover: () => void;
  onSelect: () => void;
}) {
  return (
    <div
      id={`search-item-${index}`}
      role="option"
      aria-selected={active}
      tabIndex={-1}
      onMouseEnter={onHover}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onSelect}
      className={`flex cursor-pointer items-center gap-3 border-b border-border px-4 py-2.5 ${
        active ? "bg-accent-soft" : ""
      }`}
    >
      <RouteBadge label={entryCode(entry)} operator={entry.operator} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">
          <span className="min-w-0 truncate">
            {displayName(entry.destination.en || entry.destination.tc) || "—"}
          </span>
        </p>
        {/*
          A minibus row is labelled where it starts as well as where it ends. Numbers are
          shared — two different operators run a 69X to Cyberport, one of them via Wah Fu
          Estate — so the destination alone can appear twice and the origin is the only
          thing telling the two journeys apart.
        */}
        <p className="mt-0.5 line-clamp-2 text-[11px] text-faint">
          {entry.operator === "GMB"
            ? [
                "Minibus",
                // Every minibus entry says which service it is: the operator's own word for a
                // variant ("Busy Hour"), or "Normal" — 54's busy-hour and night services end
                // at the same place as its ordinary one, so silence cannot mean "normal".
                entry.description && (entry.description.en || entry.description.tc)
                  ? displayName(entry.description.en || entry.description.tc)
                  : "Normal",
                `from ${displayName(entry.origin.en || entry.origin.tc) || "—"}`,
              ]
                .filter(Boolean)
                .join(" · ")
            : [
                OPERATOR_NAME[entry.operator],
                directionLabel(entry),
                // Citybus has no service types, so the operator's own words for when the
                // pattern runs belong on the row a rider is choosing between, not only on the
                // screen behind it. Which pattern it is — "Alternate 1" — is the violet tag
                // below, the same one KMB's special trips carry, so it is not repeated here.
                entry.operator === "CTB" ? entry.patterns?.[0]?.note : null,
              ]
                .filter(Boolean)
                .join(" · ")}
          {/* The label sits under the name, not beside it: at 390 px a pill on the title
              line is what pushes "Kai Tak Cruise Terminal" into "Kai Tak Cruis…", and the
              destination is the one thing a rider is reading the row for. */}
          {isSpecialVariant(entry) && (
            <span className="ml-1.5 inline-block align-middle">
              <SpecialTag text={variantLabel(entry, siblings)} />
            </span>
          )}
        </p>
      </div>
      <Arrow />
    </div>
  );
}

function StopRow({
  cluster,
  ambiguous,
  active,
  index,
  onHover,
  onSelect,
}: {
  cluster: StopCluster;
  ambiguous: boolean;
  active: boolean;
  index: number;
  onHover: () => void;
  onSelect: () => void;
}) {
  return (
    <div
      id={`search-item-${index}`}
      role="option"
      aria-selected={active}
      tabIndex={-1}
      onMouseEnter={onHover}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onSelect}
      className={`flex cursor-pointer items-center gap-3 border-b border-border px-4 py-2.5 ${
        active ? "bg-accent-soft" : ""
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold leading-tight">
          {clusterTitle(cluster, ambiguous)}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {cluster.operators.map((op) => (
            <OperatorBadge key={op} operator={op} compact />
          ))}
          <span className="num text-[11px] text-faint">{distanceLabel(cluster.distanceM)}</span>
        </div>
      </div>
      <Arrow />
    </div>
  );
}

function Arrow() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="h-4 w-4 shrink-0 text-faint"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.5 4.5 13 10l-5.5 5.5" />
    </svg>
  );
}
