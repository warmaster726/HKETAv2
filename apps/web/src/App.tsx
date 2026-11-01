import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  minutesUntil,
  pinKey,
  type Arrival,
  type Operator,
} from "@hkbus/core";
import { useTheme, type ThemePreference } from "./theme.js";
import { gmbResolver, loadStopIndex, selectQueryStops } from "./data/stopIndex.js";
import { fetchPinDepartures, fetchStopDepartures, type Departure } from "./data/arrivals.js";
import { makePin, usePins } from "./data/pins.js";

/** Central Ferry Piers — a sane default so the board is useful before GPS. */
const DEFAULT_LOCATION = { lat: 22.286355, lng: 114.159735, label: "中環碼頭 Central Ferry Piers" };
const ETA_POLL_MS = 30_000;
const SEARCH_RADIUS_M = 500;

/**
 * Real-time only by default.
 *
 * Requirement: this app shows the operators' *predicted arrival times*, not the
 * timetable. Some feeds annotate a row as timetable-derived (KMB "Scheduled Bus" /
 * 原定班次, GMB "未開出" / "Scheduled") because the bus has not reported yet — those
 * rows are hidden unless the user explicitly opts in, and are never rendered as a
 * live countdown when they are shown.
 */
const REALTIME_PREF_KEY = "hkbus.realtimeOnly";

function readRealtimePref(): boolean {
  try {
    const v = localStorage.getItem(REALTIME_PREF_KEY);
    if (v === "0") return false;
    if (v === "1") return true;
  } catch {
    /* storage blocked */
  }
  return true;
}

/** Only timetable-derived *times* are filtered; status-only rows carry no time. */
function isPredicted(arrival: Arrival): boolean {
  return arrival.state !== "scheduled";
}

const OPERATOR_LABEL: Record<Operator, string> = {
  KMB: "九巴",
  LWB: "龍運",
  CTB: "城巴",
  GMB: "小巴",
};

export default function App() {
  const { pref, setPref } = useTheme();
  const [position, setPosition] = useState({ ...DEFAULT_LOCATION, source: "default" as "default" | "gps" });
  const [locError, setLocError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [filter, setFilter] = useState<"all" | Operator>("all");
  const [realtimeOnly, setRealtimeOnly] = useState(readRealtimePref);

  useEffect(() => {
    try {
      localStorage.setItem(REALTIME_PREF_KEY, realtimeOnly ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [realtimeOnly]);

  // One ticker drives every countdown so all rows stay consistent with each other.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const indexQuery = useQuery({
    queryKey: ["stop-index"],
    queryFn: ({ signal }) => loadStopIndex(signal),
    staleTime: 12 * 60 * 60 * 1000,
  });
  const index = indexQuery.data;

  const nearby = useMemo(
    () => (index ? selectQueryStops(index, position, { maxMeters: SEARCH_RADIUS_M, maxStops: 6 }) : []),
    [index, position],
  );

  const { pins, add: addPin, remove: removePin, has: hasPin } = usePins();

  const stopQueries = useQueries({
    queries: nearby.map((stop) => ({
      queryKey: ["dep", stop.operator, stop.stopId],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchStopDepartures(stop, index!, signal),
      enabled: Boolean(index),
      refetchInterval: ETA_POLL_MS,
      staleTime: 15_000,
    })),
  });

  const pinQueries = useQueries({
    queries: pins.map((pin) => ({
      queryKey: ["pin-dep", pin.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchPinDepartures(pin, index!, signal),
      enabled: Boolean(index),
      refetchInterval: ETA_POLL_MS,
      staleTime: 15_000,
    })),
  });

  /** Pinned (service @ stop) keys, so the nearby list doesn't repeat them. */
  const pinnedKeys = useMemo(
    () => new Set(pins.map((p) => pinKey(p.service, p.stop))),
    [pins],
  );

  /** Operators whose feed failed for a nearby stop — never hide this silently. */
  const failedStops = useMemo(
    () =>
      nearby
        .map((stop, i) => ({ stop, failed: stopQueries[i]?.isError ?? false }))
        .filter((x) => x.failed)
        .map((x) => x.stop.operator),
    [nearby, stopQueries],
  );

  /**
   * One row per (service x stop): feeds return up to 3 ETAs for the same bus
   * service, which would otherwise render as duplicate rows (and duplicate keys).
   * The second bus is shown as a "then HH:MM" trailing time instead.
   */
  const { nearbyDepartures, departureCount, hiddenScheduled } = useMemo(() => {
    const groups = new Map<string, Departure[]>();
    let hidden = 0;
    for (const d of stopQueries.flatMap((q) => q.data ?? [])) {
      const key = pinKey(d.arrival.service, d.arrival.stop);
      if (pinnedKeys.has(key)) continue;
      if (filter !== "all" && !operatorMatches(d.arrival.service.operator, filter)) continue;
      if (realtimeOnly && !isPredicted(d.arrival)) {
        hidden += 1;
        continue;
      }
      const group = groups.get(key);
      if (group) group.push(d);
      else groups.set(key, [d]);
    }
    const all = [...groups.entries()]
      .map(([key, list]) => ({ key, first: list[0]!, following: list[1] ?? null }))
      .sort((a, b) => byEta(a.first, b.first));
    return {
      nearbyDepartures: all.slice(0, 30),
      departureCount: all.length,
      hiddenScheduled: hidden,
    };
  }, [stopQueries, pinnedKeys, filter, realtimeOnly]);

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

  const togglePin = useCallback(
    async (d: Departure) => {
      const key = pinKey(d.arrival.service, d.arrival.stop);
      if (hasPin(key)) {
        await removePin(key);
        return;
      }
      if (!d.stopInfo) return;
      await addPin(makePin(d.arrival.service, d.stopInfo, d.arrival.destination));
    },
    [addPin, removePin, hasPin],
  );

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4 px-4 py-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">附近巴士到站</h1>
          <p className="text-sm text-muted">Nearby bus &amp; minibus arrivals</p>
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

        {locError && <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">{locError}</p>}

        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          <Stat label="附近站" value={index ? String(nearby.length) : "—"} />
          <Stat label="實時班次" value={String(departureCount)} />
          <Stat label="已儲存" value={String(pins.length)} />
        </dl>
      </section>

      <FilterChips
        value={filter}
        onChange={setFilter}
        realtimeOnly={realtimeOnly}
        onToggleRealtime={() => setRealtimeOnly((v) => !v)}
        hiddenScheduled={hiddenScheduled}
      />

      {/* ---------------------------------------------------------- saved pins */}
      {pins.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-border bg-raised shadow-card">
          <SectionHeader title="已儲存 Saved" hint={`${pins.length} 條路線`} />
          <ul className="divide-y divide-border">
            {pins.map((pin, i) => {
              const all = pinQueries[i]?.data ?? [];
              const departure = (realtimeOnly ? all.filter((d) => isPredicted(d.arrival)) : all)[0];
              return (
                <li key={pin.id}>
                  <DepartureRow
                    service={pin.service}
                    destination={pin.destination}
                    stopName={pin.stopName}
                    distanceM={null}
                    arrival={departure?.arrival ?? null}
                    loading={pinQueries[i]?.isLoading ?? false}
                    error={pinQueries[i]?.isError ?? false}
                    now={now}
                    pinned
                    onTogglePin={() => void removePin(pin.id)}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ----------------------------------------------------- nearby departures */}
      <section className="overflow-hidden rounded-2xl border border-border bg-raised shadow-card">
        <SectionHeader
          title="附近到站 Nearby"
          hint={
            index
              ? `${nearby.length} 個站 · ${SEARCH_RADIUS_M} m 內`
              : "載入站點資料…"
          }
        />

        {indexQuery.isError && (
          <p className="px-4 py-3 text-sm text-danger">
            站點資料載入失敗 Unable to load stop directory
          </p>
        )}
        {indexQuery.isLoading && <p className="px-4 py-3 text-sm text-muted">Loading…</p>}
        {failedStops.length > 0 && (
          <p className="border-b border-border bg-warn-soft px-4 py-2 text-xs text-warn">
            {[...new Set(failedStops)].join("、")} 到站資料暫時無法取得 — feed unavailable
            {failedStops.includes("CTB") && " （城巴須經 relay，見 docs/02）"}
          </p>
        )}
        {index && nearby.length === 0 && (
          <p className="px-4 py-3 text-sm text-muted">此範圍內未找到站點 No stops nearby</p>
        )}

        <ul className="divide-y divide-border">
          {nearbyDepartures.map(({ key, first, following }) => (
            <li key={key}>
              <DepartureRow
                service={first.arrival.service}
                destination={first.arrival.destination}
                stopName={first.stopName}
                distanceM={first.distanceM}
                arrival={first.arrival}
                following={following?.arrival ?? null}
                loading={false}
                error={false}
                now={now}
                pinned={hasPin(key)}
                onTogglePin={() => void togglePin(first)}
              />
            </li>
          ))}
        </ul>

        {index && nearby.length > 0 && nearbyDepartures.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-muted">
            {Object.values(stopQueries).some((q) => q.isLoading)
              ? "正在查詢到站時間… Fetching arrivals…"
              : "暫無班次 No service right now"}
          </p>
        )}
      </section>

      <footer className="mt-auto space-y-2 pt-2 text-center text-xs text-faint">
        <p>
          顯示的是營運商發佈的<strong className="font-semibold">實時到站預測</strong>，非時間表。原定班次（營運商尚未收到車輛報告）預設隱藏。
        </p>
        <p>
          資料來源：資料一線通 DATA.GOV.HK（九巴、龍運、城巴、綠色小巴）。城巴為逐線查詢，附近站最多 8 條路線；已儲存路線不受此限。
        </p>
        <p>Data: DATA.GOV.HK open data. Unofficial client — arrivals are indicative only.</p>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------- helpers -- */

function operatorMatches(operator: Operator, filter: Operator): boolean {
  if (filter === "KMB") return operator === "KMB" || operator === "LWB";
  return operator === filter;
}

function byEta(a: Departure, b: Departure): number {
  const ta = a.arrival.etaIso ? Date.parse(a.arrival.etaIso) : Number.POSITIVE_INFINITY;
  const tb = b.arrival.etaIso ? Date.parse(b.arrival.etaIso) : Number.POSITIVE_INFINITY;
  return ta - tb;
}

/* ------------------------------------------------------------------- pieces --- */

function ThemeSwitch({ value, onChange }: { value: ThemePreference; onChange: (v: ThemePreference) => void }) {
  const options: Array<{ id: ThemePreference; label: string; title: string }> = [
    { id: "system", label: "自動", title: "跟隨系統 Follow system" },
    { id: "light", label: "光", title: "淺色 Light" },
    { id: "dark", label: "暗", title: "深色 Dark" },
  ];
  return (
    <div role="radiogroup" aria-label="主題 Theme" className="flex shrink-0 rounded-xl border border-border bg-sunken p-0.5">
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

function FilterChips({
  value,
  onChange,
  realtimeOnly,
  onToggleRealtime,
  hiddenScheduled,
}: {
  value: "all" | Operator;
  onChange: (v: "all" | Operator) => void;
  realtimeOnly: boolean;
  onToggleRealtime: () => void;
  hiddenScheduled: number;
}) {
  const chips: Array<{ id: "all" | Operator; label: string }> = [
    { id: "all", label: "全部 All" },
    { id: "KMB", label: "九巴/龍運" },
    { id: "CTB", label: "城巴" },
    { id: "GMB", label: "小巴" },
  ];
  return (
    <div className="space-y-2">
      <div className="flex gap-2 overflow-x-auto pb-0.5" role="group" aria-label="營運商篩選 Filter by operator">
        {chips.map((c) => (
          <button
            key={c.id}
            onClick={() => onChange(c.id)}
            aria-pressed={value === c.id}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              value === c.id
                ? "border-accent bg-accent-soft text-accent"
                : "border-border bg-raised text-muted hover:text-text"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-faint">
          {realtimeOnly ? "只顯示營運商實時預測" : "實時預測 + 原定班次"}
        </span>
        <button
          type="button"
          onClick={onToggleRealtime}
          aria-pressed={realtimeOnly}
          className={`shrink-0 rounded-full border px-2.5 py-1 font-medium transition-colors ${
            realtimeOnly
              ? "border-live/40 bg-live-soft text-live"
              : "border-warn/40 bg-warn-soft text-warn"
          }`}
        >
          {realtimeOnly
            ? hiddenScheduled > 0
              ? `實時 · 隱藏 ${hiddenScheduled} 班原定`
              : "實時"
            : "顯示原定班次中"}
        </button>
      </div>
    </div>
  );
}

function SectionHeader({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      <span className="shrink-0 text-xs text-faint">{hint}</span>
    </div>
  );
}

const BADGE_STYLE: Record<Operator, string> = {
  KMB: "bg-danger-soft text-danger",
  LWB: "bg-warn-soft text-warn",
  CTB: "bg-accent-soft text-accent",
  GMB: "bg-live-soft text-live",
};

function DepartureRow({
  service,
  destination,
  stopName,
  distanceM,
  arrival,
  following = null,
  loading,
  error,
  now,
  pinned,
  onTogglePin,
}: {
  service: Departure["arrival"]["service"];
  destination: Departure["arrival"]["destination"] | null;
  stopName: { en: string; tc: string };
  distanceM: number | null;
  arrival: Arrival | null;
  following?: Arrival | null;
  loading: boolean;
  error: boolean;
  now: number;
  pinned: boolean;
  onTogglePin: () => void;
}) {
  const isScheduled = arrival?.state === "scheduled";
  // A timetable-derived time must never be styled as a live countdown.
  const minutes = arrival && !isScheduled ? minutesUntil(arrival.etaIso, new Date(now)) : null;
  const clock =
    arrival?.etaIso != null
      ? new Date(arrival.etaIso).toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Hong_Kong",
        })
      : null;

  const operator = service.operator;
  const routeLabel = service.kind === "gmb" ? (service.routeCode ?? "—") : service.route;
  const dest = destination ?? arrival?.destination ?? { en: "", tc: "" };

  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <span
        className={`flex w-14 shrink-0 items-center justify-center rounded-lg px-1 py-1 font-mono text-sm font-bold ${BADGE_STYLE[operator]}`}
      >
        {routeLabel}
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {dest.tc || dest.en || "—"}
          <span className="ml-1.5 text-xs font-normal text-faint">{OPERATOR_LABEL[operator]}</span>
        </p>
        <p className="truncate text-xs text-faint">
          {stopName.tc || stopName.en}
          {distanceM !== null && ` · ${Math.round(distanceM)} m`}
          {arrival?.state === "scheduled" && " · 原定班次"}
          {arrival?.state === "no-signal" && !loading && " · 訊號未回傳"}
          {arrival?.state === "suspended" && " · 暫停 suspended"}
          {arrival?.remark?.tc && arrival.state === "live" && ` · ${arrival.remark.tc}`}
          {error && " · 暫時無法取得"}
        </p>
      </div>

      <div className="shrink-0 text-right">
        {loading ? (
          <span className="text-sm text-faint">…</span>
        ) : isScheduled ? (
          <span className="text-xs font-semibold uppercase tracking-wide text-warn">原定</span>
        ) : minutes === null ? (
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
          {!isScheduled && following?.etaIso && (
            <span className="ml-1">
              ·{" "}
              {new Date(following.etaIso).toLocaleTimeString("en-GB", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Hong_Kong",
              })}
            </span>
          )}
        </p>
      </div>

      <button
        type="button"
        onClick={onTogglePin}
        aria-pressed={pinned}
        aria-label={pinned ? "移除儲存 Remove saved route" : "儲存此路線 Save this route"}
        title={pinned ? "移除儲存" : "儲存此路線"}
        className={`shrink-0 rounded-lg px-1.5 py-1 text-base leading-none transition-colors ${
          pinned ? "text-warn" : "text-faint hover:text-text"
        }`}
      >
        {pinned ? "★" : "☆"}
      </button>
    </div>
  );
}
