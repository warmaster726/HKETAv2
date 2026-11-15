import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Card, SectionHeader } from "../components.js";
import { useLanguage, useT, type MessageKey } from "../i18n.js";
import { distanceLabel } from "../ui.js";
import type { Position } from "../data/location.js";
import {
  fetchMtrStationSchedule,
  fetchRailScheduleSnapshot,
  groupMtrArrivalsByDirection,
  lightRailArrivals,
  loadRailStationIndex,
  matchMtrTraceArrival,
  mtrArrivalsFor,
  mtrTracePath,
  selectNearbyRailLocations,
  type LightRailTrainArrival,
  type MtrTrainArrival,
  type NearbyLightRailStop,
  type NearbyMtrStation,
  type RailName,
  type RailScheduleSnapshot,
  type RailStationIndex,
} from "../data/rail.js";

const MTR_LINE_PRESENTATION: Record<string, { message: MessageKey; color: string }> = {
  AEL: { message: "rail.line.ael", color: "#00888A" },
  DRL: { message: "rail.line.drl", color: "#F550A6" },
  EAL: { message: "rail.line.eal", color: "#5EB6E4" },
  ISL: { message: "rail.line.isl", color: "#0072CE" },
  KTL: { message: "rail.line.ktl", color: "#00A94F" },
  SIL: { message: "rail.line.sil", color: "#B5BD00" },
  TCL: { message: "rail.line.tcl", color: "#F7943E" },
  TKL: { message: "rail.line.tkl", color: "#7B2D8E" },
  TML: { message: "rail.line.tml", color: "#923011" },
  TWL: { message: "rail.line.twl", color: "#ED1B2F" },
};

export function RailEtaPanel({
  position,
}: {
  position: Pick<Position, "lat" | "lng">;
}) {
  const { lang } = useLanguage();
  const t = useT();
  const indexQuery = useQuery({
    queryKey: ["rail-station-index"],
    queryFn: ({ signal }) => loadRailStationIndex(signal),
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  const index = indexQuery.data;
  const nearby = useMemo(
    () => (index ? selectNearbyRailLocations(index, position) : { mtr: [], lightRail: [] }),
    [index, position.lat, position.lng],
  );
  const requestKey = useMemo(
    () => [
      ...nearby.mtr.flatMap((station) => station.lines.map((line) => `mtr:${station.stationCode}:${line}`)),
      ...nearby.lightRail.map((stop) => `lrt:${stop.stationId}`),
    ].join("|"),
    [nearby],
  );
  const hasNearby = nearby.mtr.length > 0 || nearby.lightRail.length > 0;
  const scheduleQuery = useQuery({
    queryKey: ["rail-arrivals", requestKey, lang],
    queryFn: ({ signal }) => fetchRailScheduleSnapshot(nearby, lang, signal),
    enabled: Boolean(index && hasNearby),
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const stationNames = useMemo(
    () => new Map((index?.mtrStations ?? []).map((station) => [station.stationCode, station.name])),
    [index],
  );
  const snapshot = scheduleQuery.data;

  return (
    <Card>
      <SectionHeader title={t("rail.title")} hint={t("rail.within")} />

      {indexQuery.isPending && (
        <p className="px-4 py-4 text-sm text-muted">{t("rail.loadingLocations")}</p>
      )}
      {indexQuery.isError && (
        <div className="px-4 py-4">
          <p className="text-sm text-danger">{t("rail.dataError")}</p>
          <button
            type="button"
            onClick={() => void indexQuery.refetch()}
            className="mt-2 rounded-lg border border-border bg-raised px-3 py-1.5 text-xs font-semibold text-accent hover:bg-sunken"
          >
            {t("rail.retry")}
          </button>
        </div>
      )}

      {index && !hasNearby && (
        <p className="px-4 py-4 text-sm text-muted">{t("rail.noNearby")}</p>
      )}

      {index && hasNearby && (
        <>
          {scheduleQuery.isPending && (
            <p className="px-4 py-3 text-xs text-muted">{t("rail.loading")}</p>
          )}
          {snapshot && snapshot.failedRequests > 0 && snapshot.failedRequests < snapshot.requested && (
            <p className="border-b border-border bg-warn-soft px-4 py-2 text-xs text-warn">
              {t("rail.partial")}
            </p>
          )}
          {scheduleQuery.isError && (
            <div className="border-b border-border px-4 py-3">
              <p className="text-xs text-danger">{t("rail.scheduleError")}</p>
              <button
                type="button"
                onClick={() => void scheduleQuery.refetch()}
                className="mt-2 rounded-lg border border-border bg-raised px-3 py-1.5 text-xs font-semibold text-accent hover:bg-sunken"
              >
                {t("rail.retry")}
              </button>
            </div>
          )}
          <div className="divide-y divide-border">
            {nearby.mtr.map((station) => (
              <MtrStationSection
                key={station.stationCode}
                station={station}
                snapshot={snapshot}
                loading={scheduleQuery.isPending}
                defaultOpen
                index={index}
                destinationNames={stationNames}
                lang={lang}
              />
            ))}
            {nearby.lightRail.map((stop) => (
              <LightRailStopSection
                key={stop.stationId}
                stop={stop}
                snapshot={snapshot}
                loading={scheduleQuery.isPending}
                defaultOpen
                lang={lang}
              />
            ))}
          </div>
        </>
      )}

      <div className="border-t border-border px-4 py-2.5 text-[10px] leading-relaxed text-faint">
        <p>{t("rail.attribution")}</p>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
          <a
            href="https://data.gov.hk/en-data/dataset/hk-landsd-openmap-development-hkms-digital-geocom"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 hover:text-muted"
          >
            {t("rail.coordinateSource")}
          </a>
          <a
            href="https://data.gov.hk/en-data/dataset/mtr-data-routes-fares-barrier-free-facilities"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 hover:text-muted"
          >
            {t("rail.mtrSource")}
          </a>
        </div>
      </div>
    </Card>
  );
}

function mtrTracePanelId(lineCode: string, stationCode: string, arrival: MtrTrainArrival): string {
  return `mtr-trace-${lineCode}-${stationCode}-${arrival.direction}-${arrival.sequence}-${arrival.destinationCode}`;
}

function MtrStationSection({
  station,
  snapshot,
  loading,
  defaultOpen,
  index,
  destinationNames,
  lang,
}: {
  station: NearbyMtrStation;
  snapshot?: RailScheduleSnapshot;
  loading: boolean;
  defaultOpen: boolean;
  index: RailStationIndex;
  destinationNames: Map<string, RailName>;
  lang: "en" | "tc";
}) {
  const t = useT();
  const [sectionOpen, setSectionOpen] = useState(defaultOpen);
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);
  return (
    <details
      className="group"
      open={sectionOpen}
      onToggle={(event) => setSectionOpen(event.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2 hover:bg-sunken [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
          {t("rail.mtr")}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{station.name[lang]}</span>
        <span className="num shrink-0 text-[11px] text-faint">{distanceLabel(station.distanceM)}</span>
        <span aria-hidden="true" className="shrink-0 text-xs text-faint transition-transform group-open:rotate-180">
          ⌄
        </span>
      </summary>
      {sectionOpen && (
        <div className="border-t border-border">
          {station.lines.map((lineCode) => {
            const result = snapshot?.mtr.find(
              (item) => item.stationCode === station.stationCode && item.lineCode === lineCode,
            );
            const arrivals = result?.response
              ? mtrArrivalsFor(result.response, lineCode, station.stationCode)
              : [];
            const arrivalsByDirection = groupMtrArrivalsByDirection(arrivals);
            const lineInfo = MTR_LINE_PRESENTATION[lineCode];
            return (
              <section key={lineCode} className="border-b border-border px-4 py-2 last:border-b-0">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold leading-4 text-text">
                  {lineInfo && (
                    <span
                      aria-hidden="true"
                      className="h-4 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: lineInfo.color }}
                    />
                  )}
                  <span>
                    {lineInfo
                      ? t(lineInfo.message)
                      : t("rail.lineUnknown", { code: lineCode })}
                  </span>
                </h3>
                {loading && !result ? (
                  <p className="mt-1 text-[11px] text-muted">{t("rail.loading")}</p>
                ) : result?.failed ? (
                  <p className="mt-1 text-[11px] text-warn">{t("rail.scheduleError")}</p>
                ) : arrivals.length === 0 ? (
                  <p className="mt-1 text-[11px] text-faint">{t("rail.noArrivals")}</p>
                ) : (
                  <div className="mt-1.5 space-y-1.5">
                    {arrivalsByDirection.map(({ direction, arrivals: directionalArrivals }) => {
                      const expandedArrival = directionalArrivals.find(
                        (arrival) => mtrTracePanelId(lineCode, station.stationCode, arrival) === expandedTraceId,
                      );
                      const expandedId = expandedArrival
                        ? mtrTracePanelId(lineCode, station.stationCode, expandedArrival)
                        : null;
                      return (
                        <section key={direction}>
                          <h4 className="flex items-center gap-1.5 text-[9px] font-semibold uppercase leading-3 tracking-wide text-faint">
                            <span aria-hidden="true" className="h-px w-2 bg-border" />
                            {t(direction === "UP" ? "rail.direction.up" : "rail.direction.down")}
                          </h4>
                          <ul className="grid grid-cols-2 items-start gap-1.5">
                            {directionalArrivals.map((arrival) => {
                              const panelId = mtrTracePanelId(lineCode, station.stationCode, arrival);
                              return (
                                <MtrArrivalCard
                                  key={`${arrival.direction}-${arrival.sequence}-${arrival.destinationCode}-${arrival.platform}`}
                                  arrival={arrival}
                                  destination={destinationNames.get(arrival.destinationCode)?.[lang] || arrival.destinationCode || t("rail.destinationUnknown")}
                                  expanded={expandedTraceId === panelId}
                                  panelId={panelId}
                                  onToggle={() => setExpandedTraceId((current) => current === panelId ? null : panelId)}
                                />
                              );
                            })}
                          </ul>
                          {expandedArrival && expandedId && (
                            <MtrTrainTrace
                              id={expandedId}
                              index={index}
                              lineCode={lineCode}
                              selected={expandedArrival}
                              origin={station}
                              lang={lang}
                            />
                          )}
                        </section>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </details>
  );
}

function MtrArrivalCard({
  arrival,
  destination,
  expanded,
  panelId,
  onToggle,
}: {
  arrival: MtrTrainArrival;
  destination: string;
  expanded: boolean;
  panelId: string;
  onToggle: () => void;
}) {
  const t = useT();
  const eta = arrival.etaMinutes === null
    ? arrival.time.match(/\b\d{2}:\d{2}\b/)?.[0] ?? t("rail.timeUnavailable")
    : arrival.etaMinutes <= 0
      ? t("eta.due")
      : t("eta.minutes", { n: arrival.etaMinutes });

  return (
    <li className="min-w-0 overflow-hidden rounded-lg border border-border bg-sunken">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        aria-label={t(expanded ? "rail.trace.hide" : "rail.trace.show", { destination })}
        onClick={onToggle}
        className="block w-full px-2 py-1.5 text-left transition-colors hover:bg-raised"
      >
        <span className="flex min-w-0 items-center justify-between gap-1">
          <span className="min-w-0 truncate rounded bg-raised px-1 py-0.5 text-[9px] font-medium text-muted">
            {t("rail.platform", { number: arrival.platform || "—" })}
          </span>
          <span className="num min-w-0 text-right font-mono text-xs font-semibold text-live">{eta}</span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center justify-between gap-1 text-[11px] leading-4 text-muted">
          <span className="min-w-0 truncate">{t("rail.to", { destination })}</span>
          <span
            aria-hidden="true"
            className={`shrink-0 text-[10px] text-faint transition-transform ${expanded ? "rotate-180" : ""}`}
          >
            ⌄
          </span>
        </span>
      </button>
    </li>
  );
}

function MtrTrainTrace({
  id,
  index,
  lineCode,
  selected,
  origin,
  lang,
}: {
  id: string;
  index: RailStationIndex;
  lineCode: string;
  selected: MtrTrainArrival;
  origin: NearbyMtrStation;
  lang: "en" | "tc";
}) {
  const t = useT();
  const pathStationCodes = useMemo(
    () => mtrTracePath(index, lineCode, origin.stationCode, selected.destinationCode),
    [index, lineCode, origin.stationCode, selected.destinationCode],
  );
  const stationNames = useMemo(
    () => new Map(index.mtrStations.map((station) => [station.stationCode, station.name])),
    [index],
  );
  const intermediateCodes = pathStationCodes?.slice(1, -1) ?? [];
  const queries = useQueries({
    queries: intermediateCodes.map((stationCode) => ({
      queryKey: ["mtr-trace-station", lineCode, stationCode, lang],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchMtrStationSchedule(lineCode, stationCode, lang, signal),
      staleTime: 20_000,
      refetchInterval: 30_000,
      refetchIntervalInBackground: false,
      retry: false,
    })),
  });
  let previousEta = selected.etaMinutes;

  const etaLabel = (arrival: MtrTrainArrival | null | undefined) => {
    if (!arrival) return "";
    if (arrival.etaMinutes === null) {
      return arrival.time.match(/\b\d{2}:\d{2}\b/)?.[0] ?? t("rail.timeUnavailable");
    }
    return arrival.etaMinutes <= 0
      ? t("eta.due")
      : t("eta.minutes", { n: arrival.etaMinutes });
  };

  return (
    <div id={id} className="mt-2 rounded-lg border border-border bg-raised px-2.5 py-2.5">
      <div className="rounded-lg border border-warn/30 bg-warn-soft px-2.5 py-2">
        <p className="text-[10px] font-bold uppercase tracking-wide text-warn">
          {t("rail.trace.approximate")}
        </p>
        <p className="mt-0.5 text-[10px] leading-snug text-muted">
          {t("rail.trace.note")}
        </p>
      </div>

      {!pathStationCodes ? (
        <p className="mt-2 text-[11px] leading-snug text-muted">{t("rail.trace.noPath")}</p>
      ) : (
        <ol className="mt-2 space-y-0.5">
          <MtrTraceStationRow
            name={origin.name[lang]}
            note={t("rail.trace.selected")}
            eta={etaLabel(selected)}
            terminal={false}
          />
          {intermediateCodes.map((stationCode, stationIndex) => {
            const query = queries[stationIndex];
            let match: MtrTrainArrival | null = null;
            if (query?.data && !query.isError && Date.now() - query.dataUpdatedAt <= 60_000) {
              match = matchMtrTraceArrival(
                mtrArrivalsFor(query.data, lineCode, stationCode),
                selected,
                previousEta,
              );
              if (match?.etaMinutes !== null && match?.etaMinutes !== undefined) {
                previousEta = match.etaMinutes;
              }
            }
            const note = query?.isError
              ? t("rail.trace.unavailable")
              : match
                ? ""
                : query?.data && Date.now() - query.dataUpdatedAt <= 60_000
                  ? t("rail.trace.noMatch")
                  : t("rail.loading");
            return (
              <MtrTraceStationRow
                key={`${stationCode}-${stationIndex}`}
                name={stationNames.get(stationCode)?.[lang] ?? stationCode}
                note={note}
                eta={etaLabel(match)}
                terminal={false}
              />
            );
          })}
          {pathStationCodes.length > 1 && (
            <MtrTraceStationRow
              name={stationNames.get(pathStationCodes[pathStationCodes.length - 1]!)?.[lang] ?? pathStationCodes[pathStationCodes.length - 1]!}
              note={t("rail.trace.destination")}
              eta=""
              terminal
            />
          )}
        </ol>
      )}
    </div>
  );
}

function MtrTraceStationRow({
  name,
  note,
  eta,
  terminal,
}: {
  name: string;
  note: string;
  eta: string;
  terminal: boolean;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1">
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full border ${terminal ? "border-accent bg-accent" : "border-border bg-raised"}`}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11px] font-medium text-text">{name}</span>
        {note && <span className="block truncate text-[9px] text-faint">{note}</span>}
      </span>
      {eta && <span className="num shrink-0 text-right text-[10px] font-semibold text-live">{eta}</span>}
    </li>
  );
}

function LightRailStopSection({
  stop,
  snapshot,
  loading,
  defaultOpen,
  lang,
}: {
  stop: NearbyLightRailStop;
  snapshot?: RailScheduleSnapshot;
  loading: boolean;
  defaultOpen: boolean;
  lang: "en" | "tc";
}) {
  const t = useT();
  const result = snapshot?.lightRail.find((item) => item.stationId === stop.stationId);
  const arrivals = result?.response ? lightRailArrivals(result.response) : [];
  const platforms = new Map<string, LightRailTrainArrival[]>();
  for (const arrival of arrivals) {
    const key = arrival.platformId || "—";
    const list = platforms.get(key) ?? [];
    list.push(arrival);
    platforms.set(key, list);
  }

  return (
    <details className="group" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 hover:bg-sunken [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 rounded-md bg-live-soft px-1.5 py-0.5 text-[10px] font-semibold text-live">
          {t("rail.lightRail")}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{stop.name[lang]}</span>
        <span className="num shrink-0 text-[11px] text-faint">{distanceLabel(stop.distanceM)}</span>
        <span aria-hidden="true" className="shrink-0 text-xs text-faint transition-transform group-open:rotate-180">
          ⌄
        </span>
      </summary>
      <div className="border-t border-border">
        <div className="px-4 pb-2 pt-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">
            {t("rail.routesAtStop")}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {stop.routes.map((route) => (
              <span
                key={route}
                className="rounded-md bg-sunken px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted"
              >
                {route}
              </span>
            ))}
          </div>
        </div>

        {loading && !result ? (
          <p className="px-4 pb-3 text-xs text-muted">{t("rail.loading")}</p>
        ) : result?.failed ? (
          <p className="px-4 pb-3 text-xs text-warn">{t("rail.scheduleError")}</p>
        ) : platforms.size === 0 ? (
          <p className="px-4 pb-3 text-xs text-faint">{t("rail.noArrivals")}</p>
        ) : (
          [...platforms.entries()].map(([platformId, platformArrivals]) => (
            <section key={platformId} className="border-t border-border px-4 py-3">
              <h3 className="text-xs font-semibold text-text">
                {t("rail.platform", { number: platformId })}
              </h3>
              <ul className="mt-1 divide-y divide-border">
                {platformArrivals.map((arrival, index) => (
                  <LightRailArrivalRow
                    key={`${arrival.routeNo}-${arrival.destinationEn}-${arrival.timeEn}-${index}`}
                    arrival={arrival}
                    lang={lang}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </details>
  );
}

function LightRailArrivalRow({
  arrival,
  lang,
}: {
  arrival: LightRailTrainArrival;
  lang: "en" | "tc";
}) {
  const t = useT();
  const destination = lang === "tc" ? arrival.destinationTc : arrival.destinationEn;
  const rawTime = lang === "tc" ? arrival.timeTc : arrival.timeEn;
  const time = !rawTime || rawTime === "-" ? t("rail.timeUnavailable") : rawTime;
  const movement = arrival.arrivalDeparture === "A"
    ? t("rail.arriving")
    : arrival.arrivalDeparture === "D"
      ? t("rail.departing")
      : "";
  const remark = lang === "tc" ? arrival.remarkTc : arrival.remarkEn;
  return (
    <li className="flex items-start gap-2 py-2">
      <span className="shrink-0 rounded-md bg-accent-soft px-2 py-1 font-mono text-[11px] font-bold text-accent">
        {arrival.routeNo}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-text">
          {destination ? t("rail.to", { destination }) : t("rail.destinationUnknown")}
        </p>
        {(movement || remark || arrival.special) && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {movement && <span className="text-[10px] text-muted">{movement}</span>}
            {arrival.special && (
              <span className="rounded bg-special-soft px-1 py-0.5 text-[9px] font-semibold text-special">
                {t("rail.special")}
              </span>
            )}
            {remark && <span className="text-[10px] text-muted">{remark}</span>}
          </div>
        )}
      </div>
      <span className="num shrink-0 font-mono text-xs font-semibold text-live">{time}</span>
    </li>
  );
}
