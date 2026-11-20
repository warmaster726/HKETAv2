import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {buildLines} from '@hkbus/domain';
import {expandRouteRow, type Arrival, type RawRouteRow} from '@hkbus/core';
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

  it('keeps copied KMB 80 route-ETA rows ambiguous downstream after the special service window', () => {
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
    expect(arrival).toMatchObject({journeyAmbiguous: true,
      resolution: {status: 'ambiguous', entry: null,
        gtfsEvidence: {status: 'unique-fit', basis: 'route-envelope', recommended: {serviceType: 1}}}});
    expect(arrival.alternatives?.map(candidate => candidate.service.kind === 'kmb' ? candidate.service.serviceType : -1)
      .sort()).toEqual([1, 2]);
    expect(entryForDeparture(arrival, catalogue, line.destination)).toBeNull();
    expect(arrival.gtfsNoPrediction).not.toBe(true);
    expect(lineMarks(line, {catalogue}).departures.flat().some(mark => mark.special)).toBe(false);
  });

  it.each(['live', 'scheduled'] as const)(
    'keeps %s copies ambiguous when only a broad intermediate route-envelope fit differs',
    state => {
      const etaIso = '2026-11-02T10:30:00+08:00';
      const lines = reconcile(duplicateAtIntermediate(etaIso, state));
      for (const serviceType of [1, 2]) {
        const line = lines.find(row => row.service.kind === 'kmb' && row.service.serviceType === serviceType)!;
        const copy = line.arrivals.find(arrival => arrival.etaIso === etaIso)!;
        expect(copy).toMatchObject({
          etaIso,
          journeyAmbiguous: true,
          resolution: {status: 'ambiguous', entry: null,
            gtfsEvidence: {status: 'unique-fit', basis: 'route-envelope'}},
        });
        expect(copy.resolution?.candidates.map(entry => entry.serviceType)).toEqual([1, 2]);
        expect(entryForDeparture(copy, catalogue, line.destination)).toBeNull();
        expect(lineMarks(line, {catalogue}).departures.flat().some(mark => mark.special)).toBe(false);
      }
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
      if (basis === 'route-envelope') {
        expect(kept.resolution).toMatchObject({
          status: 'ambiguous', entry: null,
          gtfsEvidence: {status: 'unique-fit', basis},
        });
        expect(entryForDeparture(kept, catalogue, circular.destination)).toBeNull();
        expect(shortWorking.arrivals.some(arrival => arrival.etaIso === etaIso)).toBe(true);
        expect(shortWorking.arrivals.some(arrival => arrival.gtfsNoPrediction)).toBe(false);
      } else {
        expect(kept.resolution).toMatchObject({
          status: 'resolved', resolutionSource: 'td-gtfs',
          gtfsEvidence: {status: 'unique-fit', basis},
        });
        expect(shortWorking.arrivals).toHaveLength(1);
        expect(shortWorking.arrivals[0]).toMatchObject({
          etaIso: null, state: 'no-signal', gtfsNoPrediction: true,
        });
        if (location === 'Chevalier Garden terminal') expect(shortWorking.arrivalOnly).toBe(true);
      }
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

  it('keeps both shared-destination copies when only a broad route-envelope fit differs', () => {
    const lines = reconcile(duplicateAtIntermediate('2026-11-02T10:30:00+08:00', 'live', true));
    expect(lines).toHaveLength(1);
    const arrivals = lines.flatMap(line => line.arrivals);
    const observations = arrivals
      .flatMap(arrival => arrival.alternatives?.length ? arrival.alternatives : [arrival])
      .filter(arrival => arrival.etaIso === '2026-11-02T10:30:00+08:00');
    expect([...new Set(observations.map(arrival => arrival.service.kind === 'kmb' ? arrival.service.serviceType : -1))].sort())
      .toEqual([1, 2]);
    expect(arrivals.some(arrival => arrival.gtfsNoPrediction)).toBe(false);
    for (const arrival of arrivals.filter(row => row.etaIso)) {
      expect(arrival.resolution?.status).toBe('ambiguous');
      expect(entryForDeparture(arrival, catalogue, lines[0]!.destination)).toBeNull();
    }
  });
});
