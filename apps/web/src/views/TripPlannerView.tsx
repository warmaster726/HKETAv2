/**
 * Plan a trip: one origin and one destination, bus, minibus and MTR journeys between them, and a
 * ranking the rider chooses. Everything the search depends on is explained on the screen, because
 * the times are estimates and the minibus coverage is partial.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  MESSAGES,
  PLAN_RANKINGS,
  TRANSFER_WALK_M,
  TRANSPORT_KEYS,
  searchStops,
  type JourneyLeg,
  type PlanMode,
  type PlanPattern,
  type PlanPoint,
  type FareCaveat,
  type Operator,
  type PlanRanking,
  type PlannedJourney,
  type RouteEntry,
  type TransportKey,
} from "@hkbus/core";
import { BackBar } from "../components.js";
import { loadRailStationIndex } from "../data/rail.js";
import type { RailStationIndex } from "../data/railTypes.js";
import {
  planTrip,
  rankPlan,
  type PlanProgress,
  type PlanTiming,
  type TripPlan,
} from "../data/planner.js";
import { clockAt, clockOffset, hongKongMinutesOfDay } from "../data/planner-time.js";
import type { StopIndex } from "../data/stopIndex.js";
import type { MessageKey } from "../i18n.js";
import { pickName, useLanguage, useT } from "../i18n.js";
import { MTR_LINE_PRESENTATION } from "../railLines.js";
import { money, RouteBadge, stopLabel } from "../ui.js";

interface Place {
  label: string;
  point: PlanPoint;
}

export interface TripPlannerViewProps {
  index: StopIndex;
  routes: readonly RouteEntry[];
  position: { lat: number; lng: number; label: string; source: "gps" | "default" };
  backLabel: string;
  onBack: () => void;
}

const TRANSPORT_LABEL_KEYS: Record<TransportKey, MessageKey> = {
  mtr: "planner.transport.mtr",
  minibus: "planner.transport.minibus",
  kmb: "planner.transport.kmb",
  ctb: "planner.transport.ctb",
  nlb: "planner.transport.nlb",
};

const TIME_MODES = ["now", "depart", "arrive"] as const;
type TimeMode = (typeof TIME_MODES)[number];
const TIME_LABEL_KEYS: Record<TimeMode, MessageKey> = {
  now: "planner.time.now",
  depart: "planner.time.depart",
  arrive: "planner.time.arrive",
};

const RANKING_KEYS: Record<PlanRanking, MessageKey> = {
  balanced: "planner.rank.balanced",
  fastest: "planner.rank.fastest",
  cheapest: "planner.rank.cheapest",
  "fewest-transfers": "planner.rank.transfers",
  "least-walk": "planner.rank.walk",
};

export function TripPlannerView({
  index,
  routes,
  position,
  backLabel,
  onBack,
}: TripPlannerViewProps) {
  const t = useT();

  const railQuery = useQuery({
    queryKey: ["rail-index"],
    queryFn: ({ signal }) => loadRailStationIndex(signal),
    staleTime: 12 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
  const rail: RailStationIndex | undefined = railQuery.data;

  const here: Place = useMemo(
    () => ({
      label:
        position.source === "gps"
          ? t("planner.myLocation")
          : Object.prototype.hasOwnProperty.call(MESSAGES, position.label)
            ? t(position.label as MessageKey)
            : position.label,
      point: { lat: position.lat, lng: position.lng },
    }),
    // The starting point is fixed once chosen; GPS drift should not re-run a search the rider is reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const origin = from ?? here;
  const [ranking, setRanking] = useState<PlanRanking>("balanced");
  const [timeMode, setTimeMode] = useState<TimeMode>("now");
  const [clock, setClock] = useState("");
  // Kept as a string so the filter is a stable value to compare and to depend on.
  const [transportKey, setTransportKey] = useState<string>(TRANSPORT_KEYS.join(","));
  const transport = useMemo(
    () =>
      new Set<TransportKey>(
        transportKey
          .split(",")
          .filter((key): key is TransportKey =>
            (TRANSPORT_KEYS as readonly string[]).includes(key),
          ),
      ),
    [transportKey],
  );
  const timing = useMemo((): {
    timing?: PlanTiming;
    error?: "invalid";
    earlier?: boolean;
  } => {
    if (timeMode === "now") return { timing: { kind: "now" } };
    const result = clockOffset(clock, Date.now());
    if (!result.ok) return { error: result.reason };
    return {
      timing: {
        kind: timeMode === "depart" ? "depart" : "arrive",
        offsetMin: result.offsetMin,
      },
      earlier: result.offsetMin > 1440 - hongKongMinutesOfDay(Date.now()),
    };
  }, [timeMode, clock]);
  const timingKey = timing.timing
    ? `${timing.timing.kind}:${timing.timing.kind === "now" ? 0 : timing.timing.offsetMin}`
    : "invalid";
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [plan, setPlan] = useState<TripPlan | null>(null);
  const [progress, setProgress] = useState<PlanProgress>({ done: 0, total: 0 });
  const [attempt, setAttempt] = useState(0);

  const originKey = `${origin.point.lat},${origin.point.lng}`;
  const destinationKey = to ? `${to.point.lat},${to.point.lng}` : "";

  useEffect(() => {
    if (!to || !rail || !timing.timing) {
      setStatus("idle");
      setPlan(null);
      return;
    }
    const controller = new AbortController();
    setStatus("loading");
    setPlan(null);
    planTrip({
      origin: origin.point,
      destination: to.point,
      index,
      routes,
      rail,
      timing: timing.timing,
      transport,
      signal: controller.signal,
      onProgress: (next) => {
        if (!controller.signal.aborted) setProgress(next);
      },
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        setPlan(result);
        setStatus("done");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
    return () => controller.abort();
    // `origin` is keyed by its coordinates; the rest are stable inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originKey, destinationKey, rail, index, routes, attempt, timingKey, transport]);

  const toggleTransport = (key: TransportKey) => {
    const next = new Set(transport);
    if (next.has(key)) {
      // At least one means of transport stays on; the planner needs something to ride.
      if (next.size === 1) return;
      next.delete(key);
    } else {
      next.add(key);
    }
    setTransportKey(TRANSPORT_KEYS.filter((option) => next.has(option)).join(","));
  };

  const chooseTimeMode = (mode: TimeMode) => {
    setTimeMode(mode);
    // A sensible first suggestion, so the rider only has to adjust it.
    if (mode !== "now" && clock === "") setClock(clockAt(30, Date.now()));
  };

  const dayOffset =
    timing.timing && timing.timing.kind !== "now"
      ? Math.floor((hongKongMinutesOfDay(Date.now()) + timing.timing.offsetMin) / 1440)
      : 0;

  const ranked = useMemo(() => (plan ? rankPlan(plan, ranking) : []), [plan, ranking]);

  // Swapping keeps the rider's own "from" when they have not picked one: the fixed starting
  // point returns to "from" instead of being copied into "to" as a listed destination.
  const swap = () => {
    const nextTo = origin;
    setFrom(to);
    setTo(nextTo);
  };

  return (
    <section aria-labelledby="planner-title" className="flex flex-col gap-5">
      <BackBar label={backLabel} onBack={onBack} />
      <div className="px-1">
        <h2 id="planner-title" className="text-xl font-semibold tracking-tight">
          {t("planner.title")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("planner.intro")}</p>
      </div>

      <div className="flex flex-col gap-4">
        {/* Step 1: where. A start dot and destination pin on a connecting rail make the two
            fields read as one route, the way a navigation map does. */}
        <div className="rounded-2xl border border-border bg-raised p-4">
          <p className="mb-3 text-[12px] font-semibold uppercase tracking-[0.12em] text-faint">
            {t("planner.stepPlaces")}
          </p>
          <div className="relative grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5 gap-y-1">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-7 left-[9px] top-7 w-0.5 rounded-full bg-border-strong"
            />
            <span
              aria-hidden="true"
              className="relative z-10 mt-6 h-5 w-5 rounded-full border-[4px] border-live bg-raised shadow-card"
            />
            <PlaceField
              id="planner-from"
              label={t("planner.from")}
              value={origin}
              index={index}
              rail={rail}
              centre={origin.point}
              offerHere={here}
              onChoose={setFrom}
              onClear={() => setFrom(null)}
            />
            <div />
            <div className="relative flex justify-end">
              <button
                type="button"
                onClick={swap}
                title={t("planner.swap")}
                aria-label={t("planner.swap")}
                className="relative -my-0.5 flex h-8 items-center gap-1.5 rounded-full border border-border bg-raised px-3 text-[12px] font-medium text-accent shadow-card transition-colors hover:bg-accent-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span aria-hidden="true">⇅</span>
                <span>{t("planner.swap")}</span>
              </button>
            </div>
            <span
              aria-hidden="true"
              className="relative z-10 mt-6 flex h-5 w-5 items-center justify-center rounded-[6px] bg-accent shadow-card"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-accent-contrast" />
            </span>
            <PlaceField
              id="planner-to"
              label={t("planner.to")}
              value={to}
              index={index}
              rail={rail}
              centre={origin.point}
              offerHere={null}
              onChoose={setTo}
              onClear={() => setTo(null)}
            />
          </div>
        </div>

        {/* Step 2: the three choices that shape the search, grouped in one card. */}
        <div className="flex flex-col gap-5 rounded-2xl border border-border bg-raised p-4">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-faint">
            {t("planner.stepOptions")}
          </p>

          <div className="flex flex-col gap-2">
            <p
              id="planner-time-label"
              className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted"
            >
              {t("planner.time.label")}
            </p>
            <div
              role="group"
              aria-labelledby="planner-time-label"
              className="flex flex-wrap items-center gap-2"
            >
              {TIME_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={timeMode === mode}
                  onClick={() => chooseTimeMode(mode)}
                  className={chipClass(timeMode === mode)}
                >
                  {t(TIME_LABEL_KEYS[mode])}
                </button>
              ))}
            </div>
            {timeMode !== "now" && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-sunken px-3 py-2">
                <label htmlFor="planner-clock" className="text-[13px] font-medium text-text">
                  {t(TIME_LABEL_KEYS[timeMode])}
                </label>
                <input
                  id="planner-clock"
                  type="time"
                  aria-label={t("planner.time.picker")}
                  value={clock}
                  onChange={(event) => setClock(event.target.value)}
                  className="num h-9 rounded-lg border border-border-strong bg-raised px-2.5 text-[15px] font-semibold text-text focus:outline-none focus:ring-2 focus:ring-accent/25"
                />
                <span className="text-[12px] text-faint">{t("planner.time.picker")}</span>
                {dayOffset > 0 && (
                  <span className="rounded-md bg-warn-soft px-2 py-0.5 text-[12px] font-medium text-warn">
                    +{dayOffset}d
                  </span>
                )}
              </div>
            )}
            {timing.earlier && !timing.error && (
              <p className="text-[12px] leading-snug text-muted">{t("planner.time.tomorrow")}</p>
            )}
            {timing.error && (
              <p className="text-[12px] leading-snug text-warn">{t("planner.time.invalid")}</p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <p
              id="planner-rank-label"
              className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted"
            >
              {t("planner.rank")}
            </p>
            <div role="group" aria-labelledby="planner-rank-label" className="flex flex-wrap gap-2">
              {PLAN_RANKINGS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={ranking === option}
                  onClick={() => setRanking(option)}
                  className={chipClass(ranking === option)}
                >
                  {t(RANKING_KEYS[option])}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <p
              id="planner-transport-label"
              className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted"
            >
              {t("planner.transport.label")}
            </p>
            <div
              role="group"
              aria-labelledby="planner-transport-label"
              className="flex flex-wrap gap-2"
            >
              {TRANSPORT_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={transport.has(key)}
                  onClick={() => toggleTransport(key)}
                  className={chipClass(transport.has(key))}
                >
                  {t(TRANSPORT_LABEL_KEYS[key])}
                </button>
              ))}
            </div>
            {transport.size === 1 && (
              <p className="text-[12px] text-faint">{t("planner.transport.keepOne")}</p>
            )}
          </div>
        </div>
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {!to && (
          <div className="rounded-2xl border border-border bg-raised p-4">
            <p className="text-sm text-muted">{t("planner.pickBoth")}</p>
          </div>
        )}
        {to && status === "loading" && (
          <div className="rounded-2xl border border-border bg-raised p-4" role="status">
            <p className="text-sm font-medium text-text">{t("planner.searching")}</p>
            {progress.total > 0 && (
              <>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sunken">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-200"
                    style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                  />
                </div>
                <p className="num mt-2 text-[12px] text-muted">
                  {t("planner.progress", { done: progress.done, total: progress.total })}
                </p>
              </>
            )}
          </div>
        )}
        {to && status === "error" && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-raised p-4">
            <p className="text-sm text-muted">{t("planner.error")}</p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="rounded-xl px-3 py-1.5 text-[13px] font-semibold text-accent hover:bg-sunken"
            >
              {t("planner.retry")}
            </button>
          </div>
        )}
        {to && status === "done" && plan && (
          <section aria-labelledby="planner-results-label" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3 px-1">
              <h3
                id="planner-results-label"
                className="text-[12px] font-semibold uppercase tracking-[0.12em] text-faint"
              >
                {t("planner.results")}
              </h3>
              <span className="num text-[12px] text-muted">
                {t("planner.resultsCount", { n: ranked.length })}
              </span>
            </div>
            <TransferWidenedNotice transferWalkM={plan.transferWalkM} />
            {ranked.length === 0 ? (
              <div className="rounded-2xl border border-border bg-raised p-4">
                <p className="text-sm text-muted">{t("planner.none")}</p>
              </div>
            ) : (
              <ol className="flex flex-col gap-3" aria-label={t("planner.results")}>
                {ranked.map((journey, i) => (
                  <li key={`${journey.id}-${i}`}>
                    <JourneyCard journey={journey} plan={plan} suggested={i === 0} />
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>

      {to && status === "done" && plan && (
        <details className="rounded-2xl border border-border bg-sunken px-4 py-3 text-[12px] leading-relaxed text-muted">
          <summary className="cursor-pointer text-[12px] font-semibold uppercase tracking-[0.08em] text-muted hover:text-text">
            {t("planner.about")}
          </summary>
          <div className="mt-3">
            <p>{t("planner.notice")}</p>
            <p className="mt-2">{t("planner.limits")}</p>
            <p className="mt-2">{t("planner.timetable")}</p>
            <p className="mt-2">
              {t("planner.coverage", { checked: plan.routesChecked, failed: plan.routesFailed })}
            </p>
            <p className="mt-2">
              {plan.liveChecked === 0
                ? t("planner.liveNone")
                : t("planner.liveCoverage", {
                    checked: plan.liveChecked,
                    failed: plan.liveFailed,
                  })}
            </p>
          </div>
        </details>
      )}
    </section>
  );
}

function PlaceField({
  id,
  label,
  value,
  index,
  rail,
  centre,
  offerHere,
  onChoose,
  onClear,
}: {
  id: string;
  label: string;
  value: Place | null;
  index: StopIndex;
  rail: RailStationIndex | undefined;
  centre: PlanPoint;
  offerHere: Place | null;
  onChoose: (place: Place) => void;
  onClear?: () => void;
}) {
  const t = useT();
  const { lang } = useLanguage();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Focusing a chosen place clears the visible text so the rider can type a new search, while
  // the old selection stays active until a suggestion is picked or the field is cleared.
  const display = editing ? text : (value?.label ?? text);

  const suggestions = useMemo((): Place[] => {
    const query = (editing ? text : "").trim();
    const out: Place[] = [];
    if (query.length === 0) {
      if (offerHere) out.push(offerHere);
      return out;
    }
    if (rail) {
      const lower = query.toLowerCase();
      for (const station of rail.mtrStations) {
        const names = [station.name.en, station.name.tc];
        if (!names.some((name) => name.toLowerCase().includes(lower))) continue;
        out.push({
          label: `${pickName(station.name, lang)} · ${t("planner.station")}`,
          point: { lat: station.lat, lng: station.lng },
        });
        if (out.length >= 4) break;
      }
    }
    for (const hit of searchStops(index.stops, query, centre, 6)) {
      out.push({
        label: stopLabel(hit.cluster.name, { lang }),
        point: { lat: hit.cluster.lat, lng: hit.cluster.lng },
      });
    }
    return out.slice(0, 8);
  }, [text, editing, index, rail, centre, lang, offerHere, t]);

  const listId = `${id}-suggestions`;
  return (
    <div className="relative flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-[12px] font-semibold uppercase tracking-[0.12em] text-faint"
      >
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="search"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          value={display}
          title={value && !editing ? `${t("planner.selected")}: ${value.label}` : undefined}
          placeholder={t("planner.placeholder")}
          aria-activedescendant={
            open && active >= 0 && active < suggestions.length ? `${listId}-${active}` : undefined
          }
          onFocus={() => {
            setEditing(true);
            setText("");
            setActive(-1);
            setOpen(true);
          }}
          onBlur={() =>
            window.setTimeout(() => {
              setOpen(false);
              setEditing(false);
            }, 150)
          }
          onChange={(event) => {
            setEditing(true);
            setText(event.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              if (suggestions.length === 0) return;
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setOpen(true);
              setActive((i) => (i + step + suggestions.length) % suggestions.length);
              return;
            }
            if (event.key === "Enter" && open && active >= 0 && suggestions[active]) {
              event.preventDefault();
              onChoose(suggestions[active]!);
              setText("");
              setEditing(false);
              setActive(-1);
              setOpen(false);
              return;
            }
            if (event.key === "Escape") {
              setOpen(false);
              setEditing(false);
              setActive(-1);
            }
          }}
          className="search-field h-12 w-full rounded-2xl border bg-raised pl-4 pr-10 text-base text-text placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/25"
        />
        {display && (
          <button
            type="button"
            aria-label={t("planner.clear")}
            title={t("planner.clear")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setText("");
              setEditing(false);
              setActive(-1);
              setOpen(false);
              if (onClear) onClear();
            }}
            className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[17px] leading-none text-muted transition-colors hover:bg-sunken hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            ×
          </button>
        )}
      </div>
      {open && suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="dropdown-shadow absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-raised"
        >
          {suggestions.map((place, i) => (
            <li
              key={`${place.label}-${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
            >
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => {
                  onChoose(place);
                  setText("");
                  setEditing(false);
                  setActive(-1);
                  setOpen(false);
                }}
                className={`block w-full px-4 py-3 text-left text-[14px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                  i === active ? "bg-sunken" : "hover:bg-sunken"
                }`}
              >
                {place.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The shared look of a choice chip, selected or not. */
function chipClass(selected: boolean): string {
  return `min-h-9 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
    selected
      ? "border-accent bg-accent-soft text-accent"
      : "border-border bg-raised text-muted hover:bg-sunken hover:text-text"
  }`;
}

/**
 * A ride's route badge. Bus and minibus routes use the operator's own badge; an MTR line uses
 * the rail screen's line colour and name, so the same line reads the same on both screens.
 */
function RideBadge({ pattern }: { pattern: PlanPattern }) {
  const t = useT();
  if (pattern.mode !== "mtr") {
    return <RouteBadge label={pattern.label} operator={pattern.operator as Operator} />;
  }
  const line = MTR_LINE_PRESENTATION[pattern.label];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-sunken px-2 py-1 text-[13px] font-semibold">
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: line?.color ?? "var(--color-faint, #888)" }}
      />
      {line ? t(line.message) : t("rail.lineUnknown", { code: pattern.label })}
    </span>
  );
}

/** The message for each reason a fare is not fully priced. Typed, so no key is built from text. */
const CAVEAT_KEY: Record<FareCaveat, MessageKey> = {
  adultFullFare: "planner.caveat.adultFullFare",
  minibusSectionFares: "planner.caveat.minibusSectionFares",
  franchisedInterchange: "planner.caveat.franchisedInterchange",
  busTransfer: "planner.caveat.busTransfer",
};

/** The name of each mode in the "not checked" note, as a rider would say it. */
const SERVICE_MODE_KEY: Record<PlanMode, MessageKey> = {
  mtr: "planner.transport.mtr",
  bus: "planner.transport.bus",
  minibus: "planner.transport.minibus",
};

export function FareBreakdown({ journey }: { journey: PlannedJourney }) {
  const t = useT();
  const { lang } = useLanguage();
  if (journey.rides === 0) return null;
  return (
    <div className="text-[13px] text-muted">
      <p>
        <span className="font-medium text-text">{t("planner.fareTotal")}: </span>
        {journey.fareHkd === null ? t("planner.fareUnknown") : money(journey.fareHkd)}
        {journey.discountHkd > 0 && (
          <span> · {t("planner.fareDiscount", { amount: money(journey.discountHkd) })}</span>
        )}
      </p>
      {journey.fareParts.length > 1 && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {journey.fareParts.map((part, i) => (
            <li key={i}>
              {part.label}: {part.fareHkd === null ? t("planner.fareUnknown") : money(part.fareHkd)}
              {part.discountHkd > 0 && ` (−${money(part.discountHkd)})`}
            </li>
          ))}
        </ul>
      )}
      {journey.serviceUnchecked.length > 0 && (
        <p className="text-[12px] leading-snug text-muted">
          {t("planner.serviceUnchecked", {
            modes: journey.serviceUnchecked
              .map((mode) => t(SERVICE_MODE_KEY[mode]))
              .join(lang === "tc" ? "、" : ", "),
          })}
        </p>
      )}
      {journey.fareCaveats.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-[12px] leading-snug">
          {journey.fareCaveats.map((caveat) => (
            <li key={caveat}>{t(CAVEAT_KEY[caveat])}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Shown when no route connected at the normal walking radius and the search widened it. */
export function TransferWidenedNotice({ transferWalkM }: { transferWalkM: number }) {
  const t = useT();
  if (transferWalkM <= TRANSFER_WALK_M) return null;
  return (
    <div className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn-soft px-3 py-2 text-[12px] leading-snug text-warn">
      <span aria-hidden="true" className="font-semibold">
        ↗
      </span>
      <p>{t("planner.transferWidened", { base: TRANSFER_WALK_M, m: transferWalkM })}</p>
    </div>
  );
}

/** A continuous left rail beside one leg: solid in the vehicle's colour, dashed when walking. */
function LegMarker({ leg }: { leg: JourneyLeg }) {
  if (leg.kind === "ride") {
    const color =
      leg.pattern.mode === "mtr"
        ? (MTR_LINE_PRESENTATION[leg.pattern.label]?.color ?? "var(--color-accent)")
        : "var(--color-accent)";
    return (
      <>
        <span
          aria-hidden="true"
          className="group-last:hidden absolute bottom-0 left-[5px] top-3.5 w-[3px] rounded-full"
          style={{ backgroundColor: color }}
        />
        <span
          aria-hidden="true"
          className="absolute left-0 top-1 h-3 w-3 rounded-full border-2 border-raised"
          style={{ backgroundColor: color }}
        />
      </>
    );
  }
  return (
    <>
      <span
        aria-hidden="true"
        className="group-last:hidden absolute bottom-0 left-[6px] top-3.5 border-l-2 border-dashed border-border-strong"
      />
      <span
        aria-hidden="true"
        className="absolute left-[1px] top-1 h-2.5 w-2.5 rounded-full border-2 border-border-strong bg-raised"
      />
    </>
  );
}

export function JourneyCard({
  journey,
  plan,
  suggested = false,
}: {
  journey: PlannedJourney;
  plan: TripPlan;
  suggested?: boolean;
}) {
  const t = useT();
  const { lang } = useLanguage();
  const nameOf = (id: string | null) => (id ? pickName(plan.nodeNames.get(id), lang) || id : "");
  const changes =
    journey.rides === 0
      ? null
      : journey.transfers === 0
        ? t("planner.direct")
        : t("planner.changes", { n: journey.transfers });

  return (
    <article
      className={`flex flex-col gap-3 rounded-2xl border bg-raised p-4 shadow-card ${
        suggested ? "border-accent/60 ring-1 ring-accent/15" : "border-border"
      }`}
    >
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="num text-2xl font-semibold tracking-tight">
              {t("planner.minutes", { n: Math.round(journey.totalMin) })}
            </p>
            {suggested && (
              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                {t("planner.recommended")}
              </span>
            )}
          </div>
          <p className="num text-[13px] font-medium text-text">
            {t("planner.times", {
              depart: clockAt(journey.departMin, plan.baseMs),
              arrive: clockAt(journey.arriveMin, plan.baseMs),
            })}
          </p>
        </div>
        <p className="text-[13px] text-muted">
          {[changes, t("planner.walkMin", { n: Math.round(journey.walkMin) })]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      <div className="border-t border-border pt-3">
        <FareBreakdown journey={journey} />
      </div>
      {journey.rides === 0 ? (
        <p className="text-[14px]">{t("planner.walkOnly", { n: Math.round(journey.walkMin) })}</p>
      ) : (
        <ol className="flex flex-col">
          {journey.legs.map((leg, i) => (
            <li key={i} className="group relative pb-3 pl-6 text-[14px] leading-snug last:pb-0">
              <LegMarker leg={leg} />
              {leg.kind === "walk" && leg.purpose === "access" && (
                <span>
                  {t("planner.legWalk", {
                    n: Math.max(1, Math.round(leg.minutes)),
                    place: nameOf(leg.to),
                  })}
                </span>
              )}
              {leg.kind === "walk" && leg.purpose === "transfer" && (
                <span>
                  {leg.from !== leg.to && leg.to
                    ? t(
                        journey.legs[i - 1]?.kind === "ride"
                          ? "planner.legChange"
                          : "planner.legWalkTo",
                        {
                          n: Math.max(1, Math.round(leg.minutes)),
                          place: nameOf(leg.to),
                        },
                      )
                    : t("planner.legChangeHere")}
                </span>
              )}
              {leg.kind === "walk" && leg.purpose === "egress" && (
                <span>
                  {t("planner.legWalkEgress", { n: Math.max(1, Math.round(leg.minutes)) })}
                </span>
              )}
              {leg.kind === "ride" && (
                <span className="block">
                  <span className="flex flex-wrap items-center gap-2">
                    <RideBadge pattern={leg.pattern} />
                    <span className="text-[13px] text-muted">
                      {t("planner.towards", { place: pickName(leg.pattern.destination, lang) })}
                    </span>
                  </span>{" "}
                  {t("planner.legRide", {
                    from: nameOf(leg.boardNode),
                    to: nameOf(leg.alightNode),
                    stops: leg.segments,
                  })}
                  <span className="block text-[13px] text-muted">
                    {leg.waitMin > 0 && t("planner.wait", { n: Math.round(leg.waitMin) })}
                    {leg.waitMin > 0 && " · "}
                    {t("planner.rideTime", { n: Math.round(leg.rideMin) })}
                    {leg.pattern.liveWaitMin?.[leg.boardNode] !== undefined
                      ? ` · ${t("planner.live")}`
                      : ""}
                  </span>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}
