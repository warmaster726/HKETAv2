// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  focusManager,
} from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { serviceKey, type Pin, type StopRef } from "@hkbus/core";
import * as api from "../src/api.js";
import type { StopIndex } from "../src/data/stopIndex.js";
import { fetchLineAtStop } from "../src/data/lines.js";
import {
  fetchSavedFeed,
  savedNativeStop,
  savedStopKey,
  uniqueSavedStops,
  savedStopOptions,
  savedLineState,
  SavedFeedTimeout,
  SavedPartialError,
  savedFeedTimeoutMs,
  useSavedLines,
} from "../src/data/savedLines.js";

const names = { en: "Saved Stop", tc: "已儲存車站", sc: null };
function pin(id: string, route = "1", stopId = "native"): Pin {
  return {
    id,
    service: { kind: "kmb", operator: "KMB", route, direction: "O", serviceType: 1 },
    stop: { operator: "KMB", stopId },
    stopName: names,
    destination: null,
    createdAt: "2026-11-01T00:00:00Z",
  };
}
const index: StopIndex = {
  generatedAt: "",
  counts: {},
  stops: [],
  byKey: new Map(),
  gmbRoutes: [],
  gmbByKey: new Map(),
  ctbStopRoutes: {
    "001111": [
      { route: "1", dir: "O" },
      { route: "11", dir: "O" },
    ],
  },
  ctbByRoute: new Map(),
  nlbStopRoutes: {},
  nlbByRouteId: new Map(),
};
const eta = (route = "1", extra = {}) => ({
  co: "KMB",
  route,
  dir: "O",
  service_type: 1,
  seq: 1,
  eta_seq: 1,
  eta: "2026-11-01T12:05:00+08:00",
  dest_en: `Destination ${route}`,
  dest_tc: `目的地 ${route}`,
  ...extra,
});
const envelope = (data: unknown[] = []) => ({
  type: "ETA",
  version: "2.0",
  generated_timestamp: "2026-11-01T12:00:00+08:00",
  data,
});
const clients: QueryClient[] = [];
const unsubscribes: (() => void)[] = [];
let root: Root | undefined;
function client() {
  const c = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  clients.push(c);
  return c;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  if (root) {
    act(() => root!.unmount());
    root = undefined;
  }
  unsubscribes.splice(0).forEach((stop) => stop());
  await Promise.all(clients.map((c) => c.cancelQueries()));
  clients.splice(0).forEach((c) => c.clear());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  focusManager.setFocused(undefined);
});
function Harness({
  pins,
  directory,
  directoryFailed,
  onState,
}: {
  pins: Pin[];
  directory: StopIndex | undefined;
  directoryFailed: boolean;
  onState: (state: ReturnType<typeof useSavedLines>) => void;
}) {
  const state = useSavedLines(pins, directory, directoryFailed);
  onState(state);
  return createElement(
    "div",
    null,
    state
      .map((s) => (s.loading ? "waiting" : s.error ? "error" : s.line ? "ready" : "empty"))
      .join(","),
  );
}
function mount(
  c: QueryClient,
  pins: Pin[],
  directory: StopIndex | undefined,
  directoryFailed = false,
) {
  let state: ReturnType<typeof useSavedLines> = [];
  if (!root) {
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById("root")!);
  }
  act(() =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: c },
        createElement(Harness, {
          pins,
          directory,
          directoryFailed,
          onState: (next) => {
            state = next;
          },
        }),
      ),
    ),
  );
  return () => state;
}

it("groups saved services/directions/variants at one native pole, not by pin ID or route number", () => {
  const pins = [
    pin("one"),
    pin("two", "11"),
    { ...pin("inbound"), service: { ...pin("inbound").service, direction: "I" } } as Pin,
    {
      ...pin("variant"),
      service: { kind: "kmb", operator: "KMB", route: "1", direction: "O", serviceType: 2 },
    } as Pin,
    pin("other-pole", "1", "other"),
  ];
  const before = JSON.stringify(pins);
  expect(uniqueSavedStops(pins)).toEqual([
    { operator: "KMB", stopId: "native" },
    { operator: "KMB", stopId: "other" },
  ]);
  expect(JSON.stringify(pins)).toBe(before);
});
it("never shares different operators or stop IDs, even with the same route number or printed stop name", () => {
  const pins = [
    pin("kmb"),
    { ...pin("ctb"), stop: { operator: "CTB", stopId: "native" } } as Pin,
    pin("opposite", "1", "opposite"),
  ];
  expect(uniqueSavedStops(pins)).toHaveLength(3);
  expect(savedStopKey(pins[0]!.stop)).not.toEqual(savedStopKey(pins[1]!.stop));
});
it("shares the native KMB/LWB stop namespace without rewriting persisted pins", () => {
  const lwb = {
    ...pin("longwin", "A31"),
    service: { kind: "kmb", operator: "LWB", route: "A31", direction: "O", serviceType: 1 },
    stop: { operator: "LWB", stopId: "native" },
  } as Pin;
  const before = JSON.stringify(lwb);
  expect(uniqueSavedStops([pin("kmb"), lwb])).toHaveLength(1);
  expect(savedNativeStop(lwb.stop)).toEqual({ operator: "KMB", stopId: "native" });
  expect(JSON.stringify(lwb)).toBe(before);
});
it("waiting for the stop directory is loading, not no-prediction, and starts automatically when ready", async () => {
  const c = client();
  const pins = [pin("one"), pin("two", "11")];
  const get = vi.spyOn(api, "getJson").mockResolvedValue(envelope([eta(), eta("11")]));
  let state = mount(c, pins, undefined);
  expect(state().every((s) => s.loading)).toBe(true);
  expect(get).not.toHaveBeenCalled();
  state = mount(c, pins, index);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
  expect(get).toHaveBeenCalledTimes(1);
  expect(state().map((s) => s.line?.service)).toHaveLength(2);
  expect(state().every((s) => !s.loading && !s.error && s.line)).toBe(true);
});
it("a directory failure is an error for the saved board rather than endless startup waiting", () => {
  const c = client();
  const get = vi.spyOn(api, "getJson");
  const state = mount(c, [pin("one")], undefined, true);
  expect(state()[0]).toMatchObject({ loading: false, error: true, line: null });
  expect(get).not.toHaveBeenCalled();
});
it("a cold saved board issues one request for multiple saved lines at the same native stop", async () => {
  const c = client();
  const get = vi.spyOn(api, "getJson").mockResolvedValue(envelope([eta(), eta("11")]));
  const pins = [pin("one"), pin("two", "11"), pin("other", "1", "other")];
  const state = mount(c, pins, index);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
  expect(get).toHaveBeenCalledTimes(2);
  expect(state()[0]!.line?.service).toMatchObject({ route: "1" });
  expect(state()[1]!.line?.service).toMatchObject({ route: "11" });
  expect(c.getQueryCache().findAll({ queryKey: ["saved-stop-lines"] })).toHaveLength(2);
});
it("reordering or removing saved rows does not attach the wrong stop response or refetch fresh feeds", async () => {
  const c = client();
  const get = vi.spyOn(api, "getJson").mockResolvedValue(envelope([eta(), eta("11")]));
  const a = pin("a"),
    b = pin("b", "11", "other");
  mount(c, [a, b], index);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
  const state = mount(c, [b, a], index);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  expect(state()[0]!.line!.stop.stopId).toBe("other");
  expect(state()[1]!.line!.stop.stopId).toBe("native");
  expect(get).toHaveBeenCalledTimes(2);
  mount(c, [b], index);
  expect(get).toHaveBeenCalledTimes(2);
});
it("concurrent observers of the same saved native feed deduplicate the in-flight request", async () => {
  const c = client();
  const get = vi.spyOn(api, "getJson").mockResolvedValue(envelope([eta()]));
  const options = savedStopOptions(c, pin("one").stop, index);
  const data = await Promise.all([c.fetchQuery(options), c.fetchQuery(options)]);
  expect(get).toHaveBeenCalledTimes(1);
  expect(data[0]).toEqual(data[1]);
});
it("a stalled first saved request times out and retries successfully without opening another view", async () => {
  vi.useFakeTimers();
  const c = client();
  let native!: AbortSignal;
  const get = vi
    .spyOn(api, "getJson")
    .mockImplementationOnce((_url, signal) => {
      native = signal!;
      return new Promise(() => {});
    })
    .mockResolvedValue(envelope([eta(), eta("11")]));
  const load = c.fetchQuery(savedStopOptions(c, pin("one").stop, index));
  await vi.advanceTimersByTimeAsync(16001);
  expect((await load).lines).toHaveLength(2);
  expect(native.aborted).toBe(true);
  expect(get).toHaveBeenCalledTimes(2);
});
it("the saved deadline covers body stalls and settles even if the transport ignores abort", async () => {
  vi.useFakeTimers();
  const c = new AbortController();
  vi.spyOn(api, "getJson").mockImplementation(() => new Promise(() => {}));
  const result = fetchSavedFeed(pin("one").stop, index, c.signal).catch((error) => error);
  await vi.advanceTimersByTimeAsync(15000);
  expect(await result).toBeInstanceOf(SavedFeedTimeout);
  expect(vi.getTimerCount()).toBe(0);
});
it("an initial saved-feed rejection retries automatically rather than becoming successful empty data", async () => {
  vi.useFakeTimers();
  const c = client();
  const get = vi
    .spyOn(api, "getJson")
    .mockRejectedValueOnce(new TypeError("Offline"))
    .mockResolvedValue(envelope([eta()]));
  const key = savedStopKey(pin("one").stop);
  const load = c.fetchQuery(savedStopOptions(c, pin("one").stop, index));
  await vi.advanceTimersByTimeAsync(1);
  expect(c.getQueryData(key)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1000);
  expect((await load).lines).toHaveLength(1);
  expect(get).toHaveBeenCalledTimes(2);
});
it("exhausted saved-feed retries retain prior arrivals and recover on the board own polling", async () => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  const c = client();
  const stop = pin("one").stop;
  const key = savedStopKey(stop);
  const get = vi
    .spyOn(api, "getJson")
    .mockRejectedValueOnce(new Error("Offline"))
    .mockRejectedValueOnce(new Error("Offline"))
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue(envelope([eta()]));
  c.setQueryData(key, { lines: [], failedRoutes: [] });
  const observer = new QueryObserver(c, savedStopOptions(c, stop, index));
  unsubscribes.push(observer.subscribe(() => {}));
  // Mark the fresh cache stale so the saved board starts its normal background read.
  void c.invalidateQueries({ queryKey: key });
  await vi.advanceTimersByTimeAsync(3001);
  expect(get).toHaveBeenCalledTimes(3);
  expect(c.getQueryState(key)?.status).toBe("error");
  expect(c.getQueryData(key)).toEqual({ lines: [], failedRoutes: [] });
  await vi.advanceTimersByTimeAsync(30000);
  expect(get).toHaveBeenCalledTimes(4);
  expect(c.getQueryState(key)?.status).toBe("success");
});
it("publishes reachable Citybus saved lines during partial failure and only marks affected lines as failed", async () => {
  vi.useFakeTimers();
  const c = client();
  const stop: StopRef = { operator: "CTB", stopId: "001111" };
  const one = {
    ...pin("one"),
    stop,
    service: { kind: "ctb", operator: "CTB", route: "1", direction: "O" },
  } as Pin;
  const eleven = {
    ...one,
    id: "eleven",
    service: { kind: "ctb", operator: "CTB", route: "11", direction: "O" },
  } as Pin;
  const get = vi
    .spyOn(api, "getJson")
    .mockResolvedValueOnce({
      failures: ["11:timeout"],
      data: [eta("1", { co: "CTB", stop: "001111" })],
    })
    .mockResolvedValue({
      failures: [],
      data: [eta("1", { co: "CTB", stop: "001111" }), eta("11", { co: "CTB", stop: "001111" })],
    });
  const key = savedStopKey(stop);
  const load = c.fetchQuery(savedStopOptions(c, stop, index));
  await vi.advanceTimersByTimeAsync(1);
  const q = {
    data: c.getQueryData<any>(key),
    isPending: false,
    isError: false,
    failureReason: c.getQueryState(key)?.fetchFailureReason,
    error: null,
  };
  expect(savedLineState(one, q, true)).toMatchObject({ loading: false, error: false });
  expect(savedLineState(eleven, q, true)).toMatchObject({ loading: false, error: true });
  expect(q.data.lines.find((l: any) => l.service.route === "1").arrivals).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await load).failedRoutes).toEqual([]);
  expect(get.mock.calls[1]![0]).toContain("saved_retry=");
  expect(get.mock.calls[1]![0]).toContain("stop=001111");
});
it("a successful empty saved answer is legitimate and is not retried", async () => {
  const c = client();
  const get = vi.spyOn(api, "getJson").mockResolvedValue(envelope());
  const data = await c.fetchQuery(savedStopOptions(c, pin("one").stop, index));
  expect(data).toEqual({ lines: [], failedRoutes: [] });
  expect(get).toHaveBeenCalledTimes(1);
});
it("removing a saved feed cancels it without retry or a late cache write", async () => {
  vi.useFakeTimers();
  const c = client();
  let native!: AbortSignal;
  const get = vi.spyOn(api, "getJson").mockImplementation((_url, signal) => {
    native = signal!;
    return new Promise(() => {});
  });
  const key = savedStopKey(pin("one").stop);
  const load = c.fetchQuery(savedStopOptions(c, pin("one").stop, index)).catch(() => undefined);
  await c.cancelQueries({ queryKey: key });
  await load;
  await vi.advanceTimersByTimeAsync(60000);
  expect(native.aborted).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  expect(c.getQueryData(key)).toBeUndefined();
});
it("already cancelled saved requests never start and timers/listeners are cleaned after success", async () => {
  vi.useFakeTimers();
  const get = vi.spyOn(api, "getJson").mockResolvedValue(envelope());
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(fetchSavedFeed(pin("one").stop, index, cancelled.signal)).rejects.toHaveProperty(
    "name",
    "AbortError",
  );
  expect(get).not.toHaveBeenCalled();
  const parent = new AbortController();
  let native!: AbortSignal;
  get.mockImplementation(async (_url, signal) => {
    native = signal!;
    return envelope() as any;
  });
  await fetchSavedFeed(pin("one").stop, index, parent.signal);
  expect(vi.getTimerCount()).toBe(0);
  parent.abort();
  expect(native.aborted).toBe(false);
});
it("Citybus saved deadlines allow every legitimate batch wave rather than timing out after the first wave", () => {
  const many = {
    ...index,
    ctbStopRoutes: {
      "001111": Array.from({ length: 13 }, (_, i) => ({ route: String(i), dir: "O" as const })),
    },
  };
  expect(savedFeedTimeoutMs({ operator: "CTB", stopId: "001111" }, many)).toBe(29000);
  expect(savedFeedTimeoutMs(pin("one").stop, index)).toBe(15000);
});
it("the shared response still selects exact bound/service type/native journey for each pin", async () => {
  const c = client();
  vi.spyOn(api, "getJson").mockResolvedValue(
    envelope([eta(), eta("1", { dir: "I" }), eta("1", { service_type: 2 })]),
  );
  const data = await c.fetchQuery(savedStopOptions(c, pin("one").stop, index));
  for (const line of data.lines) {
    const exact = { ...pin("exact"), service: line.service };
    const state = savedLineState(
      exact,
      { data, isPending: false, isError: false, error: null, failureReason: null },
      true,
    );
    expect(serviceKey(state.line!.service)).toBe(serviceKey(exact.service));
  }
  const wrong = {
    ...pin("wrong"),
    service: { kind: "kmb", operator: "KMB", route: "1", direction: "O", serviceType: 3 },
  } as Pin;
  expect(
    savedLineState(
      wrong,
      { data, isPending: false, isError: false, error: null, failureReason: null },
      true,
    ).line,
  ).toBeNull();
});
it("the normal non-saved loader retains its original empty/partial behaviour", async () => {
  vi.spyOn(api, "getJson").mockResolvedValue({ failures: ["11:timeout"], data: [] });
  expect(await fetchLineAtStop({ operator: "CTB", stopId: "001111" }, index)).toHaveLength(2);
});

it("removing one of two pins at the same pole does not cancel the shared pending saved request", async () => {
  const c = client();
  let resolve!: (value: unknown) => void;
  let signal!: AbortSignal;
  const get = vi.spyOn(api, "getJson").mockImplementation((_url, abort) => {
    signal = abort!;
    return new Promise((r) => {
      resolve = r;
    }) as Promise<never>;
  });
  const one = pin("one"),
    two = pin("two", "11");
  mount(c, [one, two], index);
  const state = mount(c, [two], index);
  expect(signal.aborted).toBe(false);
  await act(async () => {
    resolve(envelope([eta(), eta("11")]));
    await new Promise((r) => setTimeout(r, 15));
  });
  expect(get).toHaveBeenCalledTimes(1);
  expect(state()[0]!.line?.service).toMatchObject({ route: "11" });
});
it.each([
  { kind: "gmb", operator: "GMB", routeId: 7, routeSeq: 1, routeCode: "1" },
  { kind: "gmb", operator: "GMB", routeId: 7, routeSeq: 2, routeCode: "1" },
  { kind: "nlb", operator: "NLB", route: "1", direction: "O", routeId: 10 },
  { kind: "nlb", operator: "NLB", route: "1", direction: "O", routeId: 11 },
] as const)("shared saved feeds preserve the exact native journey: %j", (service) => {
  const own = { ...pin("own"), service } as Pin;
  const wrong = {
    ...service,
    ...(service.kind === "gmb"
      ? { routeSeq: service.routeSeq === 1 ? 2 : 1 }
      : { routeId: service.routeId + 1 }),
  };
  const lines = [
    { service: wrong, key: "wrong" },
    { service, key: "right" },
  ] as any;
  const state = savedLineState(
    own,
    {
      data: { lines, failedRoutes: [] },
      isPending: false,
      isError: false,
      failureReason: null,
      error: null,
    },
    true,
  );
  expect(state.line?.key).toBe("right");
});
