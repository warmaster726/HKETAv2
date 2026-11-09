import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,expect,it,vi} from 'vitest';
import type {StopCluster} from '@hkbus/core';
import {StopDetailView} from '../src/views/StopDetailView.js';
import {LanguageProvider} from '../src/i18n.js';
import type {StopIndex} from '../src/data/stopIndex.js';
import {fetchPoleLines} from '../src/data/lines.js';
import * as api from '../src/api.js';

const names={en:'Test Stop',tc:'測試車站',sc:null};
const poles=['good','failed'].map(stopId=>({operator:'KMB' as const,stopId,name:names,lat:22.3,lng:114.17,distanceM:0}));
const cluster:StopCluster={id:'test',name:names,lat:22.3,lng:114.17,distanceM:0,operators:['KMB'],members:[poles[0]!],poles};
const index:StopIndex={generatedAt:'',counts:{},stops:poles,byKey:new Map(poles.map(pole=>[`KMB:${pole.stopId}`,pole])),ctbStopRoutes:{},ctbByRoute:new Map(),gmbRoutes:[],gmbByKey:new Map(),nlbStopRoutes:{},nlbByRouteId:new Map()};
const noop=()=>{};
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
function render(client:QueryClient,lang:'en'|'tc') {
 vi.stubGlobal('localStorage',{getItem:()=>lang});
 return renderToStaticMarkup(createElement(QueryClientProvider,{client},createElement(LanguageProvider,null,createElement(StopDetailView,{
 cluster,index,routes:[],now:Date.parse('2026-11-01T12:00:00+08:00'),backLabel:'Back',onBack:noop,hasPin:()=>false,pinIdFor:()=>'',onTogglePin:noop,onTraceDeparture:noop,
 }))));
}
function setup(){return new QueryClient({defaultOptions:{queries:{enabled:false,retry:false,gcTime:Infinity}}});}
async function fail(client:QueryClient,id:string){await client.fetchQuery({queryKey:['pole-lines','KMB',id],queryFn:async()=>{throw new Error('Offline');}}).catch(()=>{});}

it.each(['en','tc'] as const)('keeps reachable lines visible with partial-failure feedback in %s',async lang=>{
 const client=setup();vi.spyOn(api,'getJson').mockResolvedValue({type:'ETA',version:'2.0',generated_timestamp:'2026-11-01T12:00:00+08:00',data:[{
 co:'KMB',route:'1',dir:'O',service_type:1,seq:1,eta_seq:1,eta:'2026-11-01T12:05:00+08:00',dest_en:'Reachable Destination',dest_tc:'可達目的地'
 }]});
 client.setQueryData(['pole-lines','KMB','good'],await fetchPoleLines(poles[0]!,index));await fail(client,'failed');
 const html=render(client,lang);expect(html).toContain(lang==='en'?'Some arrival data could not be loaded':'部分到站資料未能載入');expect(html).toContain(lang==='en'?'Reachable Destination':'可達目的地');expect(html).not.toContain('animate-pulse');client.clear();
});
it.each(['en','tc'] as const)('all failed poles show an error, not an endless skeleton or an empty-stop claim in %s',async lang=>{
 const client=setup();await fail(client,'good');await fail(client,'failed');const html=render(client,lang);
 expect(html).toContain(lang==='en'?'Could not load arrivals':'無法載入本站');expect(html).not.toContain('animate-pulse');expect(html).not.toContain(lang==='en'?'No lines are listed':'本站沒有');client.clear();
});
it('a legitimately empty stop remains an ordinary empty result without an error warning',()=>{
 const client=setup();client.setQueryData(['pole-lines','KMB','good'],[]);client.setQueryData(['pole-lines','KMB','failed'],[]);
 const html=render(client,'en');expect(html).toContain('No lines are listed for this stop');expect(html).not.toContain('Retrying automatically');client.clear();
});
