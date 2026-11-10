// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {expandRouteRow,parseKmbStopEta,parseCtbStopEta,parseNlbStopEta,parseNlbNativeEta,isSpecialVariant,resolveDeparture,entryKey,type Arrival,type RouteEntry,type RawRouteRow,type ServiceRef} from '@hkbus/core';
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

it.each(['en','tc'])('each independently advertised 84M non-baseline type is violet and follows its own call in %s',lang=>{
 for(const type of [1,2,3]){
  const lines=board(parseKmbStopEta(sample('KMB84M repeated'),'36D7B643B6B5680A').filter(a=>a.service.kind==='kmb'&&a.service.serviceType===type));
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
  expect(buttons.length).toBe(3);act(()=>buttons[buttons.length-1]!.click());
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
  ...(operator==='CTB'?{variant:3}:operator==='NLB'?{routeId:987,special:true}:operator==='GMB'?{routeId:987,routeSeq:2,description:names('Busy Hour')}:{serviceType:7})};
 const arrival:Arrival={service,stop:{operator,stopId:'P'},seq:2,etaSeq:1,etaIso:'2026-11-10T09:50:00+08:00',destination:names('END'),remark:null,state:'live',dataTimestamp:null,
  routeDescription:entry.description??null};
 const line=board([arrival],[entry])[0]!;
 expect(lineMarks(line,{catalogue:[entry]}).departures[0]!.some(mark=>mark.special)).toBe(true);
 expect(isSpecialVariant(entry)).toBe(true);
 expect(entryForDeparture(line.arrivals[0]!,[entry],null)).toBe(entry);
});

it('the whole shipped catalogue preserves violet for every declared non-baseline type or pattern',()=>{
 for(const entry of catalogue){
  const nonstandard=(entry.operator==='KMB'&& (entry.serviceType??1)!==1)||entry.variant!==undefined||entry.special||
    ((entry.operator==='GMB'||entry.operator==='NLB')&&Boolean(entry.description?.en||entry.description?.tc));
  if(nonstandard)expect(entryMarks(entry,catalogue).some(mark=>mark.special),`${entry.operator} ${entry.code}`).toBe(true);
 }
});

it('explicit selection cannot borrow an unsupported native pattern or a contradictory numbered call',()=>{
 const entry:RouteEntry={operator:'CTB',code:'SYNTHETIC',direction:'O',origin:names('A'),destination:names('B'),stops:['A','P','B'],variant:1};
 const arrival:Arrival={service:{kind:'ctb',operator:'CTB',route:'SYNTHETIC',direction:'O'},stop:{operator:'CTB',stopId:'P'},seq:1,etaSeq:1,etaIso:'2026-11-10T09:50:00+08:00',destination:names('B'),remark:null,state:'live',dataTimestamp:null};
 expect(entryForDeparture(arrival,[entry],null)).toBeNull();
 expect(selectDeparturePattern(arrival,entry,[entry])).toBeNull();
 expect(selectDeparturePattern({...arrival,seq:2},{...entry,variant:2},[entry])).toBeNull();
});

it('re-evaluates pattern evidence when exact display copies are folded after catalogue annotation',()=>{
 const raw=parseKmbStopEta(sample('KMB80 copied'),'17F010FBF594E572');
 // Incomplete windows need not pass whole-list copy reconciliation, but the exact common
 // prediction is still folded by the display layer. Its old resolved cache must not survive.
 const partial=raw.filter(a=>a.service.kind==='kmb' && a.service.direction==='O' &&
   (a.service.serviceType===1 || (a.service.serviceType===2 && a.etaSeq===1)));
 const line=board(partial)[0]!;
 const ui=render(line);
 try{
  const group=document.querySelector('[role="group"][aria-label="Choose a possible pattern to follow"]');
  expect(group).not.toBeNull();
  expect(group!.querySelectorAll('button')).toHaveLength(2);
  expect(group!.querySelector('button.text-special')).not.toBeNull();
  const alternate=group!.querySelector<HTMLButtonElement>('button.text-special')!;
  act(()=>alternate.click());
  const [,arrival,,chosen]=ui.follow.mock.calls[0]!;
  expect(chosen.serviceType).toBe(2);
  expect(selectDeparturePattern(arrival,chosen,catalogue)?.uncertain).toBe(true);
  expect(lineMarks({...line,arrivals:[arrival]},{catalogue}).departures[0]!.some(m=>m.special)).toBe(false);
 }finally{ui.close();}
});

it('explicit non-standard minibus metadata remains violet even without a published description',()=>{
 const entry:RouteEntry={operator:'GMB',code:'TEST',direction:'O',routeId:876,routeSeq:1,special:true,
  origin:names('A'),destination:names('Z'),stops:['A','P','Z']};
 expect(isSpecialVariant(entry)).toBe(true);
 expect(entryMarks(entry).some(mark=>mark.special)).toBe(true);
 const arrival:Arrival={service:{kind:'gmb',operator:'GMB',region:'NT',routeId:876,routeSeq:1,routeCode:'TEST'},
  stop:{operator:'GMB',stopId:'P'},seq:2,etaSeq:1,etaIso:'2026-11-10T09:50:00+08:00',
  destination:names('Z'),remark:null,state:'live',dataTimestamp:null};
 expect(lineMarks(board([arrival],[entry])[0]!,{catalogue:[entry]}).departures[0]!.some(mark=>mark.special)).toBe(true);
});


it('every published catalogue call retains its own native pattern candidate and conservative violet consensus',()=>{
 let checked=0;
 for(const entry of catalogue){
  const stopId=entry.stops?.[0] ?? entry.endCall?.[0];
  if(!stopId)continue;
  const seq=entry.stops?.length ? 1 : entry.endCall?.[2] ?? null;
  const operator=entry.operator;
  const service:ServiceRef=operator==='CTB'?{kind:'ctb',operator,route:entry.code,direction:entry.direction}
   :operator==='NLB'?{kind:'nlb',operator,route:entry.code,direction:entry.direction,routeId:entry.routeId!}
   :operator==='GMB'?{kind:'gmb',operator,region:'NT',routeCode:entry.code,routeId:entry.routeId!,routeSeq:entry.routeSeq!}
   :{kind:'kmb',operator,route:entry.code,direction:entry.direction,serviceType:entry.serviceType??1};
  const arrival:Arrival={service,stop:{operator,stopId},seq,etaSeq:1,etaIso:'2026-11-10T09:50:00+08:00',
   destination:entry.destination,remark:null,state:'live',dataTimestamp:null};
  const resolved=resolveDeparture(arrival,catalogue);
  expect(resolved.candidates.some(candidate=>entryKey(candidate)===entryKey(entry)),entryKey(entry)).toBe(true);
  const marks=lineMarks({service,stop:{stopId},description:null,arrivals:[arrival]},{catalogue}).departures[0]!;
  expect(marks.some(mark=>mark.special),entryKey(entry)).toBe(resolved.candidates.every(isSpecialVariant));
  checked++;
 }
 expect(checked).toBeGreaterThan(3000);
});


it.each(['en','tc'])('captured native NLB identities follow directly without batch ambiguity in %s',lang=>{
 const samples=read('../../../packages/core/test/fixtures/nlb-native-evidence.json').samples;
 const raw=read('../../../data/stops.index.json');
 const index={...raw,nlbByRouteId:new Map(raw.nlbJourneys.map((j:any)=>[j.routeId,j]))} as StopIndex;
 const journeys=nlbJourneysAt(index,'240');
 const arrivals=samples.flatMap((sample:any)=>parseNlbNativeEta(sample.payload,'240',sample.routeId,journeys.get(sample.routeId)!));
 expect(arrivals).toHaveLength(3);
 expect(arrivals.every((a:Arrival)=>resolveDeparture(a,catalogue).status==='resolved')).toBe(true);
 const line=board(arrivals)[0]!;
 const ui=render(line,catalogue,lang);
 try{
  expect(document.querySelector('[aria-label="Choose a possible pattern to follow"]')).toBeNull();
  const buttons=[...document.querySelectorAll<HTMLButtonElement>('button[aria-label]')].filter(b=>/Follow this departure|沿路線追蹤此班次/.test(b.getAttribute('aria-label')!));
  expect(buttons).toHaveLength(3);
  for(let i=0;i<buttons.length;i++){
   act(()=>buttons[i]!.click());
   const selected=ui.follow.mock.calls[i]![1] as Arrival;
   expect(entryForDeparture(selected,catalogue,null)?.routeId).toBe(i===2?17:14);
   expect(departurePredictionWindow(selected,line.arrivals)).toHaveLength(1);
  }
  expect(lineMarks(line,{catalogue}).departures.every(list=>list.some(mark=>mark.special))).toBe(true);
 }finally{ui.close();}
});

it.each(['en','tc'])('84M overlapping final-call ads stay separate, violet and explicitly selectable in %s',lang=>{
 const lines=board(parseKmbStopEta(sample('KMB84M repeated'),'36D7B643B6B5680A'));
 const line=lines.find(l=>l.destination?.en==='CHEVALIER GARDEN')!;
 const ui=render(line,catalogue,lang);
 try{
  expect(document.querySelector('button[aria-label^="Follow this departure"]')).toBeNull();
  const group=document.querySelector('[role="group"][aria-label*="possible pattern"], [role="group"][aria-label*="可能走線"]')!;
  const buttons=[...group.querySelectorAll<HTMLButtonElement>('button')];expect(buttons).toHaveLength(2);
  expect(buttons.every(button=>button.classList.contains('text-special'))).toBe(true);
  const expected=resolveDeparture(line.arrivals[0]!,catalogue).candidates;
  for(let i=0;i<buttons.length;i++){
   act(()=>buttons[i]!.click());
   const [,arrival,,chosen]=ui.follow.mock.calls[i]!;
   const selected=selectDeparturePattern(arrival,chosen,catalogue)!;
   expect(selected.uncertain).toBe(true);expect(selected.entry).toBe(expected[i]);
   expect(selected.arrival.seq).toBe(selected.entry.serviceType===2?42:18);
   expect(departurePredictionWindow(selected.arrival,line.arrivals,selected.entry,catalogue)).toHaveLength(2);
  }
 }finally{ui.close();}
});
