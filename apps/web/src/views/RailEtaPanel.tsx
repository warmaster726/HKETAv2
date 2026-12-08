import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, Chevron, SectionHeader } from "../components.js";
import { useLanguage, useT, type Lang, type MessageKey, type Translate } from "../i18n.js";
import { distanceLabel, englishOrdinal } from "../ui.js";
import type { Position } from "../data/location.js";
import {
  fetchRailScheduleSnapshot,
  groupMtrArrivalsByDestination,
  lightRailArrivals,
  loadRailStationIndex,
  mtrArrivalsAndBoundsFor,
  selectNearbyRailLocations,
  type LightRailTrainArrival,
  type MtrScheduleResult,
  type MtrTrainArrival,
  type MtrUnavailableBound,
  type NearbyLightRailStop,
  type NearbyMtrStation,
  type RailName,
  type RailScheduleSnapshot,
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

export function RailEtaPanel({ position }: { position: Pick<Position, "lat" | "lng"> }) {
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
    () =>
      [
        ...nearby.mtr.flatMap((station) =>
          station.lines.map((line) => `mtr:${station.stationCode}:${line}`),
        ),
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
  // One lookup per line instead of a linear scan of the snapshot for every line on screen.
  const mtrByKey = useMemo(
    () =>
      new Map(
        (snapshot?.mtr ?? []).map((result) => [`${result.stationCode}:${result.lineCode}`, result]),
      ),
    [snapshot],
  );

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

      {index && !hasNearby && <p className="px-4 py-4 text-sm text-muted">{t("rail.noNearby")}</p>}

      {index && hasNearby && (
        <>
          {scheduleQuery.isPending && (
            <p className="px-4 py-3 text-xs text-muted">{t("rail.loading")}</p>
          )}
          {snapshot &&
            snapshot.failedRequests > 0 &&
            snapshot.failedRequests < snapshot.requested && (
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
                mtrByKey={mtrByKey}
                loading={scheduleQuery.isPending}
                defaultOpen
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

function mtrDeparturesPanelId(
  lineCode: string,
  stationCode: string,
  direction: MtrTrainArrival["direction"],
  destinationCode: string,
): string {
  return `mtr-departures-${stationCode}-${lineCode}-${direction}-${encodeURIComponent(destinationCode || "unknown")}`;
}

function MtrStationSection({
  station,
  mtrByKey,
  loading,
  defaultOpen,
  destinationNames,
  lang,
}: {
  station: NearbyMtrStation;
  mtrByKey: Map<string, MtrScheduleResult>;
  loading: boolean;
  defaultOpen: boolean;
  destinationNames: Map<string, RailName>;
  lang: "en" | "tc";
}) {
  const t = useT();
  const [sectionOpen, setSectionOpen] = useState(defaultOpen);
  const [expandedDepartureIds, setExpandedDepartureIds] = useState<Set<string>>(() => new Set());
  const toggleDepartureGroup = (id: string) => {
    setExpandedDepartureIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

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
        <span className="num shrink-0 text-[11px] text-faint">
          {distanceLabel(station.distanceM)}
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 text-xs text-faint transition-transform group-open:rotate-180"
        >
          ⌄
        </span>
      </summary>
      {sectionOpen && (
        <div className="border-t border-border">
          {station.lines.map((lineCode) => {
            const result = mtrByKey.get(`${station.stationCode}:${lineCode}`);
            const { arrivals, unavailableBounds } = result?.response
              ? mtrArrivalsAndBoundsFor(result.response, lineCode, station.stationCode)
              : { arrivals: [], unavailableBounds: null };
            const directions = (["UP", "DOWN"] as const)
              .map((direction) => ({
                direction,
                arrivals: arrivals.filter((arrival) => arrival.direction === direction),
                unavailableBounds:
                  unavailableBounds?.filter((bound) => bound.direction === direction) ?? [],
              }))
              .filter(
                ({ arrivals: directionArrivals, unavailableBounds: directionBounds }) =>
                  directionArrivals.length > 0 || directionBounds.length > 0,
              );
            const lineInfo = MTR_LINE_PRESENTATION[lineCode];
            return (
              <section
                key={lineCode}
                className="relative border-b border-border py-2 pl-6 pr-4 last:border-b-0"
              >
                {lineInfo && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-1"
                    style={{ backgroundColor: lineInfo.color }}
                  />
                )}
                <h3
                  className="text-xs font-semibold leading-4"
                  style={lineInfo ? { color: lineInfo.color } : undefined}
                >
                  {lineInfo ? t(lineInfo.message) : t("rail.lineUnknown", { code: lineCode })}
                </h3>
                {loading && !result ? (
                  <p className="mt-1 text-[11px] text-muted">{t("rail.loading")}</p>
                ) : result?.failed ? (
                  <p className="mt-1 text-[11px] text-warn">{t("rail.scheduleError")}</p>
                ) : arrivals.length === 0 && !unavailableBounds?.length ? (
                  <p className="mt-1 text-[11px] text-faint">{t("rail.noArrivals")}</p>
                ) : (
                  <div className="mt-1.5 space-y-1.5">
                    {directions.map(
                      ({
                        direction,
                        arrivals: directionalArrivals,
                        unavailableBounds: directionBounds,
                      }) => (
                        <section key={direction}>
                          <h4 className="flex items-center gap-1.5 text-[9px] font-semibold uppercase leading-3 tracking-wide text-faint">
                            <span aria-hidden="true" className="h-px w-2 bg-border" />
                            {t(direction === "UP" ? "rail.direction.up" : "rail.direction.down")}
                          </h4>
                          <ul className="mt-1.5 space-y-1.5">
                            {groupMtrArrivalsByDestination(directionalArrivals).map(
                              ({ destinationCode, arrivals: destinationArrivals }) => {
                                const groupId = mtrDeparturesPanelId(
                                  lineCode,
                                  station.stationCode,
                                  direction,
                                  destinationCode,
                                );
                                return (
                                  <MtrDepartureGroup
                                    key={destinationCode || "unknown"}
                                    id={groupId}
                                    arrivals={destinationArrivals}
                                    destination={
                                      destinationNames.get(destinationCode)?.[lang] ||
                                      destinationCode ||
                                      t("rail.destinationUnknown")
                                    }
                                    expanded={expandedDepartureIds.has(groupId)}
                                    lang={lang}
                                    onToggle={() => toggleDepartureGroup(groupId)}
                                  />
                                );
                              },
                            )}
                            {directionBounds.map((bound, index) => (
                              <MtrUnavailableBoundRow
                                key={`${bound.destinationCode}-${bound.platform}-${index}`}
                                bound={bound}
                                destination={
                                  destinationNames.get(bound.destinationCode)?.[lang] ||
                                  bound.destinationCode
                                }
                              />
                            ))}
                          </ul>
                        </section>
                      ),
                    )}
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

function MtrUnavailableBoundRow({
  bound,
  destination,
}: {
  bound: MtrUnavailableBound;
  destination: string;
}) {
  const t = useT();
  const hasDestination = Boolean(bound.destinationCode);
  const destinationText = hasDestination ? t("rail.to", { destination }) : "—";
  const destinationAccessibleText = hasDestination ? destinationText : t("rail.destinationUnknown");
  const unavailableText = t("rail.timeUnavailable");

  return (
    <li className="rounded-lg border border-border bg-sunken">
      <div className="flex min-w-0 items-center gap-2 px-2.5 py-2">
        <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[9px] font-medium text-muted">
          {t("rail.platform", { number: bound.platform || "—" })}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-[12px] font-medium text-text"
          aria-label={destinationAccessibleText}
          title={destinationAccessibleText}
        >
          {destinationText}
        </span>
        <span
          className="num shrink-0 text-right font-mono text-[13px] font-semibold text-faint"
          aria-label={unavailableText}
          title={unavailableText}
        >
          —
        </span>
      </div>
    </li>
  );
}

function MtrDepartureGroup({
  id,
  arrivals,
  destination,
  expanded,
  lang,
  onToggle,
}: {
  id: string;
  arrivals: readonly MtrTrainArrival[];
  destination: string;
  expanded: boolean;
  lang: "en" | "tc";
  onToggle: () => void;
}) {
  const t = useT();
  const first = arrivals[0];
  if (!first) return null;

  const later = arrivals.slice(1);
  return (
    <li className="overflow-hidden rounded-lg border border-border bg-sunken">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-label={t(expanded ? "rail.departures.hide" : "rail.departures.show", { destination })}
        onClick={onToggle}
        className="flex w-full min-w-0 items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-raised"
      >
        <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[9px] font-medium text-muted">
          {t("rail.platform", { number: first.platform || "—" })}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-medium text-text">
            {t("rail.to", { destination })}
          </span>
          {later.length > 0 && (
            <span className="mt-0.5 block truncate text-[10px] text-faint">
              {t("eta.then")} {later.map((arrival) => mtrEtaLabel(arrival, t)).join(" · ")}
            </span>
          )}
        </span>
        <span className="num shrink-0 text-right font-mono text-[13px] font-semibold text-live">
          {mtrEtaLabel(first, t)}
        </span>
        <Chevron open={expanded} />
      </button>
      {expanded && (
        <div id={id} className="border-t border-border bg-raised px-3 py-2.5">
          <p className="text-[11px] font-medium text-text">{t("rail.to", { destination })}</p>
          <ul className="mt-1 divide-y divide-border">
            {arrivals.map((arrival, index) => {
              const clockTime = arrival.time.match(/\b\d{2}:\d{2}\b/)?.[0];
              return (
                <li
                  key={`${arrival.sequence}-${arrival.platform}-${index}`}
                  className="flex items-baseline justify-between gap-3 py-2 text-[12px]"
                >
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0 text-faint">{mtrArrivalOrdinal(index, lang, t)}</span>
                    <span className="min-w-0 truncate text-muted">
                      {t("rail.platform", { number: arrival.platform || "—" })}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="num font-semibold text-live">{mtrEtaLabel(arrival, t)}</span>
                    {clockTime && arrival.etaMinutes !== null && (
                      <span className="num ml-1.5 text-[10px] text-faint">{clockTime}</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}

function mtrEtaLabel(arrival: MtrTrainArrival, t: Translate): string {
  if (arrival.etaMinutes === null) {
    return arrival.time.match(/\b\d{2}:\d{2}\b/)?.[0] ?? t("rail.timeUnavailable");
  }
  return arrival.etaMinutes <= 0 ? t("eta.due") : t("eta.minutes", { n: arrival.etaMinutes });
}

function mtrArrivalOrdinal(index: number, lang: Lang, t: Translate): string {
  if (index === 0) return t("eta.next");
  if (index === 1) return t("eta.then");
  const number = index + 1;
  return t("eta.ordinal", { ordinal: lang === "tc" ? String(number) : englishOrdinal(number) });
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
        <span
          aria-hidden="true"
          className="shrink-0 text-xs text-faint transition-transform group-open:rotate-180"
        >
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
  const movement =
    arrival.arrivalDeparture === "A"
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
