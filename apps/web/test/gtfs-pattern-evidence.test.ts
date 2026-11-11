import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {buildLines} from '@hkbus/domain';
import {expandRouteRow, type Arrival, type RawRouteRow} from '@hkbus/core';
import {markArrivalOnly, scopedStopLines} from '../src/data/lines.js';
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

function reconcile(arrivals: Arrival[]) {
  const stop = arrivals[0]!.stop;
  const fetched = buildLines({departures: arrivals});
  return scopedStopLines([{pole: stop, own: true, jointKeys: []}], [fetched], undefined, catalogue);
}

describe('GTFS pattern evidence presentation', () => {
  it('resolves an ambiguous origin call when only one 84M schedule window fits', () => {
    const html = renderDeparture('2026-11-02T19:45:00+08:00');
    expect(html).toContain('TD timetable supports one pattern');
    expect(lineMarks(markedDeparture('2026-11-02T19:45:00+08:00'), {catalogue}).departures.flat()
      .some(mark => mark.reason === 'pattern' && !mark.special)).toBe(false);
    expect(html).not.toContain('Choose a pattern to follow');
    expect(html).toContain('Special trip');
  });

  it('can resolve the ordinary 84M pattern without inventing a Standard journey badge', () => {
    const html = renderDeparture('2026-11-02T08:00:00+08:00');
    expect(html).toContain('TD timetable supports one pattern');
    expect(lineMarks(markedDeparture('2026-11-02T08:00:00+08:00'), {catalogue}).departures.flat()
      .some(mark => mark.reason === 'pattern' && !mark.special)).toBe(false);
    expect(html).not.toContain('Choose a pattern to follow');
    expect(html).not.toContain('Standard');
  });

  it('keeps the native pattern choices when no exact stop call is available to GTFS', () => {
    const html = renderDeparture('2026-11-02T19:45:00+08:00', null);
    expect(lineMarks(markedDeparture('2026-11-02T19:45:00+08:00', null), {catalogue}).departures.flat()
      .some(mark => mark.reason === 'pattern' && !mark.special)).toBe(false);
    expect(html).toContain('Choose a pattern to follow');
  });

  it.each(['live', 'scheduled'] as const)(
    'uses the GTFS route-time envelope for %s ETAs and gives the unsupported copied pattern no prediction',
    state => {
      const etaIso = '2026-11-02T10:30:00+08:00';
      const lines = reconcile(duplicateAtIntermediate(etaIso, state));
      const unsupported = lines.find(line => line.service.kind === 'kmb' && line.service.serviceType === 1)!;
      const supported = lines.find(line => line.service.kind === 'kmb' && line.service.serviceType === 2)!;
      expect(unsupported.arrivals).toHaveLength(1);
      expect(unsupported.arrivals[0]).toMatchObject({etaIso: null, state: 'no-signal', gtfsNoPrediction: true});
      expect(supported.arrivals.filter(arrival => arrival.etaIso)).toHaveLength(1);
      expect(supported.arrivals[0]?.etaIso).toBe(etaIso);
      expect(supported.arrivals[0]?.resolution?.resolutionSource).toBe('td-gtfs');
      expect(supported.arrivals[0]?.resolution?.gtfsEvidence?.basis).toBe('route-envelope');
      expect(supported.arrivals[0]?.journeyAmbiguous).toBe(false);
      expect(lineMarks(supported, {catalogue}).departures.flat().some(mark => mark.reason === 'pattern' && !mark.special)).toBe(false);
    },
  );

  it('retains one no-prediction pattern option beside a shared-destination ETA', () => {
    const lines = reconcile(duplicateAtIntermediate('2026-11-02T10:30:00+08:00', 'live', true));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.arrivals.some(arrival => arrival.gtfsNoPrediction && arrival.service.serviceType === 1)).toBe(true);
    expect(lines[0]!.arrivals.some(arrival => arrival.etaIso && arrival.service.serviceType === 2)).toBe(true);
  });
});
