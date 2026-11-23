import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {buildLines} from '@hkbus/domain';
import {expandRouteRow, type Arrival, type GtfsPatternSchedule, type RawRouteRow, type RouteEntry} from '@hkbus/core';
import {markArrivalOnly, scopedStopLines} from '../src/data/lines.js';
import {departureForFollowing, departurePredictionWindow, entryForDeparture} from '../src/data/departure.js';
import {lineMarks} from '../src/lineLabels.js';
import {StopLineRow} from '../src/views/StopDetailView.js';
import {LanguageProvider} from '../src/i18n.js';

const raw = JSON.parse(readFileSync(new URL('../../../data/routes.index.json', import.meta.url), 'utf8')) as {routes: RawRouteRow[]};
const catalogue = raw.routes.map(expandRouteRow);
const names = (en: string) => ({en, tc: en, sc: null});

function ambiguousOriginArrivals(etaIso: string, seq: number | null = 1): Arrival[] {
  const standard: Arrival = {
    service: {kind: 'kmb', operator: 'KMB', route: '84M', direction: 'O', serviceType: 1},
    stop: {operator: 'KMB', stopId: '36D7B643B6B5680A'},
    etaSeq: 1,
    etaIso,
    destination: names('LOK FU'),
    remark: null,
    state: 'live',
    seq,
    dataTimestamp: null,
  };
  const circular: Arrival = {
    ...standard,
    service: {...standard.service, serviceType: 2},
    destination: names('LOK FU, KWONG YUEN & CHEVALIER GARDEN'),
  };
  return [{...standard, alternatives: [standard, circular], journeyAmbiguous: true}];
}

function markedDeparture(etaIso: string, seq: number | null = 1) {
  const line = buildLines({departures: ambiguousOriginArrivals(etaIso, seq)})[0]!;
  return markArrivalOnly([line], undefined, catalogue)[0]!;
}

function renderDeparture(etaIso: string, seq: number | null = 1): string {
  const marked = markedDeparture(etaIso, seq);
  return renderToStaticMarkup(createElement(LanguageProvider, null, createElement(StopLineRow, {
    line: marked,
    catalogue,
    stopOperator: 'KMB',
    now: Date.parse(etaIso) - 60_000,
    expanded: true,
    onToggle: () => {},
    pinned: false,
    alternate: null,
    patternAt: () => null,
    onPin: () => {},
    onTraceDeparture: () => {},
  })));
}

function duplicateAtIntermediate(etaIso: string, state: Arrival['state'] = 'live', sameDestination = false): Arrival[] {
  const call = catalogue.find(row => row.operator === 'KMB' && row.code === '84M' && row.serviceType === 1)!
    .gtfsSchedule!.calls!.find(row => row.sequence === 2)!;
  const sharedCall = catalogue.find(row => row.operator === 'KMB' && row.code === '84M' && row.serviceType === 2)!
    .gtfsSchedule!.calls!.find(row => row.sequence === 2)!;
  if (call.stopId !== sharedCall.stopId) throw new Error('Reviewed 84M call 2 is no longer shared');
  const base: Arrival = {
    service: {kind: 'kmb', operator: 'KMB', route: '84M', direction: 'O', serviceType: 1},
    stop: {operator: 'KMB', stopId: call.stopId},
    etaSeq: 1,
    etaIso,
    destination: names(sameDestination ? '84M shared bound' : 'LOK FU'),
    remark: null,
    state,
    seq: 2,
    dataTimestamp: '2026-11-02T10:00:00+08:00',
  };
  return [base, {
    ...base,
    service: {...base.service, serviceType: 2},
    destination: names(sameDestination ? '84M shared bound' : 'LOK FU, KWONG YUEN & CHEVALIER GARDEN'),
  }];
}

function duplicateAcrossDifferentSequences(
  stopId: string,
  circularSeq: number,
  shortWorkingSeq: number,
  etaIso: string,
  circularEtaSeq: number,
  shortWorkingEtaSeq: number,
): Arrival[] {
  const make = (serviceType: 2 | 3, seq: number, etaSeq: number, destination: string): Arrival => ({
    service: {kind: 'kmb', operator: 'KMB', route: '84M', direction: 'O', serviceType},
    stop: {operator: 'KMB', stopId},
    etaSeq,
    etaIso,
    destination: names(destination),
    remark: null,
    state: 'live',
    seq,
    dataTimestamp: '2026-11-02T23:00:00+08:00',
  });
  return [
    make(2, circularSeq, circularEtaSeq, 'LOK FU, KWONG YUEN & CHEVALIER GARDEN'),
    make(3, shortWorkingSeq, shortWorkingEtaSeq, 'CHEVALIER GARDEN'),
  ];
}

function reconcile(arrivals: Arrival[], routes: typeof catalogue = catalogue) {
  const stop = arrivals[0]!.stop;
  const fetched = buildLines({departures: arrivals});
  return scopedStopLines([{pole: stop, own: true, jointKeys: []}], [fetched], undefined, routes);
}

function duplicatedKmbOrigin(code: string, direction: 'O' | 'I', serviceTypes: number[], etaIso: string): Arrival[] {
  const entries = serviceTypes.map(serviceType => catalogue.find(row =>
    row.operator === 'KMB' && row.code === code && row.direction === direction && row.serviceType === serviceType)!);
  if (entries.some(entry => !entry?.gtfsSchedule?.origin)) throw new Error(`Missing contextual GTFS profile for ${code}`);
  const originId = entries[0]!.gtfsSchedule!.origin.stopId;
  if (entries.some(entry => entry.gtfsSchedule!.origin.stopId !== originId)) {
    throw new Error(`KMB sibling origins differ for ${code}`);
  }
  return entries.map(entry => ({
    service: {kind: 'kmb', operator: 'KMB', route: code, direction, serviceType: entry.serviceType ?? 1},
    stop: {operator: 'KMB', stopId: originId},
    etaSeq: 1,
    etaIso,
    destination: entry.destination,
    remark: null,
    state: 'live',
    seq: 1,
    dataTimestamp: '2026-11-02T06:00:00+08:00',
  }));
}

describe('GTFS pattern evidence presentation', () => {
  it('automatically resolves an ambiguous origin call without a manual chooser or timetable hints', () => {
    const line = markedDeparture('2026-11-02T19:45:00+08:00');
    const arrival = line.arrivals[0]!;
    const html = renderDeparture('2026-11-02T19:45:00+08:00');
    expect(arrival.resolution).toMatchObject({status: 'resolved', resolutionSource: 'td-gtfs'});
    expect(entryForDeparture(arrival, catalogue, null)?.serviceType).toBe(2);
    expect(html).toContain('Follow this departure down the route');
    expect(html).not.toContain('Choose a service to follow');
    expect(html).not.toContain('Timetable points to this service');
    expect(html).not.toContain('Timetable match');
    expect(lineMarks(line, {catalogue}).departures.flat()
      .some(mark => mark.reason === 'pattern' && !mark.special)).toBe(false);
    expect(html).toContain('Special trip');
  });

  it('anchors an automatically resolved pattern to its own native observation and time window', () => {
    const [circular, shortWorking] = duplicateAcrossDifferentSequences(
      '36D7B643B6B5680A', 42, 18, '2026-11-02T23:20:35+08:00', 4, 1,
    );
    // The displayed row happens to use the short-working observation as its representative.
    // GTFS evidence identifies the circular call, whose native sequence is different.
    const parent = {...shortWorking, alternatives: [circular, shortWorking], journeyAmbiguous: true};
    const following = departureForFollowing(parent, catalogue, null)!;
    expect(following.entry.serviceType).toBe(2);
    expect(following.arrival.service).toMatchObject({serviceType: 2});
    expect(following.arrival.seq).toBe(42);

    const laterCircular = {...circular, etaIso: '2026-11-02T23:25:00+08:00'};
    const laterShortWorking = {...shortWorking, etaIso: '2026-11-02T23:25:00+08:00'};
    const laterParent = {...laterShortWorking, alternatives: [laterCircular, laterShortWorking], journeyAmbiguous: true};
    expect(departurePredictionWindow(following.arrival, [parent, laterParent]))
      .toEqual([Date.parse(circular.etaIso!), Date.parse(laterCircular.etaIso!)]);
  });

  it('automatically resolves the ordinary 84M pattern without a chooser or timetable hints', () => {
    const line = markedDeparture('2026-11-02T08:00:00+08:00');
    const arrival = line.arrivals[0]!;
    const html = renderDeparture('2026-11-02T08:00:00+08:00');
    expect(arrival.resolution).toMatchObject({status: 'resolved', resolutionSource: 'td-gtfs'});
    expect(entryForDeparture(arrival, catalogue, null)?.serviceType).toBe(1);
    expect(html).toContain('Follow this departure down the route');
    expect(html).not.toContain('Choose a service to follow');
    expect(html).not.toContain('Timetable points to this service');
    expect(html).not.toContain('Timetable match');
    expect(lineMarks(line, {catalogue}).departures.flat()
      .some(mark => mark.reason === 'pattern' && !mark.special)).toBe(false);
    expect(html).not.toContain('Standard');
  });

  it.each([
    ['5C', 'I', [1, 2], '2026-11-02T06:30:00+08:00', 2],
    ['5C', 'I', [1, 2], '2026-11-02T10:00:00+08:00', 1],
    ['11', 'I', [1, 2], '2026-11-02T06:30:00+08:00', 2],
    ['11', 'I', [1, 2], '2026-11-02T10:30:00+08:00', 1],
    ['272A', 'O', [1, 4], '2026-11-02T06:30:00+08:00', 1],
    ['272A', 'O', [1, 4], '2026-11-02T12:00:00+08:00', 4],
    ['285A', 'I', [1, 2], '2026-11-02T15:25:00+08:00', 2],
    ['285A', 'I', [1, 2], '2026-11-02T17:50:00+08:00', 1],
  ] as const)(
    'uses contextual GTFS mapping to keep %s %s %s followable at %s (type %i)',
    (code, direction, serviceTypes, etaIso, expectedType) => {
      const lines = reconcile(duplicatedKmbOrigin(code, direction, [...serviceTypes], etaIso));
      const resolvedLine = lines.find(line => line.arrivals.some(arrival =>
        arrival.etaIso === etaIso && arrival.resolution?.resolutionSource === 'td-gtfs'))!;
      const arrival = resolvedLine?.arrivals.find(row => row.etaIso === etaIso)!;
      expect(arrival).toBeDefined();
      expect(arrival.resolution).toMatchObject({
        status: 'resolved', resolutionSource: 'td-gtfs', entry: {serviceType: expectedType},
      });
      expect(departureForFollowing(arrival, catalogue, resolvedLine.destination)?.entry.serviceType)
        .toBe(expectedType);
      const html = renderToStaticMarkup(createElement(LanguageProvider, null, createElement(StopLineRow, {
        line: resolvedLine,
        catalogue,
        stopOperator: 'KMB',
        now: Date.parse(etaIso) - 60_000,
        expanded: true,
        onToggle: () => {},
        pinned: false,
        alternate: null,
        patternAt: () => null,
        onPin: () => {},
        onTraceDeparture: () => {},
      })));
      expect(html).toContain('Follow this departure down the route');
      expect(html).not.toContain('Choose a service to follow');
    },
  );

  it('does not offer manual pattern choices when timetable evidence is still ambiguous', () => {
    const html = renderDeparture('2026-11-02T18:45:00+08:00');
    expect(html).not.toContain('Choose a service to follow');
    expect(html).not.toContain('Follow this departure down the route');
    expect(html).not.toContain('Standard');
    for (const hint of [
      'Timetable points to this service',
      'Timetable timing is consistent with this service',
      'Not shown in the timetable',
      'Timing may not match the timetable',
      'Timetable match',
    ]) expect(html).not.toContain(hint);
  });

  it('does not offer a manual choice when the published call sequence is unknown', () => {
    const line = markedDeparture('2026-11-02T19:45:00+08:00', null);
    const html = renderDeparture('2026-11-02T19:45:00+08:00', null);
    expect(lineMarks(line, {catalogue}).departures.flat()
      .some(mark => mark.reason === 'pattern' && !mark.special)).toBe(false);
    expect(html).not.toContain('Choose a service to follow');
    expect(html).not.toContain('Follow this departure down the route');
  });

  it('selects the unique KMB 80 intermediate route-envelope fit for following, with its weaker basis preserved', () => {
    const etaIso = '2026-11-19T09:56:15+08:00';
    const standard: Arrival = {
      service: {kind: 'kmb', operator: 'KMB', route: '80', direction: 'O', serviceType: 1},
      stop: {operator: 'KMB', stopId: 'C7C1C12D89968698'}, seq: 13, etaSeq: 1, etaIso,
      destination: names('KWUN TONG FERRY'), remark: names('Scheduled Bus'), state: 'live',
      dataTimestamp: '2026-11-19T09:33:31+08:00',
    };
    const special: Arrival = {...standard,
      service: {...standard.service, serviceType: 2}, seq: 7};
    const lines = reconcile([standard, special]);
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    const arrival = line.arrivals.find(row => row.etaIso === etaIso)!;
    expect(arrival).toMatchObject({journeyAmbiguous: false,
      resolution: {status: 'resolved', resolutionSource: 'td-gtfs', entry: {serviceType: 1},
        candidates: [{serviceType: 1}, {serviceType: 2}],
        gtfsEvidence: {status: 'unique-fit', basis: 'route-envelope', recommended: {serviceType: 1}}}});
    expect(entryForDeparture(arrival, catalogue, line.destination)?.serviceType).toBe(1);
    expect(line.arrivals.find(row => row.service.kind === 'kmb' && row.service.serviceType === 2))
      .toMatchObject({etaIso: null, gtfsNoPrediction: true});
    const marks = lineMarks(line, {catalogue}).departures[line.arrivals.indexOf(arrival)]!;
    expect(marks.some(mark => mark.special)).toBe(false);
  });

  it.each(['live', 'scheduled'] as const)(
    'enables %s following when one intermediate route envelope is the unique best fit',
    state => {
      const etaIso = '2026-11-02T10:30:00+08:00';
      const lines = reconcile(duplicateAtIntermediate(etaIso, state));
      const supportedLine = lines.find(row => row.service.kind === 'kmb' && row.service.serviceType === 2)!;
      const supported = supportedLine.arrivals.find(arrival => arrival.etaIso === etaIso)!;
      expect(supported).toMatchObject({
        etaIso,
        journeyAmbiguous: false,
        resolution: {status: 'resolved', resolutionSource: 'td-gtfs', entry: {serviceType: 2},
          candidates: [{serviceType: 1}, {serviceType: 2}],
          gtfsEvidence: {status: 'unique-fit', basis: 'route-envelope'}},
      });
      expect(entryForDeparture(supported, catalogue, supportedLine.destination)?.serviceType).toBe(2);
      const supportIndex = supportedLine.arrivals.indexOf(supported);
      expect(lineMarks(supportedLine, {catalogue}).departures[supportIndex]?.some(mark => mark.special)).toBe(true);

      const unsupportedLine = lines.find(row => row.service.kind === 'kmb' && row.service.serviceType === 1)!;
      expect(unsupportedLine.arrivals).toHaveLength(1);
      expect(unsupportedLine.arrivals[0]).toMatchObject({
        etaIso: null, state: 'no-signal', gtfsNoPrediction: true,
      });
    },
  );

  it.each([
    ['Lok Fu', '8569ED53DDB3A570', 19, 1, '2026-11-02T23:15:00+08:00', 1, 1, 'route-envelope'],
    ['Chevalier Garden terminal', '36D7B643B6B5680A', 42, 18, '2026-11-02T23:20:35+08:00', 4, 1, 'terminal-window'],
  ] as const)(
    'resolves the same physical ETA at %s despite pattern-local sequence offsets',
    (location, stopId, circularSeq, shortWorkingSeq, etaIso, circularEtaSeq, shortWorkingEtaSeq, basis) => {
      const lines = reconcile(duplicateAcrossDifferentSequences(
        stopId, circularSeq, shortWorkingSeq, etaIso, circularEtaSeq, shortWorkingEtaSeq,
      ));
      const circular = lines.find(line => line.service.kind === 'kmb' && line.service.serviceType === 2)!;
      const shortWorking = lines.find(line => line.service.kind === 'kmb' && line.service.serviceType === 3)!;
      const kept = circular.arrivals.find(arrival => arrival.etaIso)!;
      expect(kept.etaIso).toBe(etaIso);
      expect(kept.resolution).toMatchObject({
        status: 'resolved', resolutionSource: 'td-gtfs', entry: {serviceType: 2},
        gtfsEvidence: {status: 'unique-fit', basis},
      });
      expect(entryForDeparture(kept, catalogue, circular.destination)?.serviceType).toBe(2);
      expect(shortWorking.arrivals).toHaveLength(1);
      expect(shortWorking.arrivals[0]).toMatchObject({
        etaIso: null, state: 'no-signal', gtfsNoPrediction: true,
      });
      if (location === 'Chevalier Garden terminal') expect(shortWorking.arrivalOnly).toBe(true);
    },
  );

  it('retains an out-of-window ETA when there is no matching pattern observation', () => {
    const [, shortWorking] = duplicateAcrossDifferentSequences(
      '36D7B643B6B5680A', 42, 18, '2026-11-02T23:20:35+08:00', 4, 1,
    );
    const line = reconcile([shortWorking]).find(row => row.service.kind === 'kmb' && row.service.serviceType === 3)!;
    expect(line.arrivals).toHaveLength(1);
    expect(line.arrivals[0]).toMatchObject({
      etaIso: '2026-11-02T23:20:35+08:00', state: 'live',
    });
    expect(line.arrivals[0]?.gtfsNoPrediction).not.toBe(true);
  });

  it('preserves same-time patterns when GTFS supports both instead of assuming they are copies', () => {
    const lines = reconcile(duplicateAcrossDifferentSequences(
      '36D7B643B6B5680A', 42, 18, '2026-11-02T20:00:00+08:00', 1, 1,
    ));
    for (const serviceType of [2, 3]) {
      const line = lines.find(row => row.service.kind === 'kmb' && row.service.serviceType === serviceType)!;
      expect(line.arrivals.some(arrival => arrival.etaIso === '2026-11-02T20:00:00+08:00')).toBe(true);
    }
  });

  it('does not collapse cross-sequence matches when one pattern contributes multiple calls', () => {
    const [circular, shortWorking] = duplicateAcrossDifferentSequences(
      '36D7B643B6B5680A', 42, 18, '2026-11-02T23:20:35+08:00', 4, 1,
    );
    const circularAtItsOrigin = {...circular, seq: 1, etaSeq: 1};
    const lines = reconcile([circular, circularAtItsOrigin, shortWorking]);
    const shortWorkingLine = lines.find(row => row.service.kind === 'kmb' && row.service.serviceType === 3)!;
    expect(shortWorkingLine.arrivals.some(arrival => arrival.etaIso === '2026-11-02T23:20:35+08:00')).toBe(true);
    expect(shortWorkingLine.arrivals.some(arrival => arrival.gtfsNoPrediction)).toBe(false);
  });

  it('keeps only the best-fit copied prediction when one broad route envelope excludes the other', () => {
    const lines = reconcile(duplicateAtIntermediate('2026-11-02T10:30:00+08:00', 'live', true));
    expect(lines).toHaveLength(1);
    const arrivals = lines.flatMap(line => line.arrivals);
    const kept = arrivals.find(arrival => arrival.etaIso === '2026-11-02T10:30:00+08:00')!;
    expect(kept).toMatchObject({
      journeyAmbiguous: false,
      resolution: {status: 'resolved', resolutionSource: 'td-gtfs', entry: {serviceType: 2},
        candidates: [{serviceType: 1}, {serviceType: 2}],
        gtfsEvidence: {status: 'unique-fit', basis: 'route-envelope'}},
    });
    expect(entryForDeparture(kept, catalogue, lines[0]!.destination)?.serviceType).toBe(2);
    expect(arrivals.some(arrival => arrival.service.kind === 'kmb' && arrival.service.serviceType === 1 &&
      arrival.gtfsNoPrediction)).toBe(true);
    expect(arrivals.filter(arrival => arrival.etaIso).map(arrival =>
      arrival.service.kind === 'kmb' ? arrival.service.serviceType : -1)).toEqual([2]);
  });

  it('uses GTFS only after native sequence matching finds duplicate CTB patterns on a joint route', () => {
    const schedule = (routeId: string, stops: string[], startSeconds: number): GtfsPatternSchedule => ({
      source: 'td-pt-headway-gtfs', revisionDate: '2026-11-01', routeId, directionId: '1',
      origin: {operator: 'CTB', stopId: stops[0]!, sequence: 1},
      calls: stops.map((stopId, index) => ({sequence: index + 1, stopId})),
      terminalSequence: stops.length, toleranceSeconds: 180,
      services: [{serviceId: routeId, days: [1], startDate: '20260101', endDate: '20991231',
        windows: [{startSeconds, endSeconds: startSeconds + 3600, headwaySeconds: 900,
          journeyDurationSeconds: 1800}], maxJourneyDurationSeconds: 1800}],
    });
    const ordinary: RouteEntry = {
      operator: 'CTB', code: '101', direction: 'I', origin: names('Start'), destination: names('Terminal'),
      stops: ['A', 'P', 'B'], gtfsSchedule: schedule('joint-ctb-ordinary', ['A', 'P', 'B'], 6 * 3600),
    };
    const alternate: RouteEntry = {
      ...ordinary, variant: 1, stops: ['A', 'Q', 'P', 'B'],
      gtfsSchedule: schedule('joint-ctb-alternate', ['A', 'Q', 'P', 'B'], 8 * 3600),
    };
    const etaIso = '2026-11-02T06:30:00+08:00';
    const make = (seq: number): Arrival => ({
      service: {kind: 'ctb', operator: 'CTB', route: '101', direction: 'I'},
      stop: {operator: 'CTB', stopId: 'P'}, seq, etaSeq: 1, etaIso,
      destination: names('Terminal'), remark: null, state: 'live', dataTimestamp: '2026-11-02T06:00:00+08:00',
    });
    const lines = reconcile([make(2), make(3)], [ordinary, alternate]);
    const line = lines[0]!;
    const kept = line.arrivals.find(arrival => arrival.etaIso === etaIso)!;
    expect(kept.resolution).toMatchObject({
      status: 'resolved', resolutionSource: 'td-gtfs', entry: ordinary,
      candidates: [ordinary, alternate], gtfsEvidence: {status: 'unique-fit'},
    });
    expect(entryForDeparture(kept, [ordinary, alternate], line.destination)).toBe(ordinary);
    expect(line.arrivals.filter(arrival => arrival.gtfsNoPrediction)).toMatchObject([
      {service: {kind: 'ctb', route: '101', direction: 'I'}, seq: 3, etaIso: null},
    ]);
  });

  it('applies the same duplicate fallback to LWB service types', () => {
    const schedule = (routeId: string, stops: string[], startSeconds: number): GtfsPatternSchedule => ({
      source: 'td-pt-headway-gtfs', revisionDate: '2026-11-01', routeId, directionId: '1',
      origin: {operator: 'LWB', stopId: stops[0]!, sequence: 1},
      calls: stops.map((stopId, index) => ({sequence: index + 1, stopId})),
      terminalSequence: stops.length, toleranceSeconds: 180,
      services: [{serviceId: routeId, days: [1], startDate: '20260101', endDate: '20991231',
        windows: [{startSeconds, endSeconds: startSeconds + 3600, headwaySeconds: 900,
          journeyDurationSeconds: 1800}], maxJourneyDurationSeconds: 1800}],
    });
    const ordinary: RouteEntry = {
      operator: 'LWB', code: 'A31', direction: 'O', serviceType: 1,
      origin: names('Start'), destination: names('Terminal'), stops: ['A', 'P', 'B'],
      gtfsSchedule: schedule('lwb-ordinary', ['A', 'P', 'B'], 6 * 3600),
    };
    const alternate: RouteEntry = {
      ...ordinary, serviceType: 3, stops: ['A', 'Q', 'P', 'B'],
      gtfsSchedule: schedule('lwb-alternate', ['A', 'Q', 'P', 'B'], 8 * 3600),
    };
    const etaIso = '2026-11-02T06:30:00+08:00';
    const make = (serviceType: 1 | 3): Arrival => ({
      service: {kind: 'kmb', operator: 'LWB', route: 'A31', direction: 'O', serviceType},
      stop: {operator: 'LWB', stopId: 'P'}, seq: serviceType === 1 ? 2 : 3, etaSeq: 1, etaIso,
      destination: names('Terminal'), remark: null, state: 'live', dataTimestamp: '2026-11-02T06:00:00+08:00',
    });
    const lines = reconcile([make(1), make(3)], [ordinary, alternate]);
    const line = lines[0]!;
    expect(line.arrivals.find(arrival => arrival.etaIso === etaIso)?.resolution).toMatchObject({
      status: 'resolved', resolutionSource: 'td-gtfs', entry: ordinary,
    });
    expect(line.arrivals).toContainEqual(expect.objectContaining({
      service: {kind: 'kmb', operator: 'LWB', route: 'A31', direction: 'O', serviceType: 3},
      etaIso: null, gtfsNoPrediction: true,
    }));
  });
});
