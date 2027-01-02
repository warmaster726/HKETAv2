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
  searchStops,
  type PlanPoint,
  type FareCaveat,
  type Operator,
  type PlanRanking,
  type PlannedJourney,
  type RouteEntry,
} from "@hkbus/core";
import { BackBar } from "../components.js";
import { loadRailStationIndex } from "../data/rail.js";
import type { RailStationIndex } from "../data/railTypes.js";
import { planTrip, rankPlan, type PlanProgress, type TripPlan } from "../data/planner.js";
import type { StopIndex } from "../data/stopIndex.js";
import type { MessageKey } from "../i18n.js";
import { pickName, useLanguage, useT } from "../i18n.js";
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
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [plan, setPlan] = useState<TripPlan | null>(null);
  const [progress, setProgress] = useState<PlanProgress>({ done: 0, total: 0 });
  const [attempt, setAttempt] = useState(0);

  const originKey = `${origin.point.lat},${origin.point.lng}`;
  const destinationKey = to ? `${to.point.lat},${to.point.lng}` : "";

  useEffect(() => {
    if (!to || !rail) {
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
  }, [originKey, destinationKey, rail, index, routes, attempt]);

  const ranked = useMemo(() => (plan ? rankPlan(plan, ranking) : []), [plan, ranking]);

  const swap = () => {
    const previousFrom = origin;
    setFrom(to ?? null);
    setTo(previousFrom);
  };

  return (
    <section aria-labelledby="planner-title" className="flex flex-col gap-4">
      <BackBar label={backLabel} onBack={onBack} />
      <div className="px-1">
        <h2 id="planner-title" className="text-xl font-semibold tracking-tight">
          {t("planner.title")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("planner.intro")}</p>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-raised p-4">
        <PlaceField
          id="planner-from"
          label={t("planner.from")}
          value={origin}
          index={index}
          rail={rail}
          centre={origin.point}
          offerHere={here}
          onChoose={setFrom}
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={swap}
            className="rounded-xl px-3 py-1.5 text-[13px] font-medium text-accent hover:bg-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            ⇅ {t("planner.swap")}
          </button>
        </div>
        <PlaceField
          id="planner-to"
          label={t("planner.to")}
          value={to}
          index={index}
          rail={rail}
          centre={origin.point}
          offerHere={null}
          onChoose={setTo}
        />
      </div>

      <div className="flex flex-col gap-2">
        <p
          id="planner-rank-label"
          className="px-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-faint"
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
              className={`min-h-9 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                ranking === option
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-border bg-raised text-muted hover:bg-sunken hover:text-text"
              }`}
            >
              {t(RANKING_KEYS[option])}
            </button>
          ))}
        </div>
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {!to && <p className="px-1 text-sm text-muted">{t("planner.pickBoth")}</p>}
        {to && status === "loading" && (
          <p className="px-1 text-sm text-muted">
            {progress.total > 0
              ? `${t("planner.searching")} ${t("planner.progress", { done: progress.done, total: progress.total })}`
              : t("planner.searching")}
          </p>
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
        {to && status === "done" && plan && ranked.length === 0 && (
          <p className="px-1 text-sm text-muted">{t("planner.none")}</p>
        )}
        {to && status === "done" && plan && ranked.length > 0 && (
          <ol className="flex flex-col gap-3" aria-label={t("planner.title")}>
            {ranked.map((journey, i) => (
              <li key={`${journey.id}-${i}`}>
                <JourneyCard journey={journey} plan={plan} />
              </li>
            ))}
          </ol>
        )}
      </div>

      {to && status === "done" && plan && (
        <div className="rounded-2xl border border-border bg-sunken p-4 text-[12px] leading-relaxed text-muted">
          <p>{t("planner.notice")}</p>
          <p className="mt-2">{t("planner.limits")}</p>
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
}: {
  id: string;
  label: string;
  value: Place | null;
  index: StopIndex;
  rail: RailStationIndex | undefined;
  centre: PlanPoint;
  offerHere: Place | null;
  onChoose: (place: Place) => void;
}) {
  const t = useT();
  const { lang } = useLanguage();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);

  const suggestions = useMemo((): Place[] => {
    const query = text.trim();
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
  }, [text, index, rail, centre, lang, offerHere, t]);

  const listId = `${id}-suggestions`;
  return (
    <div className="relative flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-[12px] font-semibold uppercase tracking-[0.12em] text-faint"
      >
        {label}
      </label>
      <input
        id={id}
        type="search"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={text}
        placeholder={value ? value.label : t("planner.placeholder")}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
        }}
        className="search-field h-12 w-full rounded-2xl border bg-raised px-4 text-base text-text placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/25"
      />
      {value && text.length === 0 && (
        <p className="px-1 text-[13px] text-muted">
          {t("planner.selected")}: <span className="font-medium text-text">{value.label}</span>
        </p>
      )}
      {open && suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="dropdown-shadow absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-raised"
        >
          {suggestions.map((place, i) => (
            <li key={`${place.label}-${i}`} role="option" aria-selected={false}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChoose(place);
                  setText("");
                  setOpen(false);
                }}
                className="block w-full px-4 py-3 text-left text-[14px] hover:bg-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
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

/** The message for each reason a fare is not fully priced. Typed, so no key is built from text. */
const CAVEAT_KEY: Record<FareCaveat, MessageKey> = {
  adultFullFare: "planner.caveat.adultFullFare",
  minibusSectionFares: "planner.caveat.minibusSectionFares",
  franchisedInterchange: "planner.caveat.franchisedInterchange",
  busTransfer: "planner.caveat.busTransfer",
};

export function FareBreakdown({ journey }: { journey: PlannedJourney }) {
  const t = useT();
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

function JourneyCard({ journey, plan }: { journey: PlannedJourney; plan: TripPlan }) {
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
    <article className="flex flex-col gap-3 rounded-2xl border border-border bg-raised p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-2xl font-semibold tracking-tight">
          {t("planner.minutes", { n: Math.round(journey.totalMin) })}
        </p>
        <p className="text-[13px] text-muted">
          {[changes, t("planner.walkMin", { n: Math.round(journey.walkMin) })]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      <FareBreakdown journey={journey} />
      {journey.rides === 0 ? (
        <p className="text-[14px]">{t("planner.walkOnly", { n: Math.round(journey.walkMin) })}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {journey.legs.map((leg, i) => (
            <li key={i} className="text-[14px] leading-snug">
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
                  {leg.metres > 0
                    ? t("planner.legChange", {
                        n: Math.max(1, Math.round(leg.minutes)),
                      })
                    : t("planner.legChangeHere")}
                  {leg.to ? ` · ${nameOf(leg.to)}` : ""}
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
                    {leg.pattern.mode === "mtr" ? (
                      <span className="rounded-md bg-sunken px-2 py-0.5 font-mono text-[13px] font-semibold">
                        {leg.pattern.label}
                      </span>
                    ) : (
                      <RouteBadge
                        label={leg.pattern.label}
                        operator={leg.pattern.operator as Operator}
                      />
                    )}
                    {leg.pattern.mode !== "mtr" && (
                      <span className="text-[13px] text-muted">
                        {t("planner.towards", { place: pickName(leg.pattern.destination, lang) })}
                      </span>
                    )}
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
