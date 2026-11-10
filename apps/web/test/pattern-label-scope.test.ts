import {describe,it,expect} from 'vitest';
import type {RouteEntry} from '@hkbus/core';
import {entryMarks,lineMarks} from '../src/lineLabels.js';
import {variantName} from '../src/ui.js';

/*
 * Which departures carry "Journey pattern unconfirmed".
 *
 * The label was measured against the live Citybus board at Central Ferry - Bus Terminus
 * (10 Nov 2026, 18:51 HKT): an `11` whose feed sequence matched no published list, a `7`
 * whose kerb genuinely fits two published journeys, and more. The label is only worth reading
 * if it separates those cases instead of printing on all of them.
 */

const names = (en: string) => ({en,tc:en,sc:null});
const stop = {operator:'CTB' as const,stopId:'001145'};
const arrival = (route: string, seq: number, extra: Record<string, unknown> = {}) => ({
  service:{kind:'ctb' as const,operator:'CTB' as const,route,direction:'I' as const},
  stop,destination:names('Shek Pai Wan'),etaIso:'2026-11-10T18:51:00+08:00',etaSeq:1,
  remark:null,state:'live' as const,seq,dataTimestamp:null,...extra,
});
const entry = (variant?: number): RouteEntry => ({
  operator:'CTB',code:'7',direction:'I',origin:names('Central'),destination:names('Shek Pai Wan'),
  stops:['001145','001144','001032'],...(variant === undefined ? {} : {variant}),
} as RouteEntry);
const marksOf = (rows: ReturnType<typeof arrival>[], catalogue: RouteEntry[]) =>
  lineMarks(
    {service:rows[0]!.service,stop,destination:names('Shek Pai Wan'),description:null,arrivals:rows},
    {catalogue,lang:'en'},
  ).departures.map(marks => marks.map(mark => mark.text));

describe('journey-pattern label scope', () => {
  it('says nothing when the catalogue places the bus on one journey', () => {
    const texts = marksOf([arrival('91',1)], [{...entry(),code:'91'}] as RouteEntry[]);
    expect(texts[0]).not.toContain('Journey pattern unconfirmed');
  });

  it('warns when two published journeys both fit this call', () => {
    const texts = marksOf([arrival('7',1)], [entry(), entry(1)]);
    expect(texts[0]).toContain('Journey pattern unconfirmed');
  });

  it('stays quiet when the catalogue simply cannot place the bus', () => {
    // The live `11` case: a feed sequence that matches no published stop list.
    const texts = marksOf([arrival('11',48)], [{...entry(),code:'11'}] as RouteEntry[]);
    expect(texts[0] ?? []).not.toContain('Journey pattern unconfirmed');
  });

  it('keeps the warning neutral: ambiguity between two ordinary journeys is not violet', () => {
    const marks = lineMarks(
      {service:arrival('7',1).service,stop,destination:names('Shek Pai Wan'),description:null,
        arrivals:[arrival('7',1)]},
      {catalogue:[entry(), entry(1)],lang:'en'},
    ).departures[0]!;
    const unconfirmed = marks.find(mark => mark.text === 'Journey pattern unconfirmed')!;
    expect(unconfirmed.special).toBe(false);
  });
});

describe('the ordinary journey is never named', () => {
  it('gives no mark to a KMB row that only has siblings to differ from', () => {
    // A plain service_type 1 row with a special sibling used to be marked for having siblings;
    // with no name to print, that produced an empty violet pill.
    const standard: RouteEntry = {operator:'KMB',code:'5C',direction:'O',origin:names('A'),
      destination:names('B'),serviceType:1};
    const special: RouteEntry = {...standard,serviceType:2};
    expect(entryMarks(standard,[standard,special],'en')).toEqual([]);
    expect(entryMarks(special,[standard,special],'en').map(mark=>mark.text)).toEqual(['Special trip']);
  });

  it('names no journey "Standard" in either language', () => {
    const standard: RouteEntry = {operator:'KMB',code:'5C',direction:'O',origin:names('A'),
      destination:names('B'),serviceType:1};
    for (const lang of ['en','tc'] as const) {
      expect(variantName(standard,[standard,{...standard,serviceType:2}],lang)).toBe('');
    }
  });
});
