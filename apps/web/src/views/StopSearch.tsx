import { useEffect, useMemo, useRef, useState } from "react";
import {
  codeMatchList,
  entryKey,
  isSpecialVariant,
  patternNote,
  stopDisplayOperators,
  stopKind,
  stopNameBase,
  type GmbRegion,
  type RouteEntry,
  type RouteSearchHit,
  type StopCluster,
  type StopSearchHit,
} from "@hkbus/core";
import { LoadErrorCard, SkeletonRows } from "../components.js";
import { pickName, useLanguage, useT } from "../i18n.js";
import {
  clusterTitle,
  directionLabel,
  displayName,
  distanceLabel,
  entryCode,
  duplicatedNames,
  MarkPills,
  OperatorBadge,
  operatorNames,
  regionName,
  RouteBadge,
  plateOperator,
} from "../ui.js";
import { entryMarks } from "../lineLabels.js";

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
  regionOf,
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
  /**
   * The published region of a minibus route, when the catalogue knows it. A search result is
   * the one list where all three operators sit together, so "Minibus" alone left a rider
   * unable to tell which of the three "69"s the row was.
   */
  regionOf: (entry: RouteEntry) => GmbRegion | null;
}) {
  const t = useT();
  const hasQuery = query.trim().length > 0;
  const open = openRequested && hasQuery;

  /**
   * A code match and a "goes there" match are different answers: typing "5C" asks for
   * that bus, typing "tsim sha tsui" asks for a place. Code matches sit above the stops,
   * terminus matches below them, so neither buries the other.
   */
  const codeMatches = useMemo(
    // The rule lives in `@hkbus/core` so it can be tested as a rule: the number typed keeps the
    // head of the list, its neighbours (970X for 970) are never crowded out, and no number
    // matching whole is not a reason to show one row.
    () => codeMatchList(routeHits, query, { max: 12, neighbours: 3 }),
    [routeHits, query],
  );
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
   * The highlighted row has to exist.
   *
   * The list shrinks under the cursor — the catalogue finishes loading, a GPS fix re-ranks the
   * stops, a query narrows — and an index left past the end points `aria-activedescendant` at
   * an element that is not rendered and makes Enter do nothing at all. Clamped on read rather
   * than corrected in an effect, so the wrong index is never painted for a frame.
   */
  const current = items.length === 0 ? 0 : Math.min(active, items.length - 1);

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
      choose(current);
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
    // `z-30` keeps the field and its panel above the page: the results sit over the nearby
    // stops, which stay legible instead of being dimmed behind a scrim. Tapping outside still
    // closes the panel — the document-level pointer handler below does that — so nothing was
    // lost when the darkening went.
    <div className="relative z-30" ref={boxRef} role="search">
      <label htmlFor="stop-search" className="sr-only">
        {t("search.label")}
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
          placeholder={t("search.placeholder")}
          role="combobox"
          aria-expanded={open}
          aria-controls="search-results"
          aria-autocomplete="list"
          aria-activedescendant={open && items.length > 0 ? `search-item-${current}` : undefined}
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
          aria-label={t("search.clear")}
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:bg-sunken hover:text-text"
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M6 6l8 8M14 6l-8 8" />
          </svg>
        </button>
      ) : null}

      {open && (
        <div
          id="search-results"
          role="listbox"
          aria-label={t("search.results")}
          className="dropdown-shadow absolute inset-x-0 top-full z-30 mt-2 max-h-[26rem] overflow-y-auto overscroll-contain rounded-xl border border-border bg-raised"
        >
          {error ? (
            <LoadErrorCard error={error} onRetry={onRetry} onClearCache={onClearCache} />
          ) : !ready ? (
            <SkeletonRows rows={3} />
          ) : items.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted">
              {t("search.none", { query: query.trim() })}
            </p>
          ) : (
            <>
              {codeMatches.length > 0 && <GroupLabel>{t("search.routes")}</GroupLabel>}
              {codeMatches.map((hit, i) => (
                <RouteRow
                  key={entryKey(hit.entry)}
                  entry={hit.entry}
                  siblings={codeMatches.map((m) => m.entry)}
                  operators={hit.operators}
                  regionOf={regionOf}
                  active={current === i}
                  index={i}
                  onHover={() => setActive(i)}
                  onSelect={() => choose(i)}
                />
              ))}

              {busHits.length > 0 && <GroupLabel>{t("search.busStops")}</GroupLabel>}
              {busHits.map((hit, i) => {
                const index = busOffset + i;
                return (
                  <StopRow
                    key={hit.cluster.id}
                    cluster={hit.cluster}
                    ambiguous={ambiguous.has(stopNameBase(hit.cluster.name))}
                    active={current === index}
                    index={index}
                    onHover={() => setActive(index)}
                    onSelect={() => choose(index)}
                  />
                );
              })}

              {minibusHits.length > 0 && <GroupLabel>{t("search.minibusStops")}</GroupLabel>}
              {minibusHits.map((hit, i) => {
                const index = minibusOffset + i;
                return (
                  <StopRow
                    key={hit.cluster.id}
                    cluster={hit.cluster}
                    ambiguous={ambiguous.has(stopNameBase(hit.cluster.name))}
                    active={current === index}
                    index={index}
                    onHover={() => setActive(index)}
                    onSelect={() => choose(index)}
                  />
                );
              })}

              {nameMatches.length > 0 && <GroupLabel>{t("search.viaStops")}</GroupLabel>}
              {nameMatches.map((hit, i) => {
                const index = nameOffset + i;
                return (
                  <RouteRow
                    key={`name:${entryKey(hit.entry)}`}
                    entry={hit.entry}
                    siblings={nameMatches.map((m) => m.entry)}
                    operators={hit.operators}
                    regionOf={regionOf}
                    active={current === index}
                    index={index}
                    onHover={() => setActive(index)}
                    onSelect={() => choose(index)}
                  />
                );
              })}

              <p className="border-t border-border px-4 py-2 text-[11px] text-faint">
                {t("search.keys")}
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
  operators,
  regionOf,
  active,
  index,
  onHover,
  onSelect,
}: {
  entry: RouteEntry;
  /** Every entry of this number in the list, so a variant can name what it changes. */
  siblings: RouteEntry[];
  /** Every company that runs this journey: a cross-harbour number is one row, two names. */
  operators: readonly RouteEntry["operator"][];
  regionOf: (entry: RouteEntry) => GmbRegion | null;
  active: boolean;
  index: number;
  onHover: () => void;
  onSelect: () => void;
}) {
  const { lang } = useLanguage();
  const t = useT();
  /*
   * The row's words, once. The option's accessible name is these same fragments joined — the
   * combobox reads them out in one breath — and the pill below is part of what the row says, so
   * an aria-label built from anything else would be a second description of the row that drifts.
   */
  const subtitle = (
    entry.operator === "GMB"
      ? [
          regionName(regionOf(entry), lang) ?? t("search.minibus"),
          // Only a run the operator named gets words here ("Busy Hour", "Overnight
          // service"). The ordinary minibus is the row with no such words, not a row
          // labelled "Normal": naming the unremarkable journey is the tag this app
          // removed, and a second word for it would put the tag back.
          entry.description && (entry.description.en || entry.description.tc)
            ? displayName(pickName(entry.description, lang))
            : null,
          t("search.from", { origin: displayName(pickName(entry.origin, lang)) }),
        ]
      : [
          operatorNames(operators, false, lang, entry.code),
          directionLabel(entry, lang),
          // Citybus has no service types, so the operator's own words for this journey
          // belong on the row a rider is choosing between, not only on the screen behind
          // it. Its name for the journey comes first — 「經鶴咀班次」 — because that is
          // what the timetable prints; the pattern remark ("Mon–Fri only, morning peak
          // only") is the fallback for a number whose journey the operator never named.
          entry.operator === "NLB"
            ? entry.description && displayName(pickName(entry.description, lang))
            : entry.operator === "CTB"
              ? (entry.description && displayName(pickName(entry.description, lang))) ||
                patternNote(entry.patterns?.[0], lang)
              : null,
        ]
  )
    .filter(Boolean)
    .join(" · ");
  // The tag is drawn only where the subtitle has not already named the journey; a name saying
  // the same thing twice is one name too many at 390 px.
  const tags =
    isSpecialVariant(entry) && !(entry.description && pickName(entry.description, lang))
      ? entryMarks(entry, siblings, lang)
      : [];
  const label = [displayName(pickName(entry.destination, lang)), subtitle, ...tags.map((mark) => mark.text)]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      id={`search-item-${index}`}
      role="option"
      aria-label={label}
      aria-selected={active}
      tabIndex={-1}
      onMouseEnter={onHover}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onSelect}
      className={`flex cursor-pointer items-center gap-3 border-b border-border px-4 py-2.5 ${
        active ? "bg-accent-soft" : ""
      }`}
    >
      <RouteBadge
        label={entryCode(entry)}
        operator={plateOperator(entry.operator, operators)}
        operators={operators}
      />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">
          <span className="min-w-0 truncate">
            {displayName(pickName(entry.destination, lang))}
          </span>
        </p>
        {/*
          A minibus row is labelled where it starts as well as where it ends. Numbers are
          shared — two different operators run a 69X to Cyberport, one of them via Wah Fu
          Estate — so the destination alone can appear twice and the origin is the only
          thing telling the two journeys apart.
        */}
        {/* The label sits under the name, not beside it: at 390 px a pill on the title
            line is what pushes "Kai Tak Cruise Terminal" into "Kai Tak Cruis…", and the
            destination is the one thing a rider is reading the row for. */}
        <p className="mt-0.5 line-clamp-2 text-[11px] text-faint">
          {subtitle}
          {/*
            The violet tag says *that* this is not the plain all-day run. When the operator has
            named the journey, the name already says so — and on a 390 px row "經鶴咀班次" plus
            "Alternate 1" is one label too many, while a row the operator never named still
            needs the tag to be tellable from the ordinary one.
          */}
          {tags.length > 0 && (
            <span className="ml-1.5 inline-block align-middle">
              <MarkPills marks={tags} compact />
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
  const { lang } = useLanguage();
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
          {clusterTitle(cluster, ambiguous, lang)}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {stopDisplayOperators(cluster).map((op) => (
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
