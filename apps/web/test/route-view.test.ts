import {readFileSync} from 'node:fs';
import {expandRouteRow,type StopInfo} from '@hkbus/core';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {useQuery} from '@tanstack/react-query';
import {beforeEach, expect, it, vi} from 'vitest';
import type {RouteEntry} from '@hkbus/core';
import type {StopIndex} from '../src/data/stopIndex.js';
import {LanguageProvider} from '../src/i18n.js';
import {RouteView} from '../src/views/RouteView.js';
import type {JointLineChoices} from '../src/data/jointLine.js';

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
  expect(html).toContain('aria-label="Service option"');
  // Every variant is selectable. The ordinary choice is the plain, non-violet "Standard" pill.
  const variantGroup = html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  const standardPill = variantGroup.match(/<button[^>]*>Standard<\/button>/)?.[0] ?? "";
  expect(standardPill).not.toBe("");
  expect(standardPill).not.toContain("bg-special-soft");
  expect(variantGroup).toContain("Test alternate");
  expect(variantGroup).toContain("break-words");
  expect(variantGroup).not.toContain("truncate");
  expect(vi.mocked(useQuery).mock.calls.some(([options]) => options.queryKey[0] === 'route-running')).toBe(false);
});

const referenceNow = Date.parse('2026-11-01T20:00:00+08:00');
const minute = (n: number) => referenceNow + n * 60_000;
function followingHtml({
  upstream = [minute(1)], anchorWindow = [minute(5)], downstream = [minute(9)],
  now = referenceNow, updatedAt = now, failed = false, anchorKey = 'KMB:b', anchorSeq = 2 as number|null,
  loading = false, fetching = false, duplicate = false, selectedWindow = undefined as number[]|undefined,
  stopNames = ['a','b','c'],
} = {}) {
  const rows = ['a','b',duplicate ? 'b' : 'c'].map((id,i) => ({seq:i+1,distanceM:0,
    stop:{operator:'KMB',stopId:id,name:{en:stopNames[i]!,tc:stopNames[i]!,sc:null},lat:22.3,lng:114.17}}));
  const byCall = new Map([['KMB:a:1',upstream],['KMB:b:2',anchorWindow],[duplicate ? 'KMB:b:3' : 'KMB:c:3',downstream]]);
  vi.mocked(useQuery).mockImplementation(((options: {queryKey: unknown[]}) =>
    options.queryKey[0] === 'route-stops'
      ? {data:{rows,published:3},isLoading:false,isError:false,dataUpdatedAt:updatedAt}
      : {data:loading ? undefined : {byCall},isLoading:loading,isFetching:fetching,isError:failed,dataUpdatedAt:updatedAt}) as typeof useQuery);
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
  expect(html).not.toContain('There are not enough current arrival times');
});

it('shows full stop names in the detailed route stop list',()=>{
  const longName='Kowloon Bay (Zero Carbon Building and nearby interchange)';
  const html=followingHtml({stopNames:['Origin',longName,'Terminus']});
  expect(html).toContain(`class="break-words text-[14px] font-semibold leading-tight">${longName}</p>`);
  expect(html).not.toContain('class="truncate text-[14px] font-semibold leading-tight"');
});

it('anchors a unique native stop when the ETA and route-list sequence numbers differ',()=>{
  const html=followingHtml({anchorSeq:1});
  expect(html).toContain('Following the 20:05 departure');
  expect(html).toContain('>20:05<');
  expect(html).toContain('>20:09<');
  expect(html).not.toContain('There are not enough current arrival times');
});

it('leaves a gap for excessive isolated-prediction drift instead of rolling to a later bus',()=>{
  const html=followingHtml({anchorWindow:[minute(7)]});
  expect(html).toContain('Following the 20:05 departure');
  expect(html).toContain('There are not enough current arrival times');
  expect(html).not.toContain('>20:05<');
  expect(html).not.toContain('>20:07<');
  expect(html).not.toContain('>20:09<');
});

it('labels the expired original selection as an earlier prediction, not a current ETA',()=>{
  const html=followingHtml({now:minute(9)});
  expect(html).toContain('There are not enough current arrival times');
  expect(html).toContain('>20:05<');
  expect(html).toContain('Earlier estimate — not a record of when the bus arrived');
  expect(html).not.toContain('>20:09<');
});

it.each([{failed:true},{updatedAt:referenceNow-60_001}])('does not show cached ETA cells after a failed or stale refresh: %j',options=>{
  const html=followingHtml(options);
  expect(html).toContain('There are not enough current arrival times');
  expect(html).not.toContain('>20:05<');
  expect(html).not.toContain('>20:09<');
});

it('does not attach an absent native anchor to a coincidentally matching sequence number',()=>{
  const html=followingHtml({anchorKey:'KMB:not-on-route'});
  expect(html).toContain('There are not enough current arrival times');
  expect(html).not.toContain('>20:05<');
});

it('does not choose a lap when the tapped repeated pole has no published call sequence',()=>{
  const html=followingHtml({anchorSeq:null,duplicate:true});
  expect(html).toContain('There are not enough current arrival times');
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
  expect(html).toContain('Estimated from arrival times');
  expect(html).not.toContain('≈');
  expect(html).not.toContain('Best-effort following:');
  expect(html).not.toContain('Hover a time for its status.');
  expect(html).not.toContain('There are not enough current arrival times');
});

it('shows more than the tapped row for an ordinary multi-bus prediction window',()=>{
  const html=followingHtml({upstream:[minute(1),minute(11)],anchorWindow:[minute(5),minute(15)],downstream:[minute(9),minute(19)]});
  expect(html).toContain('>20:01<');
  expect(html).toContain('>20:05<');
  expect(html).toContain('>20:09<');
  expect(html).toContain('not live bus tracking');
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


it.each(['en','tc'] as const)('renders every published NLB partial-service flag in %s using native stop IDs',lang=>{
  const raw=JSON.parse(readFileSync(new URL('../../../data/routes.index.json',import.meta.url),'utf8'));
  const directory=JSON.parse(readFileSync(new URL('../../../data/stops.index.json',import.meta.url),'utf8'));
  const entries:RouteEntry[]=raw.routes.filter((r:{o:string})=>r.o==='NLB').map(expandRouteRow);
  const stops:StopInfo[]=directory.stops.filter((s:{o:string})=>s.o==='NLB').map((s:{id:string,n:string[],lat:number,lng:number})=>({
    operator:'NLB',stopId:s.id,name:{en:s.n[0]!,tc:s.n[1]!,sc:s.n[2]??null},lat:s.lat,lng:s.lng,
  }));
  const byKey=new Map(stops.map(s=>[`NLB:${s.stopId}`,s]));
  const index={gmbByKey:new Map(),ctbByRoute:new Map(),nlbByRouteId:new Map(directory.nlbJourneys.map((j:{routeId:number})=>[j.routeId,j])),byKey,stops} as unknown as StopIndex;
  const wording=lang==='tc'?'只限部分班次':'Some departures only';
  let total=0;
  vi.stubGlobal('localStorage',{getItem:()=>lang});
  try{
    for(const entry of entries){
      const rows=entry.stops!.map((id,i)=>({seq:i+1,distanceM:0,stop:byKey.get(`NLB:${id}`)!}));
      vi.mocked(useQuery).mockImplementation(((options:{queryKey:unknown[]})=>
        options.queryKey[0]==='route-stops'
          ? {data:{rows,published:rows.length},isLoading:false,isError:false}
          : {data:undefined,isLoading:false,isError:false}) as typeof useQuery);
      const html=renderToStaticMarkup(createElement(LanguageProvider,null,createElement(RouteView,{
        entry,index,now:referenceNow,origin:{lat:22.3,lng:114.17},variants:[entry],operators:['NLB'],directions:{O:entry,I:null},
        anchor:null,backLabel:'Stops',onBack:()=>{},onSwitchDirection:()=>{},onSwitchVariant:()=>{},onOpenStop:()=>{},
      })));
      const expected=rows.filter(row=>entry.optionalStops?.includes(row.stop.stopId)).length;
      const actual=html.split(`>${wording}<`).length-1;
      expect(actual,`NLB ${entry.code}, native journey ${entry.routeId}`).toBe(expected);
      total+=actual;
    }
    expect(total).toBe(57);
  }finally{vi.unstubAllGlobals();}
});


it('shows animated following loading feedback and ETA placeholders while the first timeline loads',()=>{
  const html=followingHtml({loading:true,fetching:true});
  expect(html).toContain('role="status"');
  expect(html).toContain('Tracing…');
  expect(html).toContain('animate-spin');
  expect(html).toContain('animate-pulse');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('motion-reduce:animate-none');
  expect(html).not.toContain('There are not enough current arrival times');
});

it('shows refresh activity without removing usable native-call times',()=>{
  const html=followingHtml({fetching:true});
  expect(html).toContain('animate-spin');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('>20:01<');
  expect(html).toContain('>20:05<');
  expect(html).toContain('>20:09<');
});

it('does not attach a numbered anchor to a different unique native call',()=>{
  const html=followingHtml({anchorSeq:99});
  expect(html).toContain('There are not enough current arrival times');
  expect(html).not.toContain('>20:05<');
});

const renderVariantSwitch = (variants: RouteEntry[]) => {
  const entry = variants[0]!;
  const index = {gmbByKey:new Map(),ctbByRoute:new Map(),nlbByRouteId:new Map(),stops:[],byKey:new Map()} as unknown as StopIndex;
  return renderToStaticMarkup(createElement(LanguageProvider,null,createElement(RouteView, {
    entry,index,now:Date.parse('2026-11-01T20:00:00+08:00'),origin:{lat:22.3,lng:114.17},variants,operators:['KMB'],
    directions:{O:entry,I:null},anchor:null,backLabel:'Stops',onBack:() => {},onSwitchDirection:() => {},
    onSwitchVariant:() => {},onOpenStop:() => {},onClearAnchor:() => {},
  })));
};

it('keeps a one-journey line simple and shows every journey when there is a choice', () => {
  const entry: RouteEntry = {
    operator:'KMB',code:'5C',direction:'O',serviceType:1,
    origin:{en:'Origin',tc:'Origin',sc:null},destination:{en:'Destination',tc:'Destination',sc:null},
  };
  expect(renderVariantSwitch([entry])).not.toContain('aria-label="Service option"');

  const special: RouteEntry = {...entry,serviceType:2};
  const html = renderVariantSwitch([entry,special]);
  expect(html).toContain('aria-label="Service option"');
  const variantGroup = html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
  const standardPill = variantGroup.match(/<button[^>]*>Standard<\/button>/)?.[0] ?? '';
  expect(standardPill).not.toBe('');
  expect(standardPill).not.toContain('bg-special-soft');
  expect(variantGroup).toContain('Special trip');
});

it('shows the ordinary option as a plain 正常班次 selector in Traditional Chinese', () => {
  const entry: RouteEntry = {
    operator:'KMB',code:'5C',direction:'O',serviceType:1,
    origin:{en:'Origin',tc:'起點',sc:null},destination:{en:'Destination',tc:'終點',sc:null},
  };
  const special: RouteEntry = {...entry,serviceType:2};
  vi.stubGlobal('localStorage',{getItem:()=> 'tc'});
  try {
    const html = renderVariantSwitch([entry,special]);
    const standardPill = html.match(new RegExp('<button[^>]*>正常班次</button>'))?.[0] ?? '';
    expect(standardPill).not.toBe('');
    expect(standardPill).not.toContain('bg-special-soft');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('shows the standard option on a joint-line selector without marking it violet', () => {
  const entry: RouteEntry = {
    operator:'KMB',code:'101',direction:'O',serviceType:1,
    origin:{en:'Origin',tc:'Origin',sc:null},destination:{en:'Destination',tc:'Destination',sc:null},
  };
  const special: RouteEntry = {...entry,serviceType:2};
  const joint: JointLineChoices = {
    axisKind:'bound',
    axes:[{id:'axis',label:'Outbound',title:'Origin → Destination',active:true,row:entry}],
    journeys:[
      {id:'standard',label:'Standard',special:false,reason:null,active:true,row:entry},
      {id:'special',label:'Special trip',special:true,reason:'service',active:false,row:special},
    ],
  };
  const index = {gmbByKey:new Map(),ctbByRoute:new Map(),nlbByRouteId:new Map(),stops:[],byKey:new Map()} as unknown as StopIndex;
  const html = renderToStaticMarkup(createElement(LanguageProvider,null,createElement(RouteView, {
    entry,index,now:Date.parse('2026-11-01T20:00:00+08:00'),origin:{lat:22.3,lng:114.17},variants:[entry,special],
    operators:['KMB','CTB'],directions:{O:entry,I:null},joint,anchor:null,backLabel:'Stops',onBack:()=>{},
    onSwitchDirection:()=>{},onSwitchVariant:()=>{},onOpenStop:()=>{},onClearAnchor:()=>{},
  })));
  const group = html.match(/<div role="group" aria-label="Service option"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
  const standardPill = group.match(/<button[^>]*>Standard<\/button>/)?.[0] ?? '';
  expect(standardPill).not.toBe('');
  expect(standardPill).not.toContain('bg-special-soft');
  expect(group).toContain('Special trip');
});
