// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  expandRouteRow,
  parseKmbStopEta,
  parseCtbStopEta,
  parseNlbStopEta,
  upcomingOnly,
  isSpecialVariant,
  isStandardVariant,
  type Arrival,
  type RouteEntry,
  type RawRouteRow,
  type ServiceRef,
} from "@hkbus/core";
import { buildLines } from "@hkbus/domain";
import {
  markArrivalOnly,
  presentArrivals,
  scopedStopLines,
  type LineGroup,
} from "../src/data/lines.js";
import {
  departureAnchorStopKey,
  departureForFollowing,
  departureTimeForFollowing,
  entryForDeparture,
  localDepartureInstanceIdAtPatternOrigin,
} from "../src/data/departure.js";
import { nlbJourneysAt, type StopIndex } from "../src/data/stopIndex.js";
import { lineMarks, entryMarks } from "../src/lineLabels.js";
import { StopLineRow } from "../src/views/StopDetailView.js";
import { LanguageProvider } from "../src/i18n.js";
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const catalogue: RouteEntry[] = read("../../../data/routes.index.json").routes.map(
  (r: RawRouteRow) => expandRouteRow(r),
);
const samples = read("../../../packages/core/test/fixtures/journey-evidence.json").samples;
const sample = (name: string) => samples.find((s: { case: string }) => s.case === name).payload;
const names = (en: string) => ({ en, tc: en, sc: null });
const now = Date.parse("2026-11-10T09:38:40+08:00");
const board = (arrivals: Arrival[], routes = catalogue) =>
  markArrivalOnly(buildLines({ departures: arrivals }), undefined, routes);

it("uses the origin-confirmed context in the stop-board pattern resolver for the exact mid-stop event", () => {
  const ordinary: RouteEntry = {
    operator: "KMB",
    code: "CONTEXT",
    direction: "O",
    serviceType: 1,
    stops: ["A", "M", "Z"],
    origin: names("A"),
    destination: names("Z"),
  };
  const shortWorking: RouteEntry = { ...ordinary, serviceType: 2 };
  const etaIso = "2026-11-10T10:15:00+08:00";
  const first: Arrival = {
    service: { kind: "kmb", operator: "KMB", route: "CONTEXT", direction: "O", serviceType: 1 },
    stop: { operator: "KMB", stopId: "M" },
    seq: 2,
    etaSeq: 1,
    etaIso,
    destination: names("Z"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  const second = { ...first, service: { ...first.service, serviceType: 2 } as Arrival["service"] };
  const stop = { operator: "KMB" as const, stopId: "M" };
  const departureInstanceId = "local-departure:origin-confirmed";
  const result = scopedStopLines(
    [{ pole: stop, own: true, jointKeys: [] }],
    [[...buildLines({ departures: [first, second] })]],
    undefined,
    [ordinary, shortWorking],
    {
      departureInstanceId,
      entry: shortWorking,
      stop,
      seq: 2,
      callOrdinal: 2,
      atMs: Date.parse(etaIso),
    },
  );
  expect(result[0]?.arrivals[0]?.resolution).toMatchObject({
    status: "resolved",
    resolutionSource: "local-follow",
    entry: shortWorking,
    departureInstanceId,
  });
});

it("preserves an origin-confirmed local ID when following the same event from a mid-stop board", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "MIDSTOP",
    direction: "O",
    serviceType: 2,
    stops: ["A", "M", "Z"],
    origin: names("A"),
    destination: names("Z"),
  };
  const departureInstanceId = "local-departure:origin-confirmed";
  const observation: Arrival = {
    service: { kind: "kmb", operator: "KMB", route: "MIDSTOP", direction: "O", serviceType: 2 },
    stop: { operator: "KMB", stopId: "M" },
    seq: 2,
    etaSeq: 1,
    etaIso: "2026-11-10T10:15:00+08:00",
    destination: names("Z"),
    remark: null,
    state: "live",
    dataTimestamp: null,
    resolution: {
      status: "resolved",
      candidates: [entry],
      siblings: [entry],
      entry,
      resolutionSource: "local-follow",
      departureInstanceId,
      arrivalOnly: false,
    },
  };
  expect(entryForDeparture(observation, [entry], null)).toBe(entry);
  expect(departureForFollowing(observation, [entry], null)).toMatchObject({
    entry,
    departureInstanceId,
    arrival: { seq: 2 },
  });
});

it("uses the origin-confirmed context in the stop-board pattern resolver for the exact scheduled mid-stop event", () => {
  // KMB fixed-time journeys are advertised as 'Scheduled Bus' rows and the timetable feeds
  // publish the same timestamp at every call; Step 4 does not require a live prediction.
  const ordinary: RouteEntry = {
    operator: "KMB",
    code: "SCHEDCTX",
    direction: "O",
    serviceType: 1,
    stops: ["A", "M", "Z"],
    origin: names("A"),
    destination: names("Z"),
  };
  const shortWorking: RouteEntry = { ...ordinary, serviceType: 2 };
  const etaIso = "2026-11-10T10:15:00+08:00";
  const first: Arrival = {
    service: { kind: "kmb", operator: "KMB", route: "SCHEDCTX", direction: "O", serviceType: 1 },
    stop: { operator: "KMB", stopId: "M" },
    seq: 2,
    etaSeq: 1,
    etaIso,
    destination: names("Z"),
    remark: names("Scheduled Bus"),
    state: "scheduled",
    dataTimestamp: null,
  };
  const second = { ...first, service: { ...first.service, serviceType: 2 } as Arrival["service"] };
  const stop = { operator: "KMB" as const, stopId: "M" };
  const departureInstanceId = "local-departure:origin-confirmed";
  const result = scopedStopLines(
    [{ pole: stop, own: true, jointKeys: [] }],
    [[...buildLines({ departures: [first, second] })]],
    undefined,
    [ordinary, shortWorking],
    {
      departureInstanceId,
      entry: shortWorking,
      stop,
      seq: 2,
      callOrdinal: 2,
      atMs: Date.parse(etaIso),
    },
  );
  expect(result[0]?.arrivals[0]?.resolution).toMatchObject({
    status: "resolved",
    resolutionSource: "local-follow",
    entry: shortWorking,
    departureInstanceId,
  });
  // The context never blesses a nearby scheduled time: a one-second shift stays unresolved.
  const shifted = { ...first, etaIso: "2026-11-10T10:15:01+08:00" };
  const shiftedSecond = { ...second, etaIso: "2026-11-10T10:15:01+08:00" };
  const miss = scopedStopLines(
    [{ pole: stop, own: true, jointKeys: [] }],
    [[...buildLines({ departures: [shifted, shiftedSecond] })]],
    undefined,
    [ordinary, shortWorking],
    {
      departureInstanceId,
      entry: shortWorking,
      stop,
      seq: 2,
      callOrdinal: 2,
      atMs: Date.parse(etaIso),
    },
  );
  expect(miss[0]?.arrivals[0]?.resolution?.resolutionSource).not.toBe("local-follow");
});

it("preserves an origin-confirmed local ID when following the same scheduled event from a mid-stop board", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "SCHEDMID",
    direction: "O",
    serviceType: 2,
    stops: ["A", "M", "Z"],
    origin: names("A"),
    destination: names("Z"),
  };
  const departureInstanceId = "local-departure:origin-confirmed";
  const observation: Arrival = {
    service: { kind: "kmb", operator: "KMB", route: "SCHEDMID", direction: "O", serviceType: 2 },
    stop: { operator: "KMB", stopId: "M" },
    seq: 2,
    etaSeq: 1,
    etaIso: "2026-11-10T10:15:00+08:00",
    destination: names("Z"),
    remark: names("Scheduled Bus"),
    state: "scheduled",
    dataTimestamp: null,
    resolution: {
      status: "resolved",
      candidates: [entry],
      siblings: [entry],
      entry,
      resolutionSource: "local-follow",
      departureInstanceId,
      arrivalOnly: false,
    },
  };
  expect(entryForDeparture(observation, [entry], null)).toBe(entry);
  expect(departureForFollowing(observation, [entry], null)).toMatchObject({
    entry,
    departureInstanceId,
    arrival: { seq: 2 },
  });
});

it("assigns a local ID at a short-working pattern origin even when its first native call is mid-route", () => {
  const ordinary: RouteEntry = {
    operator: "KMB",
    code: "SHORT",
    direction: "O",
    serviceType: 1,
    origin: names("A"),
    destination: names("Z"),
    stops: ["A", "B", "C", "D"],
  };
  const shortWorking: RouteEntry = {
    ...ordinary,
    serviceType: 2,
    origin: names("B"),
    stops: ["B", "C", "D"],
  };
  const shortCalls = [
    { seq: 42, stop: { operator: "KMB", stopId: "B" } },
    { seq: 43, stop: { operator: "KMB", stopId: "C" } },
    { seq: 44, stop: { operator: "KMB", stopId: "D" } },
  ];
  const anchor = { stopKey: "KMB:B", seq: 42, atMs: now };
  const id = localDepartureInstanceIdAtPatternOrigin(shortWorking, shortCalls, anchor);
  expect(id).toMatch(/^local-departure:/);
  const ordinaryCalls = [
    { seq: 1, stop: { operator: "KMB", stopId: "A" } },
    { seq: 2, stop: { operator: "KMB", stopId: "B" } },
    { seq: 3, stop: { operator: "KMB", stopId: "C" } },
    { seq: 4, stop: { operator: "KMB", stopId: "D" } },
  ];
  expect(
    localDepartureInstanceIdAtPatternOrigin(ordinary, ordinaryCalls, { ...anchor, seq: 2 }),
  ).toBeNull();
  expect(
    localDepartureInstanceIdAtPatternOrigin(shortWorking, shortCalls, { ...anchor, seq: 43 }),
  ).toBeNull();
  expect(
    localDepartureInstanceIdAtPatternOrigin(shortWorking, shortCalls, {
      ...anchor,
      stopKey: "KMB:C",
    }),
  ).toBeNull();
});
function gtfsCopyAtOrigin(etaIso: string): Arrival {
  const standard: Arrival = {
    service: { kind: "kmb", operator: "KMB", route: "84M", direction: "O", serviceType: 1 },
    stop: { operator: "KMB", stopId: "36D7B643B6B5680A" },
    seq: 1,
    etaSeq: 1,
    etaIso,
    destination: names("LOK FU"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  const circular: Arrival = {
    ...standard,
    service: { ...standard.service, serviceType: 2 },
    destination: names("LOK FU, KWONG YUEN & CHEVALIER GARDEN"),
  };
  return { ...standard, alternatives: [standard, circular], journeyAmbiguous: true };
}
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});
function render(line: LineGroup, routes = catalogue, lang = "en", renderNow = now) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("hkbus.lang", lang);
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById("root")!);
  const follow = vi.fn();
  act(() =>
    root.render(
      createElement(
        LanguageProvider,
        null,
        createElement(StopLineRow, {
          line,
          catalogue: routes,
          stopOperator: line.operator,
          now: renderNow,
          expanded: true,
          pinned: false,
          alternate: null,
          onToggle: () => {},
          onPin: () => {},
          onTraceDeparture: follow,
        }),
      ),
    ),
  );
  return { follow, close: () => act(() => root.unmount()) };
}
function followButtons() {
  return [...document.querySelectorAll<HTMLButtonElement>("button[aria-label]")].filter((button) =>
    /^(Follow this departure|沿路線追蹤此班次)/.test(button.getAttribute("aria-label") ?? ""),
  );
}
function expectNoPatternChooser() {
  const text = document.body.textContent ?? "";
  expect(text).not.toContain("Choose a service to follow");
  expect(text).not.toContain("選擇要追蹤的班次");
  expect(
    document.querySelector(
      '[role="group"][aria-label="Choose a service to follow"], [role="group"][aria-label="選擇要追蹤的班次"]',
    ),
  ).toBeNull();
}

it.each(["en", "tc"])("automatically follows each actual 84M service type in %s", (lang) => {
  const lines = board(parseKmbStopEta(sample("KMB84M repeated"), "36D7B643B6B5680A"));
  // One direction, three service types, three termini: a single grouped row. Each actual
  // type keeps its own violet verdict and its own following identity on its own departures.
  expect(lines).toHaveLength(1);
  const line = lines[0]!;
  const marks = lineMarks(line, { catalogue, lang: lang as "en" | "tc" });
  line.arrivals.forEach((arrival, index) => {
    const type = arrival.service.kind === "kmb" ? arrival.service.serviceType : undefined;
    expect(marks.departures[index]!.some((m) => m.special)).toBe(type !== 1);
  });
  for (const [type, seq] of [
    [1, 1],
    [2, 42],
    [3, 18],
  ] as const) {
    const arrival = line.arrivals.find(
      (a) => a.service.kind === "kmb" && a.service.serviceType === type && a.seq === seq,
    )!;
    expect(entryForDeparture(arrival, catalogue, null)?.serviceType).toBe(type);
    if (type !== 1) expect(arrival.arrivalOnly).toBe(true);
  }

  const ui = render(line, catalogue, lang);
  try {
    expectNoPatternChooser();
    const buttons = followButtons();
    expect(buttons.length).toBeGreaterThan(0);
    // The opened grouped row lists every pattern's departures; each type's button follows
    // that type, and wears its violet mark exactly when the type is not the ordinary one.
    const shown = presentArrivals(upcomingOnly(line.arrivals, now), catalogue)
      .filter((arrival) => departureTimeForFollowing(arrival) !== null)
      .slice(0, 5);
    for (const type of [1, 2, 3]) {
      const index = shown.findIndex(
        (a) => a.service.kind === "kmb" && a.service.serviceType === type,
      );
      expect(index).toBeGreaterThanOrEqual(0);
      const button = buttons[index]!;
      expect(button).toBeDefined();
      expect(button.querySelector(".text-special") !== null).toBe(type !== 1);
      ui.follow.mockClear();
      act(() => button.click());
      const selected = ui.follow.mock.calls[0]![1] as Arrival;
      expect(entryForDeparture(selected, catalogue, null)?.serviceType).toBe(type);
    }
  } finally {
    ui.close();
  }
});

it.each(["en", "tc"])(
  "resolves copied KMB ETAs when GTFS uniquely supports one service type in %s",
  (lang) => {
    const line = board(parseKmbStopEta(sample("KMB80 copied"), "17F010FBF594E572"))[0]!;
    const arrival = line.arrivals.find((row) => row.etaIso)!;
    expect(arrival.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "td-gtfs",
      entry: { serviceType: 1 },
      gtfsEvidence: { recommended: { serviceType: 1 } },
    });
    const ui = render(line, catalogue, lang);
    try {
      expectNoPatternChooser();
      expect(followButtons().length).toBeGreaterThan(0);
    } finally {
      ui.close();
    }
  },
);

it.each(["en", "tc"] as const)(
  "uses a unique KMB 80 intermediate GTFS envelope fit to identify the pattern in %s",
  (lang) => {
    const etaIso = "2026-11-19T09:56:15+08:00";
    const standard: Arrival = {
      service: { kind: "kmb", operator: "KMB", route: "80", direction: "O", serviceType: 1 },
      stop: { operator: "KMB", stopId: "C7C1C12D89968698" },
      seq: 13,
      etaSeq: 1,
      etaIso,
      destination: names("KWUN TONG FERRY"),
      remark: names("Scheduled Bus"),
      state: "live",
      dataTimestamp: "2026-11-19T09:33:31+08:00",
    };
    const special: Arrival = {
      ...standard,
      service: { ...standard.service, serviceType: 2 },
      seq: 7,
    };
    const line = board([standard, special])[0]!;
    const arrival = line.arrivals.find((row) => row.etaIso === etaIso)!;
    expect(arrival.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "td-gtfs",
      entry: { serviceType: 1 },
      gtfsEvidence: { recommended: { serviceType: 1 } },
    });
    const ui = render(line, catalogue, lang, Date.parse("2026-11-19T09:50:00+08:00"));
    try {
      expectNoPatternChooser();
      expect(followButtons().length).toBeGreaterThan(0);
    } finally {
      ui.close();
    }
  },
);

it.each(["en", "tc"] as const)(
  "resolves a shared Citybus ETA from one supported GTFS route envelope in %s",
  (lang) => {
    const makeSchedule = (routeId: string, start: number) => ({
      source: "td-pt-headway-gtfs" as const,
      revisionDate: "2026-11-18",
      routeId,
      directionId: "1",
      origin: { operator: "CTB" as const, stopId: "A", sequence: 1 },
      calls: [
        { sequence: 1, stopId: "A" },
        { sequence: 2, stopId: "P" },
        { sequence: 3, stopId: "B" },
      ],
      terminalSequence: 3,
      toleranceSeconds: 180,
      services: [
        {
          serviceId: routeId,
          days: [1],
          startDate: "20260101",
          endDate: "20991231",
          windows: [{ startSeconds: start, endSeconds: start + 3600, headwaySeconds: 900 }],
          maxJourneyDurationSeconds: 1800,
        },
      ],
    });
    const ordinary: RouteEntry = {
      operator: "CTB",
      code: "RANGE",
      direction: "O",
      origin: names("START"),
      destination: names("END"),
      stops: ["A", "P", "B"],
      gtfsSchedule: makeSchedule("range-ordinary", 6 * 3600),
    };
    const alternate: RouteEntry = {
      ...ordinary,
      variant: 1,
      gtfsSchedule: makeSchedule("range-alternate", 8 * 3600),
    };
    const etaIso = "2026-11-02T06:30:00+08:00";
    const arrival: Arrival = {
      service: { kind: "ctb", operator: "CTB", route: "RANGE", direction: "O" },
      stop: { operator: "CTB", stopId: "P" },
      seq: 2,
      etaSeq: 1,
      etaIso,
      destination: names("END"),
      remark: null,
      state: "live",
      dataTimestamp: null,
    };
    const line = board([arrival], [ordinary, alternate])[0]!;
    expect(line.arrivals[0]!.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "td-gtfs",
      entry: ordinary,
      candidates: [ordinary, alternate],
      gtfsEvidence: { recommended: ordinary, basis: "route-envelope" },
    });
    const ui = render(line, [ordinary, alternate], lang, Date.parse(etaIso) - 60_000);
    try {
      expectNoPatternChooser();
      expect(followButtons()).toHaveLength(1);
    } finally {
      ui.close();
    }
  },
);

it.each(["en", "tc"] as const)(
  "shows the special mark and allows following for a native type-2-only downstream KMB 80 call in %s",
  (lang) => {
    const etaIso = "2026-11-19T09:56:15+08:00";
    const special: Arrival = {
      service: { kind: "kmb", operator: "KMB", route: "80", direction: "O", serviceType: 2 },
      stop: { operator: "KMB", stopId: "C7C1C12D89968698" },
      seq: 7,
      etaSeq: 1,
      etaIso,
      destination: names("KWUN TONG FERRY"),
      remark: names("Scheduled Bus"),
      state: "live",
      dataTimestamp: "2026-11-19T09:33:31+08:00",
    };
    const line = board([special])[0]!;
    const arrival = line.arrivals.find((row) => row.etaIso === etaIso)!;
    expect(arrival.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "native",
      entry: { serviceType: 2 },
      candidates: [{ serviceType: 2 }],
    });
    expect(arrival.resolution?.gtfsEvidence).toBeUndefined();
    const mark = lineMarks(line, { catalogue, lang }).departures[
      line.arrivals.indexOf(arrival)
    ]!.find((candidate) => candidate.special);
    expect(mark?.text).toBe(lang === "en" ? "Special trip" : "特別班次");

    const ui = render(line, catalogue, lang, Date.parse("2026-11-19T09:50:00+08:00"));
    try {
      expectNoPatternChooser();
      const buttons = followButtons();
      expect(buttons).toHaveLength(1);
      act(() => buttons[0]!.click());
      const selected = ui.follow.mock.calls[0]![1] as Arrival;
      const following = departureForFollowing(selected, catalogue, line.destination);
      expect(following).toMatchObject({
        entry: { serviceType: 2 },
        arrival: { seq: 7, service: { serviceType: 2 } },
      });
    } finally {
      ui.close();
    }
  },
);

it.each(["en", "tc"] as const)(
  "does not merge a close but distinct route 92 type-2 arrival into type 1 in %s",
  (lang) => {
    const stop = { operator: "KMB" as const, stopId: "E4C26E79F0D6DC5E" }; // shared call: type 1 seq 11, type 2 seq 4
    const common = {
      stop,
      etaSeq: 1,
      destination: names("DIAMOND HILL STATION"),
      remark: names("Scheduled Bus"),
      state: "live" as const,
      dataTimestamp: "2026-11-10T09:38:00+08:00",
    };
    const standard: Arrival = {
      ...common,
      service: { kind: "kmb", operator: "KMB", route: "92", direction: "O", serviceType: 1 },
      seq: 11,
      etaIso: "2026-11-10T09:50:00+08:00",
    };
    const special: Arrival = {
      ...common,
      service: { ...standard.service, serviceType: 2 },
      seq: 4,
      etaIso: "2026-11-10T09:50:30+08:00",
    };
    // The feed has no identical type-1 timestamp for this type-2 departure. A 30-second offset
    // alone is not enough to identify two buses as one copied prediction.
    const fetched = buildLines({ departures: [standard, special] });
    const line = scopedStopLines(
      [{ pole: stop, own: true, jointKeys: [] }],
      [fetched],
      undefined,
      catalogue,
    )[0]!;
    expect(line.arrivals).toHaveLength(2);
    const arrival = line.arrivals.find(
      (row) => row.service.kind === "kmb" && row.service.serviceType === 2,
    )!;
    expect(arrival.etaIso).toBe(special.etaIso);
    expect(arrival.alternatives).toBeUndefined();
    expect(arrival.resolution).toMatchObject({
      status: "resolved",
      resolutionSource: "native",
      entry: { serviceType: 2 },
    });
    const mark = lineMarks(line, { catalogue, lang }).departures[
      line.arrivals.indexOf(arrival)
    ]!.find((candidate) => candidate.special);
    expect(mark?.text).toBe(lang === "en" ? "Special trip" : "特別班次");
    expect(entryForDeparture(arrival, catalogue, line.destination)?.serviceType).toBe(2);

    const ui = render(line, catalogue, lang, now);
    try {
      expectNoPatternChooser();
      const button = followButtons().find((candidate) => candidate.querySelector(".text-special"));
      expect(button).toBeDefined();
      act(() => button!.click());
      const selected = ui.follow.mock.calls[0]![1] as Arrival;
      expect(selected.service).toMatchObject({ route: "92", serviceType: 2 });
      expect(selected.etaIso).toBe(special.etaIso);
      expect(entryForDeparture(selected, catalogue, line.destination)?.serviceType).toBe(2);
    } finally {
      ui.close();
    }
  },
);

it("follows the Citybus-native pattern when its exact call is decisive, even if GTFS says outside-window", () => {
  const schedule = (routeId: string, middleStop: string, departureSeconds: number) => ({
    source: "td-pt-headway-gtfs" as const,
    revisionDate: "2026-11-10",
    routeId,
    directionId: "1",
    origin: { operator: "CTB" as const, stopId: "A", sequence: 1 },
    calls: [
      { sequence: 1, stopId: "A" },
      { sequence: 2, stopId: middleStop },
      { sequence: 3, stopId: "B" },
    ],
    terminalSequence: 3,
    toleranceSeconds: 180,
    services: [
      {
        serviceId: routeId,
        days: [2],
        startDate: "20261110",
        endDate: "20261110",
        windows: [],
        scheduledTrips: [{ departureSeconds, terminalSeconds: departureSeconds + 1800 }],
        maxJourneyDurationSeconds: 1800,
      },
    ],
  });
  const entry: RouteEntry = {
    operator: "CTB",
    code: "SYNTHETIC",
    direction: "O",
    origin: names("START"),
    destination: names("END"),
    stops: ["A", "P", "B"],
    gtfsSchedule: schedule("ctb-native", "P", 6 * 3600),
  };
  const other: RouteEntry = {
    ...entry,
    variant: 1,
    stops: ["A", "Q", "B"],
    gtfsSchedule: schedule("ctb-alternate", "Q", 9 * 3600 + 40 * 60),
  };
  const routes = [entry, other];
  const arrival: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "SYNTHETIC", direction: "O" },
    stop: { operator: "CTB", stopId: "P" },
    seq: 2,
    etaSeq: 1,
    etaIso: "2026-11-10T09:50:00+08:00",
    destination: names("END"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  const line = board([arrival], routes)[0]!;
  const resolved = line.arrivals[0]!;
  expect(resolved.resolution).toMatchObject({
    status: "resolved",
    resolutionSource: "native",
    entry,
    candidates: [entry],
  });
  expect(resolved.resolution?.gtfsEvidence).toBeUndefined();
  const ui = render(line, routes);
  try {
    expectNoPatternChooser();
    const buttons = followButtons();
    expect(buttons).toHaveLength(1);
    act(() => buttons[0]!.click());
    const selected = ui.follow.mock.calls[0]![1] as Arrival;
    expect(entryForDeparture(selected, routes, null)).toBe(entry);
    expect(departureForFollowing(selected, routes, null)?.entry).toBe(entry);
  } finally {
    ui.close();
  }
});

it("offers following for a scheduled-only clock time as well as live ETA departures", () => {
  const entry: RouteEntry = {
    operator: "CTB",
    code: "SCHEDULED",
    direction: "O",
    origin: names("START"),
    destination: names("END"),
    stops: ["A", "P", "B"],
  };
  const etaIso = "2026-11-10T09:50:00+08:00";
  const arrival: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "SCHEDULED", direction: "O" },
    stop: { operator: "CTB", stopId: "P" },
    seq: 2,
    etaSeq: 1,
    etaIso,
    destination: names("END"),
    remark: names("Scheduled Bus"),
    state: "scheduled",
    dataTimestamp: null,
  };
  const line = board([arrival], [entry])[0]!;
  const ui = render(line, [entry]);
  try {
    expect(departureTimeForFollowing(arrival)).toBe(Date.parse(etaIso));
    const buttons = followButtons();
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.getAttribute("aria-label")).toContain("09:50");
    act(() => buttons[0]!.click());
    const selected = ui.follow.mock.calls[0]![1] as Arrival;
    expect(selected.state).toBe("scheduled");
    expect(selected.etaIso).toBe(etaIso);
    expect(departureTimeForFollowing(selected)).toBe(Date.parse(etaIso));
  } finally {
    ui.close();
  }
});

it("keeps LWB stop departures followable using the KMB route-stop namespace", () => {
  const entry: RouteEntry = {
    operator: "KMB",
    code: "LWB-SYNTHETIC",
    direction: "O",
    serviceType: 1,
    origin: names("START"),
    destination: names("END"),
    stops: ["A", "P", "B"],
  };
  const arrival: Arrival = {
    service: { kind: "kmb", operator: "LWB", route: entry.code, direction: "O", serviceType: 1 },
    stop: { operator: "LWB", stopId: "P" },
    seq: 2,
    etaSeq: 1,
    etaIso: "2026-11-10T09:50:00+08:00",
    destination: names("END"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  const line = board([arrival], [entry])[0]!;
  const ui = render(line, [entry]);
  try {
    const buttons = followButtons();
    expect(buttons).toHaveLength(1);
    act(() => buttons[0]!.click());
    const selected = ui.follow.mock.calls[0]![1] as Arrival;
    expect(selected.service.operator).toBe("LWB");
    expect(departureAnchorStopKey(entry, selected)).toBe("KMB:P");
  } finally {
    ui.close();
  }
});

it("keeps all-outside KMB duplicate candidates ambiguous and disables following", () => {
  const etaIso = "2026-11-02T18:45:00+08:00";
  const line = board([gtfsCopyAtOrigin(etaIso)])[0]!;
  const arrival = line.arrivals[0]!;
  expect(arrival.resolution).toMatchObject({
    status: "ambiguous",
    entry: null,
    gtfsEvidence: { recommended: null },
  });
  const ui = render(line, catalogue, "en", Date.parse("2026-11-02T19:40:00+08:00"));
  try {
    expect(followButtons()).toHaveLength(0);
  } finally {
    ui.close();
  }
});

it("service filters retain a unique schedule-resolved pattern alongside a distinct-time native departure", () => {
  const special = gtfsCopyAtOrigin("2026-11-02T19:45:00+08:00");
  const standard: Arrival = {
    ...special,
    service: { kind: "kmb", operator: "KMB", route: "84M", direction: "O", serviceType: 1 },
    alternatives: undefined,
    journeyAmbiguous: false,
    etaIso: "2026-11-02T08:00:00+08:00",
    destination: names("LOK FU"),
  };
  const line = board([special, standard])[0]!;
  expect(
    line.arrivals.map((arrival) => entryForDeparture(arrival, catalogue, null)?.serviceType),
  ).toEqual([1, 2]);
  const ui = render(line, catalogue, "en", Date.parse("2026-11-02T07:50:00+08:00"));
  try {
    expect(document.querySelector('[role="group"][aria-label="Service option"]')).toBeNull();
    const buttons = followButtons();
    expect(buttons).toHaveLength(2);
    expect(ui.follow).not.toHaveBeenCalled();
  } finally {
    ui.close();
  }
});

it("does not let a service filter resolve copied departures by hiding their other candidate", () => {
  const entries: RouteEntry[] = [
    {
      operator: "KMB",
      code: "FILTER",
      direction: "O",
      origin: names("START"),
      destination: names("END"),
      serviceType: 1,
      stops: ["A", "P", "B"],
    },
    {
      operator: "KMB",
      code: "FILTER",
      direction: "O",
      origin: names("START"),
      destination: names("END"),
      serviceType: 2,
      stops: ["A", "P", "B"],
    },
  ];
  const etaIso = "2026-11-10T09:50:00+08:00";
  const make = (serviceType: 1 | 2): Arrival => ({
    service: { kind: "kmb", operator: "KMB", route: "FILTER", direction: "O", serviceType },
    stop: { operator: "KMB", stopId: "P" },
    seq: 2,
    etaSeq: 1,
    etaIso,
    destination: names("END"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  });
  const standard = make(1),
    special = make(2);
  expect(entryForDeparture(standard, entries, null)).toBe(entries[0]);
  expect(entryForDeparture(special, entries, null)).toBe(entries[1]);
  const base = board([standard], entries)[0]!;
  const line = { ...base, arrivals: [standard, special] };
  const ui = render(line, entries);
  try {
    const group = document.querySelector<HTMLElement>(
      '[role="group"][aria-label="Service option"]',
    )!;
    expect(group).not.toBeNull();
    const specialFilter = [...group.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => !["All", "全部"].includes(button.textContent?.trim() ?? ""),
    );
    expect(specialFilter).toBeDefined();
    act(() => specialFilter!.click());
    expect(followButtons()).toHaveLength(0);
    expect(ui.follow).not.toHaveBeenCalled();
  } finally {
    ui.close();
  }
});

it("resolves a shared Citybus call when complete schedule evidence supports exactly one pattern", () => {
  const parsed = parseCtbStopEta(sample("CTB12A repeated"), "001157", "12A");
  const line = board(parsed).find((l) => l.arrivals.some((a) => a.seq === 1))!;
  const arrival = line.arrivals.find((a) => a.seq === 1)!;
  expect(arrival.state).toBe("live");
  expect(arrival.resolution?.status).toBe("resolved");
  expect(arrival.resolution?.resolutionSource).toBe("td-gtfs");
  expect(arrival.resolution?.entry?.variant).toBeUndefined();
  expect(arrival.resolution?.candidates.map((entry) => entry.variant)).toEqual([undefined, 1, 2]);
  expect(arrival.resolution?.gtfsEvidence?.recommended).toBe(arrival.resolution?.entry);
  const ui = render(line);
  try {
    expectNoPatternChooser();
    // The grouped direction row also lists the seq-12 return call, whose own pattern resolves
    // separately; the shared seq-1 call is the followable one this case is about.
    const buttons = followButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons.some((button) => button.getAttribute("aria-label")?.includes("09:45"))).toBe(
      true,
    );
  } finally {
    ui.close();
  }
});

it("keeps a shared Citybus call unfollowable when origin schedule windows overlap", () => {
  const parsed = parseCtbStopEta(sample("CTB12A repeated"), "001157", "12A").map((arrival) =>
    arrival.seq === 1 ? { ...arrival, etaIso: "2026-11-10T07:00:00+08:00" } : arrival,
  );
  const line = board(parsed).find((l) => l.arrivals.some((a) => a.seq === 1))!;
  const arrival = line.arrivals.find((a) => a.seq === 1)!;
  expect(arrival.resolution).toMatchObject({
    status: "ambiguous",
    gtfsEvidence: { status: "mixed", recommended: null },
  });
  expect(arrival.resolution?.gtfsEvidence?.supported).toHaveLength(2);
  expect(arrival.resolution?.gtfsEvidence?.outsideWindow).toHaveLength(1);
  // Render before the ambiguous 07:00 departure expires, so its row is actually listed: it
  // must carry no follow button, while the separately resolved seq-12 call in the same
  // grouped direction row still does.
  const ui = render(line, catalogue, "en", Date.parse("2026-11-10T06:58:00+08:00"));
  try {
    expectNoPatternChooser();
    const buttons = followButtons();
    expect(buttons.some((button) => button.getAttribute("aria-label")?.includes("07:00"))).toBe(
      false,
    );
    expect(entryForDeparture(arrival, catalogue, null)).toBeNull();
    expect(ui.follow).not.toHaveBeenCalled();
  } finally {
    ui.close();
  }
});

it("does not offer a manual choice for shared NLB predictions with no automatic journey identity", () => {
  const raw = read("../../../data/stops.index.json");
  const index = {
    ...raw,
    nlbByRouteId: new Map(raw.nlbJourneys.map((j: any) => [j.routeId, j])),
  } as StopIndex;
  const journeys = nlbJourneysAt(index, "240");
  const arrivals = parseNlbStopEta(sample("NLB11 shared"), "240", journeys, [...journeys.keys()], {
    includeArrivalOnly: true,
  });
  const line = board(arrivals).find((l) => l.arrivals.some((a) => a.etaIso))!;
  const arrival = line.arrivals.find((a) => a.etaIso)!;
  const ui = render(line);
  try {
    expectNoPatternChooser();
    expect(followButtons()).toHaveLength(0);
    expect(entryForDeparture(arrival, catalogue, null)).toBeNull();
    expect(ui.follow).not.toHaveBeenCalled();
  } finally {
    ui.close();
  }
});

it.each(["KMB", "LWB", "CTB", "NLB", "GMB"] as const)(
  "arbitrary non-baseline native patterns for %s keep violet and their following identity",
  (operator) => {
    const service: ServiceRef =
      operator === "CTB"
        ? { kind: "ctb", operator, route: "UNLISTED", direction: "I" }
        : operator === "NLB"
          ? { kind: "nlb", operator, route: "UNLISTED", direction: "I", routeId: 987 }
          : operator === "GMB"
            ? {
                kind: "gmb",
                operator,
                region: "NT",
                routeCode: "UNLISTED",
                routeId: 987,
                routeSeq: 2,
              }
            : { kind: "kmb", operator, route: "UNLISTED", direction: "I", serviceType: 7 };
    const entry: RouteEntry = {
      operator: operator === "LWB" ? "KMB" : operator,
      code: "UNLISTED",
      direction: "I",
      origin: names("START"),
      destination: names("END"),
      stops: ["A", "P", "Z"],
      ...(operator === "CTB"
        ? { variant: 3 }
        : operator === "NLB"
          ? { routeId: 987, special: true }
          : operator === "GMB"
            ? { routeId: 987, routeSeq: 2, description: names("Short working") }
            : { serviceType: 7 }),
    };
    // A non-baseline pattern is special only against the whole bound: a lone row is its own
    // standard. The plain row is the published service the special one differs from.
    const plain: RouteEntry = {
      operator: entry.operator,
      code: "UNLISTED",
      direction: "I",
      origin: names("START"),
      destination: names("END"),
      stops: ["A", "P", "Z"],
      ...(operator === "NLB"
        ? { routeId: 986 }
        : operator === "GMB"
          ? { routeId: 987, routeSeq: 2 }
          : {}),
    };
    const arrival: Arrival = {
      service,
      stop: { operator, stopId: "P" },
      seq: 2,
      etaSeq: 1,
      etaIso: "2026-11-10T09:50:00+08:00",
      destination: names("END"),
      remark: null,
      state: "live",
      dataTimestamp: null,
      routeDescription: entry.description ?? null,
    };
    const line = board([arrival], [entry])[0]!;
    expect(
      lineMarks(line, { catalogue: [plain, entry] }).departures[0]!.some((mark) => mark.special),
    ).toBe(true);
    expect(isSpecialVariant(entry)).toBe(true);
    expect(entryForDeparture(line.arrivals[0]!, [entry], null)).toBe(entry);
  },
);

it("the whole shipped catalogue preserves violet for every non-standard journey", () => {
  for (const entry of catalogue) {
    // A description alone no longer makes a journey special: "Overnight service" and "Busy Hour"
    // name when the standard route runs. The bound's verdict is the single source of truth.
    if (!isStandardVariant(entry, catalogue)) {
      expect(
        entryMarks(entry, catalogue).some((mark) => mark.special),
        `${entry.operator} ${entry.code}`,
      ).toBe(true);
    }
  }
});

it("follows a unique stop when the ETA sequence is offset, but keeps shared patterns ambiguous", () => {
  const entry: RouteEntry = {
    operator: "CTB",
    code: "SYNTHETIC",
    direction: "O",
    origin: names("A"),
    destination: names("B"),
    stops: ["A", "P", "B"],
    variant: 1,
  };
  const arrival: Arrival = {
    service: { kind: "ctb", operator: "CTB", route: "SYNTHETIC", direction: "O" },
    stop: { operator: "CTB", stopId: "P" },
    seq: 1,
    etaSeq: 1,
    etaIso: "2026-11-10T09:50:00+08:00",
    destination: names("B"),
    remark: null,
    state: "live",
    dataTimestamp: null,
  };
  expect(entryForDeparture(arrival, [entry], null)).toBe(entry);
  const line = board([arrival], [entry])[0]!;
  const ui = render(line, [entry]);
  try {
    const buttons = followButtons();
    expect(buttons).toHaveLength(1);
    act(() => buttons[0]!.click());
    expect(ui.follow).toHaveBeenCalledOnce();
  } finally {
    ui.close();
  }

  const other: RouteEntry = { ...entry, variant: 2, stops: ["A", "Q", "P", "B"] };
  expect(entryForDeparture(arrival, [entry, other], null)).toBeNull();
});
