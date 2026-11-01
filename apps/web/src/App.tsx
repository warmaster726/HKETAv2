import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  kmbUrls,
  minutesUntil,
  nearestStops,
  parseKmbStops,
  parseKmbStopEta,
  serviceKey,
  sortArrivals,
  type Arrival,
  type NearbyStop,
} from "@hkbus/core";
import { cachedJson, getJson } from "./api.js";
import { useTheme, type ThemePreference } from "./theme.js";

/** Central Ferry Piers — a sane default so the board is useful before GPS. */
const DEFAULT_LOCATION = { lat: 22.286355, lng: 114.159735, label: "中環碼頭 Central Ferry Piers" };
const STOP_DIRECTORY_TTL = 12 * 60 * 60 * 1000;
const ETA_POLL_MS = 30_000;
const SEARCH_RADIUS_M = 600;

export default function App() {
  const { pref, setPref } = useTheme();
  const [position, setPosition] = useState({ ...DEFAULT_LOCATION, source: "default" as "default" | "gps" });
  const [locError, setLocError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  // A single ticker drives every countdown, so all rows stay consistent.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const stopsQuery = useQuery({
    queryKey: ["kmb-stops"],
    queryFn: async () =>
      parseKmbStops(await cachedJson("kmb:stops", STOP_DIRECTORY_TTL, () => getJson(kmbUrls.stops))),
    staleTime: STOP_DIRECTORY_TTL,
  });

  const nearby = useMemo<NearbyStop[]>(() => {
    if (!stopsQuery.data) return [];
    return nearestStops(stopsQuery.data, position, { limit: 3, maxMeters: SEARCH_RADIUS_M });
  }, [stopsQuery.data, position]);

  const etaQueries = useQueries({
    queries: nearby.map((stop) => ({
      queryKey: ["kmb-stop-eta", stop.stopId],
      queryFn: async () =>
        sortArrivals(parseKmbStopEta(await getJson(kmbUrls.stopEta(stop.stopId)), stop.stopId)),
      refetchInterval: ETA_POLL_MS,
      staleTime: 15_000,
    })),
  });

  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setLocError("此裝置不支援定位 / Geolocation unavailable");
      return;
    }
    setLocating(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: `目前位置 My location (±${Math.round(pos.coords.accuracy)} m)`,
          source: "gps",
        });
        setLocating(false);
      },
      (err) => {
        setLocError(
          err.code === err.PERMISSION_DENIED
            ? "已拒絕定位權限，使用預設位置 / Permission denied"
            : "無法取得位置 / Could not get location",
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  }, []);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4 px-4 py-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">附近巴士到站</h1>
          <p className="text-sm text-muted">Nearby bus arrivals</p>
        </div>
        <ThemeSwitch value={pref} onChange={setPref} />
      </header>

      <section className="rounded-2xl border border-border bg-raised p-4 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-faint">
              {position.source === "gps" ? "GPS" : "預設 Default"}
            </p>
            <p className="truncate text-sm font-medium">{position.label}</p>
          </div>
          <button
            type="button"
            onClick={locate}
            disabled={locating}
            className="shrink-0 rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-contrast transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {locating ? "定位中…" : "用我的位置"}
          </button>
        </div>

        {locError && (
          <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">{locError}</p>
        )}

        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          <Stat label="附近站" value={stopsQuery.isSuccess ? String(nearby.length) : "—"} />
          <Stat
            label="路線"
            value={
              etaQueries.some((q) => q.data)
                ? String(
                    new Set(
                      etaQueries.flatMap((q) => (q.data ?? []).map((a) => serviceKey(a.service))),
                    ).size,
                  )
                : "—"
            }
          />
          <Stat label="更新" value={`${ETA_POLL_MS / 1000}s`} />
        </dl>
      </section>

      {stopsQuery.isLoading && <Panel>正在載入站點資料… Loading stop directory…</Panel>}
      {stopsQuery.isError && (
        <Panel tone="danger">
          站點資料載入失敗 Unable to load stops
          <button className="ml-2 underline" onClick={() => void stopsQuery.refetch()}>
            重試 Retry
          </button>
        </Panel>
      )}
      {stopsQuery.isSuccess && nearby.length === 0 && (
        <Panel>此範圍內未找到站點 No stops within {SEARCH_RADIUS_M} m</Panel>
      )}

      {nearby.map((stop, i) => (
        <StopCard
          key={stop.stopId}
          stop={stop}
          arrivals={etaQueries[i]?.data ?? []}
          loading={etaQueries[i]?.isLoading ?? false}
          error={etaQueries[i]?.isError ?? false}
          now={now}
        />
      ))}

      <footer className="mt-auto space-y-2 pt-2 text-center text-xs text-faint">
        <p>
          資料來源：資料一線通 DATA.GOV.HK（九巴 KMB）。此版本示範九巴即時到站；城巴與綠色小巴需先建立站點索引。
        </p>
        <p>Data: DATA.GOV.HK open data. Unofficial client — reference only.</p>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ pieces ---- */

function ThemeSwitch({
  value,
  onChange,
}: {
  value: ThemePreference;
  onChange: (v: ThemePreference) => void;
}) {
  const options: Array<{ id: ThemePreference; label: string; title: string }> = [
    { id: "system", label: "自動", title: "跟隨系統 Follow system" },
    { id: "light", label: "光", title: "淺色 Light" },
    { id: "dark", label: "暗", title: "深色 Dark" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="主題 Theme"
      className="flex shrink-0 rounded-xl border border-border bg-sunken p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          onClick={() => onChange(o.id)}
          className={`rounded-[10px] px-2.5 py-1 text-xs font-medium transition-colors ${
            value === o.id ? "bg-raised text-text shadow-card" : "text-muted hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-sunken px-2 py-2">
      <dd className="font-mono text-lg font-semibold tabular-nums">{value}</dd>
      <dt className="text-[11px] text-faint">{label}</dt>
    </div>
  );
}

function Panel({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "danger" }) {
  return (
    <div
      className={`rounded-2xl border px-4 py-3 text-sm ${
        tone === "danger"
          ? "border-danger/40 bg-danger-soft text-danger"
          : "border-border bg-raised text-muted"
      }`}
    >
      {children}
    </div>
  );
}

function StopCard({
  stop,
  arrivals,
  loading,
  error,
  now,
}: {
  stop: NearbyStop;
  arrivals: Arrival[];
  loading: boolean;
  error: boolean;
  now: number;
}) {
  // One row per service: keep the next two buses at this stop.
  const grouped = useMemo(() => {
    const map = new Map<string, Arrival[]>();
    for (const a of arrivals) {
      const key = serviceKey(a.service);
      const list = map.get(key);
      if (list) list.push(a);
      else map.set(key, [a]);
    }
    return [...map.entries()]
      .map(([key, list]) => ({ key, list: sortArrivals(list).slice(0, 2) }))
      .sort((a, b) => {
        const ta = a.list[0]?.etaIso ? Date.parse(a.list[0].etaIso) : Infinity;
        const tb = b.list[0]?.etaIso ? Date.parse(b.list[0].etaIso) : Infinity;
        return ta - tb;
      });
  }, [arrivals]);

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-raised shadow-card">
      <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="min-w-0 truncate text-sm font-semibold">
          {stop.name.tc || stop.name.en}
          {stop.name.tc && stop.name.en && (
            <span className="ml-1.5 font-normal text-faint">{stop.name.en}</span>
          )}
        </h2>
        <span className="shrink-0 font-mono text-xs tabular-nums text-faint">{Math.round(stop.distanceM)} m</span>
      </div>

      {loading && <p className="px-4 py-3 text-sm text-muted">載入中… Loading…</p>}
      {error && <p className="px-4 py-3 text-sm text-danger">到站資料暫時無法取得 Temporary error</p>}
      {!loading && !error && grouped.length === 0 && (
        <p className="px-4 py-3 text-sm text-muted">暫無班次 No service right now</p>
      )}

      <ul className="divide-y divide-border">
        {grouped.map(({ key, list }) => (
          <ArrivalRow key={key} list={list} now={now} />
        ))}
      </ul>
    </section>
  );
}

function ArrivalRow({ list, now }: { list: Arrival[]; now: number }) {
  const first = list[0];
  if (!first) return null;
  const minutes = minutesUntil(first.etaIso, new Date(now));
  const clock = first.etaIso
    ? new Date(first.etaIso).toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Hong_Kong",
      })
    : null;

  const service = first.service;
  const routeLabel =
    service.kind === "gmb" ? (service.routeCode ?? "—") : service.route;
  const operator = service.operator;

  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <span className="flex w-14 shrink-0 items-center justify-center rounded-lg bg-accent-soft px-1 py-1 font-mono text-sm font-bold text-accent">
        {routeLabel}
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {first.destination.tc || first.destination.en || "—"}
        </p>
        <p className="truncate text-xs text-faint">
          {operator}
          {first.state === "scheduled" && " · 原定班次 scheduled"}
          {first.state === "no-signal" && " · 訊號未回傳 no signal"}
          {first.remark?.tc && first.state !== "scheduled" && ` · ${first.remark.tc}`}
        </p>
      </div>

      <div className="shrink-0 text-right">
        {minutes === null ? (
          <span className="text-sm font-medium text-faint">—</span>
        ) : minutes <= 0 ? (
          <span className="text-sm font-semibold text-live">到站 Arriving</span>
        ) : (
          <span className="font-mono text-xl font-semibold leading-none tabular-nums">
            {minutes}
            <span className="ml-0.5 text-xs font-normal text-muted">min</span>
          </span>
        )}
        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-faint">
          {clock ?? "—"}
          {list[1]?.etaIso && (
            <span className="ml-1.5">
              ·{" "}
              {new Date(list[1].etaIso).toLocaleTimeString("en-GB", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Hong_Kong",
              })}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}
