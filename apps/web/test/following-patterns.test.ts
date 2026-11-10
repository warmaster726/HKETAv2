// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {expandRouteRow,parseKmbStopEta,parseCtbStopEta,parseNlbStopEta,isSpecialVariant,isStandardVariant,type Arrival,type RouteEntry,type RawRouteRow,type ServiceRef} from '@hkbus/core';
import {buildLines} from '@hkbus/domain';
import {markArrivalOnly,type LineGroup} from '../src/data/lines.js';
import {entryForDeparture,selectDeparturePattern,departurePredictionWindow} from '../src/data/departure.js';
import {nlbJourneysAt,type StopIndex} from '../src/data/stopIndex.js';
import {lineMarks,entryMarks} from '../src/lineLabels.js';
import {StopLineRow} from '../src/views/StopDetailView.js';
import {LanguageProvider} from '../src/i18n.js';
const read=(path:string)=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const catalogue:RouteEntry[]=read('../../../data/routes.index.json').routes.map((r:RawRouteRow)=>expandRouteRow(r));
const samples=read('../../../packages/core/test/fixtures/journey-evidence.json').samples;
const sample=(name:string)=>samples.find((s:{case:string})=>s.case===name).payload;
const names=(en:string)=>({en,tc:en,sc:null});
const now=Date.parse('2026-11-10T09:38:40+08:00');
const board=(arrivals:Arrival[],routes=catalogue)=>markArrivalOnly(buildLines({departures:arrivals}),undefined,routes);
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();});
function render(line:LineGroup,routes=catalogue,lang='en'){
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);localStorage.setItem('hkbus.lang',lang);
 document.body.innerHTML='<div id="root"></div>';const root=createRoot(document.getElementById('root')!);const follow=vi.fn();
 act(()=>root.render(createElement(LanguageProvider,null,createElement(StopLineRow,{
  line,catalogue:routes,stopOperator:line.operator,now,expanded:true,pinned:false,alternate:null,onToggle:()=>{},onPin:()=>{},onTraceDeparture:follow,
 }))));
 return {follow,close:()=>act(()=>root.unmount())};
}

it.each(['en','tc'])('all actual 84M non-baseline types are violet and follow their own call in %s',lang=>{
 const lines=board(parseKmbStopEta(sample('KMB84M repeated'),'36D7B643B6B5680A'));
 for(const type of [1,2,3]){
  const line=lines.find(l=>l.service.kind==='kmb'&&l.service.serviceType===type)!;
  const ui=render(line,catalogue,lang);
  try{
   const marks=lineMarks(line,{catalogue,lang:lang as 'en'|'tc'});
   expect(marks.departures.every(list=>list.some(m=>m.special)=== (type!==1))).toBe(true);
   const buttons=[...document.querySelectorAll<HTMLButtonElement>('button[aria-label]')].filter(b=>/Follow this departure|沿路線追蹤此班次/.test(b.getAttribute('aria-label')!));
   expect(buttons.length).toBeGreaterThan(0);
   act(()=>buttons[0]!.click());
   const selected=ui.follow.mock.calls[0]![1] as Arrival;
   const entry=entryForDeparture(selected,catalogue,null)!;
   expect(entry.serviceType).toBe(type);
   expect(selected.seq).toBe(type===2?42:type===3?18:1);
   if(type!==1)expect(buttons[0]!.querySelector('.text-special')).not.toBeNull();
   if(type===2||type===3)expect(selected.arrivalOnly).toBe(true);
  }finally{ui.close();}
 }
});

it.each(['en','tc'])('copied KMB predictions offer a violet alternate choice without silently following the baseline in %s',lang=>{
 const line=board(parseKmbStopEta(sample('KMB80 copied'),'17F010FBF594E572'))[0]!;
 const ui=render(line,catalogue,lang);
 try{
  expect(document.querySelector('button[aria-label^="Follow this departure"]')).toBeNull();
  const group=document.querySelector('[role="group"][aria-label*="possible pattern"], [role="group"][aria-label*="可能走線"]')!;
  expect(group).not.toBeNull();
  const alternate=group.querySelector<HTMLButtonElement>('button.text-special')!;
  act(()=>alternate.click());
  const [,arrival,,chosen]=ui.follow.mock.calls[0]!;
  expect(chosen.serviceType).toBe(2);
  const selected=selectDeparturePattern(arrival,chosen,catalogue)!;
  expect(selected.uncertain).toBe(true);
  expect(selected.arrival.service).toMatchObject({serviceType:2});
  expect(departurePredictionWindow(selected.arrival,line.arrivals,selected.entry,catalogue)).toHaveLength(3);
  expect(entryForDeparture(arrival,catalogue,null)).toBeNull();
 }finally{ui.close();}
});

it('a shared Citybus call offers the compatible published patterns, not an arbitrary first match',()=>{
 const line=board(parseCtbStopEta(sample('CTB12A repeated'),'001157','12A')).find(l=>l.arrivals.some(a=>a.seq===1))!;
 const ui=render(line);
 try{
  const group=document.querySelector('[role="group"][aria-label="Choose a possible pattern to follow"]')!;
  const alternate=group.querySelector<HTMLButtonElement>('button.text-special')!;
  expect(alternate).not.toBeNull();act(()=>alternate.click());
  const [,arrival,,chosen]=ui.follow.mock.calls[0]!;
  const selected=selectDeparturePattern(arrival,chosen,catalogue)!;
  expect(selected.entry.variant).toBe(chosen.variant);
  expect(selected.arrival.seq).toBe(1);
  expect(selected.uncertain).toBe(true);
 }finally{ui.close();}
});

it('NLB shared predictions can follow an explicitly chosen native routeId without claiming it is confirmed',()=>{
 const raw=read('../../../data/stops.index.json');
 const index={...raw,nlbByRouteId:new Map(raw.nlbJourneys.map((j:any)=>[j.routeId,j]))} as StopIndex;
 const journeys=nlbJourneysAt(index,'240');
 const arrivals=parseNlbStopEta(sample('NLB11 shared'),'240',journeys,[...journeys.keys()],{includeArrivalOnly:true});
 const line=board(arrivals).find(l=>l.arrivals.some(a=>a.etaIso))!;
 const ui=render(line);
 try{
  const group=document.querySelector('[role="group"][aria-label="Choose a possible pattern to follow"]')!;
  const buttons=group.querySelectorAll<HTMLButtonElement>('button');
  /*
   * Only the named journeys are offered. The ordinary service has no name — no "Standard"
   * and no stand-in — so it is not a button, and the row's own "Follow" still follows it.
   */
  expect(buttons.length).toBe(2);
  expect([...buttons].every(button=>button.textContent?.trim())).toBe(true);
  act(()=>buttons[buttons.length-1]!.click());
  const [,arrival,,chosen]=ui.follow.mock.calls[0]!;
  const selection=selectDeparturePattern(arrival,chosen,catalogue)!;
  expect(selection.entry.routeId).toBe(chosen.routeId);
  expect(selection.arrival.service).toMatchObject({kind:'nlb',routeId:chosen.routeId});
  expect(selection.arrival.state).toBe('scheduled');expect(selection.uncertain).toBe(true);
 }finally{ui.close();}
});

it.each(['KMB','LWB','CTB','NLB','GMB'] as const)('arbitrary non-baseline native patterns for %s keep violet and their following identity',operator=>{
 const service:ServiceRef=operator==='CTB'?{kind:'ctb',operator,route:'UNLISTED',direction:'I'}
  :operator==='NLB'?{kind:'nlb',operator,route:'UNLISTED',direction:'I',routeId:987}
  :operator==='GMB'?{kind:'gmb',operator,region:'NT',routeCode:'UNLISTED',routeId:987,routeSeq:2}
  :{kind:'kmb',operator,route:'UNLISTED',direction:'I',serviceType:7};
 const entry:RouteEntry={operator:operator==='LWB'?'KMB':operator,code:'UNLISTED',direction:'I',origin:names('START'),destination:names('END'),stops:['A','P','Z'],
  ...(operator==='CTB'?{variant:3}:operator==='NLB'?{routeId:987,special:true}:operator==='GMB'?{routeId:987,routeSeq:2,description:names('Short working')}:{serviceType:7})};
 // A non-baseline pattern is special only against the whole bound: a lone row is its own
 // standard. The plain row is the published service the special one differs from.
 const plain:RouteEntry={operator:entry.operator,code:'UNLISTED',direction:'I',origin:names('START'),destination:names('END'),stops:['A','P','Z'],
  ...(operator==='NLB'?{routeId:986}:operator==='GMB'?{routeId:987,routeSeq:2}:{})};
 const arrival:Arrival={service,stop:{operator,stopId:'P'},seq:2,etaSeq:1,etaIso:'2026-11-10T09:50:00+08:00',destination:names('END'),remark:null,state:'live',dataTimestamp:null,
  routeDescription:entry.description??null};
 const line=board([arrival],[entry])[0]!;
 expect(lineMarks(line,{catalogue:[plain,entry]}).departures[0]!.some(mark=>mark.special)).toBe(true);
 expect(isSpecialVariant(entry)).toBe(true);
 expect(entryForDeparture(line.arrivals[0]!,[entry],null)).toBe(entry);
});

it('the whole shipped catalogue preserves violet for every non-standard journey',()=>{
 for(const entry of catalogue){
  // A description alone no longer makes a journey special: "Overnight service" and "Busy Hour"
  // name when the standard route runs. The bound's verdict is the single source of truth.
  if(!isStandardVariant(entry,catalogue)){
   expect(entryMarks(entry,catalogue).some(mark=>mark.special),`${entry.operator} ${entry.code}`).toBe(true);
  }
 }
});

it('explicit selection cannot borrow an unsupported native pattern or a contradictory numbered call',()=>{
 const entry:RouteEntry={operator:'CTB',code:'SYNTHETIC',direction:'O',origin:names('A'),destination:names('B'),stops:['A','P','B'],variant:1};
 const arrival:Arrival={service:{kind:'ctb',operator:'CTB',route:'SYNTHETIC',direction:'O'},stop:{operator:'CTB',stopId:'P'},seq:1,etaSeq:1,etaIso:'2026-11-10T09:50:00+08:00',destination:names('B'),remark:null,state:'live',dataTimestamp:null};
 expect(entryForDeparture(arrival,[entry],null)).toBeNull();
 expect(selectDeparturePattern(arrival,entry,[entry])).toBeNull();
 expect(selectDeparturePattern({...arrival,seq:2},{...entry,variant:2},[entry])).toBeNull();
});
