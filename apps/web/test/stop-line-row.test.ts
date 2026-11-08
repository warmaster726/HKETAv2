import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,it,expect} from 'vitest';
import type {Arrival} from '@hkbus/core';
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
const pole = (arrival: Arrival): LineGroup => ({
  key:arrival.service.operator,service:arrival.service,operator:arrival.service.operator,
  stop:arrival.stop,destination:arrival.destination,description:null,arrivals:[arrival],state:'live',
  operators:[arrival.service.operator],
});
const line = mergePoleLines([[pole(bus('KMB','02')),pole(bus('CTB','05')),pole(bus('KMB','10'))]])[0]!;
const render = (expanded: boolean) => renderToStaticMarkup(createElement(LanguageProvider,null,
  createElement(StopLineRow,{
    line,now:Date.parse('2026-11-01T19:00:00+08:00'),expanded,pinned:false,alternate:null,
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
