import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {buildLines} from '@hkbus/domain';
import {expandRouteRow, type Arrival, type RawRouteRow} from '@hkbus/core';
import {markArrivalOnly} from '../src/data/lines.js';
import {StopLineRow} from '../src/views/StopDetailView.js';
import {LanguageProvider} from '../src/i18n.js';

const raw = JSON.parse(readFileSync(new URL('../../../data/routes.index.json', import.meta.url), 'utf8')) as {routes: RawRouteRow[]};
const catalogue = raw.routes.map(expandRouteRow);
const names = (en: string) => ({en, tc: en, sc: null});

function arrivals(etaIso: string): Arrival[] {
  const standard: Arrival = {
    service: {kind: 'kmb', operator: 'KMB', route: '84M', direction: 'O', serviceType: 1},
    stop: {operator: 'KMB', stopId: '36D7B643B6B5680A'},
    etaSeq: 1,
    etaIso,
    destination: names('LOK FU'),
    remark: null,
    state: 'live',
    seq: 1,
    dataTimestamp: null,
  };
  const circular: Arrival = {
    ...standard,
    service: {...standard.service, serviceType: 2},
    destination: names('LOK FU, KWONG YUEN & CHEVALIER GARDEN'),
  };
  return [{...standard, alternatives: [standard, circular], journeyAmbiguous: true}];
}

function renderDeparture(etaIso: string): string {
  const line = buildLines({departures: arrivals(etaIso)})[0]!;
  const marked = markArrivalOnly([line], undefined, catalogue)[0]!;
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

describe('GTFS pattern evidence presentation', () => {
  it('shows the schedule-supported pattern as a hint without hiding native ambiguity', () => {
    const html = renderDeparture('2026-11-02T19:45:00+08:00');
    expect(html).toContain('TD timetable supports one pattern');
    expect(html).toContain('Schedule fit');
    expect(html).toContain('Journey pattern unconfirmed');
  });

  it('offers the ordinary KMB journey as a plain Standard choice when GTFS recommends it', () => {
    const html = renderDeparture('2026-11-02T08:00:00+08:00');
    expect(html).toContain('Standard');
    expect(html).toContain('Schedule fit');
    expect(html).not.toMatch(/✦\s*Standard/);
  });
});
