import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {useQuery} from '@tanstack/react-query';
import {beforeEach, expect, it, vi} from 'vitest';
import type {RouteEntry} from '@hkbus/core';
import type {StopIndex} from '../src/data/stopIndex.js';
import {LanguageProvider} from '../src/i18n.js';
import {RouteView} from '../src/views/RouteView.js';

vi.mock('@tanstack/react-query', () => ({useQuery:vi.fn()}));
beforeEach(() => {
  vi.mocked(useQuery).mockReset();
  vi.mocked(useQuery).mockImplementation(((options: {queryKey: unknown[]}) =>
    options.queryKey[0] === 'route-running'
      ? {data:{standard:true,specials:[]},isLoading:false,isError:false}
      : {data:undefined,isLoading:false,isError:false}) as typeof useQuery);
});

it.each(['KMB','CTB'] as const)('omits the running-now sentence and its polling for %s without removing variant switches', operator => {
  const entry: RouteEntry = {
    operator,code:'5C',direction:'O',serviceType:1,
    origin:{en:'Origin',tc:'Origin',sc:null},destination:{en:'Destination',tc:'Destination',sc:null},
  };
  const alternate: RouteEntry = {...entry,serviceType:2,variant:2,description:{en:'Test alternate',tc:'Test alternate',sc:null}};
  const index = {gmbByKey:new Map(),ctbByRoute:new Map(),nlbByRouteId:new Map(),stops:[],byKey:new Map()} as unknown as StopIndex;
  const html = renderToStaticMarkup(createElement(LanguageProvider,null,createElement(RouteView, {
    entry,index,now:Date.parse('2026-11-01T20:00:00+08:00'),origin:{lat:22.3,lng:114.17},variants:[entry,alternate],operators:[operator],
    directions:{O:entry,I:null},anchor:null,backLabel:'Stops',onBack:() => {},onSwitchDirection:() => {},
    onSwitchVariant:() => {},onOpenStop:() => {},onClearAnchor:() => {},
  })));
  expect(html).not.toContain('Running now:');
  expect(html).toContain('aria-label="Service variant"');
  expect(html).toContain('Standard');
  expect(vi.mocked(useQuery).mock.calls.some(([options]) => options.queryKey[0] === 'route-running')).toBe(false);
});

const referenceNow = Date.parse('2026-11-01T20:00:00+08:00');
const minute = (n: number) => referenceNow + n * 60_000;
function followingHtml({
  upstream = [minute(1)], anchorWindow = [minute(5)], downstream = [minute(9)],
  now = referenceNow, updatedAt = now, failed = false, anchorKey = 'KMB:b', anchorSeq = 2 as number|null,
  duplicate = false, selectedWindow = undefined as number[]|undefined,
} = {}) {
  const rows = ['a','b',duplicate ? 'b' : 'c'].map((id,i) => ({seq:i+1,distanceM:0,
    stop:{operator:'KMB',stopId:id,name:{en:id,tc:id,sc:null},lat:22.3,lng:114.17}}));
  const byCall = new Map([['KMB:a:1',upstream],['KMB:b:2',anchorWindow],[duplicate ? 'KMB:b:3' : 'KMB:c:3',downstream]]);
  vi.mocked(useQuery).mockImplementation(((options: {queryKey: unknown[]}) =>
    options.queryKey[0] === 'route-stops'
      ? {data:{rows,published:3},isLoading:false,isError:false,dataUpdatedAt:updatedAt}
      : {data:{byCall},isLoading:false,isError:failed,dataUpdatedAt:updatedAt}) as typeof useQuery);
  const entry:RouteEntry={operator:'KMB',code:'1',direction:'O',serviceType:1,
    origin:{en:'a',tc:'',sc:null},destination:{en:'c',tc:'',sc:null}};
  const index={gmbByKey:new Map(),ctbByRoute:new Map(),nlbByRouteId:new Map(),byKey:new Map()} as unknown as StopIndex;
  return renderToStaticMarkup(createElement(LanguageProvider,null,createElement(RouteView,{
    entry,index,now,origin:{lat:22.3,lng:114.17},variants:[entry],operators:['KMB'],directions:{O:entry,I:null},
    anchor:{stopKey:anchorKey,seq:anchorSeq,atMs:minute(5),ordinal:'Next',times:selectedWindow},
    backLabel:'Stops',onBack:()=>{},onSwitchDirection:()=>{},onSwitchVariant:()=>{},onOpenStop:()=>{},onClearAnchor:()=>{},
  })));
}

it('shows valid native-call matches while the selected anchor remains current',()=>{
  const html=followingHtml();
  expect(html).toContain('>20:01<');
  expect(html).toContain('>20:05<');
  expect(html).toContain('>20:09<');
  expect(html).not.toContain('There is not enough current data');
});

it('leaves a gap for excessive isolated-prediction drift instead of rolling to a later bus',()=>{
  const html=followingHtml({anchorWindow:[minute(7)]});
  expect(html).toContain('Following the 20:05 departure');
  expect(html).toContain('There is not enough current data');
  expect(html).not.toContain('>20:05<');
  expect(html).not.toContain('>20:07<');
  expect(html).not.toContain('>20:09<');
});

it('labels the expired original selection as an earlier prediction, not a current ETA',()=>{
  const html=followingHtml({now:minute(7)});
  expect(html).toContain('There is not enough current data');
  expect(html).toContain('>20:05<');
  expect(html).toContain('Earlier prediction — not an actual arrival record');
  expect(html).not.toContain('>20:09<');
});

it.each([{failed:true},{updatedAt:referenceNow-60_001}])('does not show cached ETA cells after a failed or stale refresh: %j',options=>{
  const html=followingHtml(options);
  expect(html).toContain('There is not enough current data');
  expect(html).not.toContain('>20:05<');
  expect(html).not.toContain('>20:09<');
});

it('does not attach an absent native anchor to a coincidentally matching sequence number',()=>{
  const html=followingHtml({anchorKey:'KMB:not-on-route'});
  expect(html).toContain('There is not enough current data');
  expect(html).not.toContain('>20:05<');
});

it('does not choose a lap when the tapped repeated pole has no published call sequence',()=>{
  const html=followingHtml({anchorSeq:null,duplicate:true});
  expect(html).toContain('There is not enough current data');
  expect(html).not.toContain('>20:05<');
});

it('does not display an earliest-time guess when a downstream window is ambiguous',()=>{
  const html=followingHtml({downstream:[minute(9),minute(19)]});
  expect(html).toContain('>20:05<');
  expect(html).not.toContain('>20:09<');
  expect(html).not.toContain('>20:19<');
});


it('updates the tapped ETA when its captured window supports a bounded prediction shift',()=>{
  const html=followingHtml({anchorWindow:[minute(7),minute(17)],selectedWindow:[minute(5),minute(15)]});
  expect(html).toContain('Following the 20:05 departure');
  expect(html).toContain('>20:07<');
  expect(html).toContain('>20:09<');
  expect(html).toContain('Inferred operator prediction');
  expect(html).not.toContain('≈');
  expect(html).not.toContain('Best-effort following:');
  expect(html).not.toContain('Hover a time for its status.');
  expect(html).not.toContain('There is not enough current data');
});

it('shows more than the tapped row for an ordinary multi-bus prediction window',()=>{
  const html=followingHtml({upstream:[minute(1),minute(11)],anchorWindow:[minute(5),minute(15)],downstream:[minute(9),minute(19)]});
  expect(html).toContain('>20:01<');
  expect(html).toContain('>20:05<');
  expect(html).toContain('>20:09<');
  expect(html).toContain('not vehicle tracking');
  expect(html).not.toContain('>20:19<');
});


it('omits approximation markers and the matching explanation without removing useful stop times',()=>{
  const html=followingHtml();
  expect(html).not.toContain('≈');
  expect(html).not.toContain('Best-effort following:');
  expect(html).not.toContain('The heading keeps your original selection.');
  expect(html).toContain('Following the 20:05 departure');
  expect(html).toContain('>20:01<');
  expect(html).toContain('>20:05<');
  expect(html).toContain('>20:09<');
});
