import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,it,expect} from 'vitest';
import type {Arrival, Operator} from '@hkbus/core';
import {mergePoleLines, type LineGroup} from '../src/data/lines.js';
import {LanguageProvider} from '../src/i18n.js';
import {StopLineRow} from '../src/views/StopDetailView.js';

const bus = (operator: 'KMB'|'CTB', minute: string): Arrival => ({
  service: operator === 'KMB'
    ? {kind:'kmb',operator,route:'101',direction:'O',serviceType:1}
    : {kind:'ctb',operator,route:'101',direction:'I'},
  stop:{operator,stopId:operator},etaIso:`2026-11-01T19:${minute}:00+08:00`,etaSeq:1,
  destination:{en:'Kennedy Town',tc:'堅尼地城',sc:null},remark:null,
  state:'live',seq:1,dataTimestamp:null,
});
const withRemark = (arrival: Arrival, en: string): Arrival => ({
  ...arrival,
  remark:{en,tc:'',sc:null},
});
const pole = (arrival: Arrival): LineGroup => ({
  key:arrival.service.operator,service:arrival.service,operator:arrival.service.operator,
  stop:arrival.stop,destination:arrival.destination,description:null,arrivals:[arrival],state:'live',
  operators:[arrival.service.operator],
});
const line = mergePoleLines([[pole(bus('KMB','02')),pole(bus('CTB','05')),pole(bus('KMB','10'))]])[0]!;
const render = (expanded: boolean, row: LineGroup = line, stopOperator: Operator = 'KMB', now = Date.parse('2026-11-01T19:00:00+08:00')) => renderToStaticMarkup(createElement(LanguageProvider,null,
  createElement(StopLineRow,{
    line:row,stopOperator,now,expanded,pinned:false,alternate:null,
    patternAt:()=>null,onToggle:()=>{},onPin:()=>{},onTraceDeparture:()=>{},
  })));
const badgeCount = (html: string) => (html.match(/inline-flex items-center rounded-md font-medium/g) ?? []).length;

describe('joint stop-row operator tags',()=>{
  it('tags the nearest bus only in the collapsed row, leaving later times untagged',()=>{
    const html = render(false);
    expect(html).toContain('19:05');
    expect(html).toContain('19:10');
    expect(badgeCount(html)).toBe(1);
  });
  it('retains operator tags on all expanded departures and the two operator-specific summaries',()=>{
    const html = render(true);
    expect(html).toContain('Follow this departure down the route');
    expect(badgeCount(html)).toBe(6); // Nearest + two company summaries + three departures.
  });
});

describe('expanded stop-row text', () => {
  it('shows the full destination in the details panel below the compact summary', () => {
    const destination='Kowloon Bay (Zero Carbon Building and nearby interchange)';
    const row={...line,destination:{en:destination,tc:destination,sc:null}};
    const html=render(true,row);
    expect(html).toContain(`class="break-words text-[13px] font-semibold leading-snug text-text">${destination}</p>`);
  });

  it('shows long departure remarks in full in the expanded list', () => {
    const note='Traffic is heavy along the route, so journey times may be longer than usual near Central and the interchange today';
    const arrival=withRemark(bus('KMB','02'),note);
    const html=render(true,{...line,arrivals:[arrival]});
    expect(html).toContain(`class="basis-full min-w-0 break-words text-[11px] font-normal leading-snug text-muted">${note}</span>`);
  });
});

describe('operator remarks on stop rows', () => {
  it('uses only the next departure’s remark in the collapsed row', () => {
    const next = withRemark(bus('KMB', '02'), 'Moving slowly');
    const later = withRemark(bus('CTB', '05'), 'Later run note');
    const html = render(false, {...line, arrivals:[next, later]});

    expect(html).toContain('Moving slowly');
    expect(html).not.toContain('Operator remark');
    expect(html).not.toContain('Later run note');
    // A status-style note remains ordinary text, never a derived special-service mark.
    expect(html).not.toContain('bg-special-soft text-special');
  });

  it('shows each departure’s own remark in its expanded row as plain, attributed text', () => {
    const next = withRemark(bus('KMB', '02'), 'Moving slowly');
    const later = withRemark(bus('CTB', '05'), 'Later run note');
    const html = render(true, {...line, arrivals:[next, later]});
    const rows = html.match(/<li><button\b[\s\S]*?<\/button><\/li>/g) ?? [];

    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Moving slowly');
    expect(rows[0]).not.toContain('Operator remark');
    expect(rows[0]).not.toContain('Later run note');
    expect(rows[1]).toContain('Later run note');
    expect(rows[1]).not.toContain('Operator remark');
    expect(rows[1]).not.toContain('Moving slowly');
    expect(rows[0]).not.toContain('bg-special-soft text-special');
  });

  it('does not repeat a remark already carried by a violet tag in either row layout', () => {
    const noted = withRemark(bus('KMB', '02'), 'Departs from Exchange Square');
    const expanded = render(true, {...line, arrivals:[noted]});
    const rows = expanded.match(/<li><button\b[\s\S]*?<\/button><\/li>/g) ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('Departs from Exchange Square');
    expect(rows[0]).toContain('bg-special-soft text-special');
    expect(rows[0]).not.toContain('Operator remark:');
    expect(rows[0]!.match(/Departs from Exchange Square/g)).toHaveLength(1);

    const collapsed = render(false, {...line, arrivals:[noted]});
    expect(collapsed).toContain('Departs from Exchange Square');
    expect(collapsed).not.toContain('Operator remark:');
    expect(collapsed.match(/Departs from Exchange Square/g)).toHaveLength(1);
  });
});


describe('joint stop-row colour without a predicted bus', () => {
  it('retains both operator-specific summaries when an empty joint row is expanded', () => {
    const html = render(true,{...line,arrivals:[]},'CTB');
    expect(html).toContain('No prediction');
    expect(badgeCount(html)).toBe(2);
  });
  const styles = {KMB:'bg-danger-soft text-danger', CTB:'bg-accent-soft text-accent'};
  for (const stopOperator of ['KMB','CTB'] as const) {
    for (const mode of ['empty','no-time','expired'] as const) {
      it(`uses ${stopOperator}'s stop colour and no collapsed operator tag for ${mode} arrivals`, () => {
        const other = stopOperator === 'CTB' ? 'KMB' : 'CTB';
        const arrival = bus(other, '02');
        const arrivals = mode === 'empty' ? [] : [mode === 'no-time'
          ? {...arrival,etaIso:null,state:'no-signal' as const,remark:{en:`${other} Cycle`,tc:'',sc:null}}
          : arrival];
        const html = render(false,{...line,operator:other,arrivals},stopOperator,
          Date.parse('2026-11-01T19:10:00+08:00'));
        expect(html).toContain('No prediction');
        const plate = html.match(/<span class="relative flex w-16[^>]+>/)?.[0];
        expect(plate).toContain(styles[stopOperator]);
        expect(badgeCount(html)).toBe(0);
        expect(html).toContain('absolute inset-x-0 bottom-0 flex h-[3px]');
      });
    }
    it(`follows the next bus instead of the ${stopOperator} stop colour when a time exists`, () => {
      const other = stopOperator === 'CTB' ? 'KMB' : 'CTB';
      const arrival = bus(other,'05');
      const html = render(false,{...line,arrivals:[arrival]},stopOperator);
      expect(html.match(/<span class="relative flex w-16[^>]+>/)?.[0]).toContain(styles[other]);
      expect(badgeCount(html)).toBe(1);
    });
  }
});
