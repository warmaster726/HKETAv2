import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseNlbNativeEta,nlbUrls,nlbVariantKey} from '../src/adapters/nlb.js';
import {resolveDeparture} from '../src/departureResolution.js';
import {expandRouteRow} from '../src/catalogue.js';
import type {Arrival,RouteEntry} from '../src/types.js';
const names=(en:string)=>({en,tc:en,sc:null});
const native=(over:Record<string,unknown>={})=>({estimatedArrivals:[{estimatedArrivalTime:'2026-11-01 20:05:00',routeVariantName:'',departed:1,noGPS:0,generateTime:'2026-11-01 20:00:00',...over}]});
const journey={code:'TEST',direction:'I' as const,orig:names('A'),dest:names('Z'),stops:['A','P','Z']};
const entry:RouteEntry={operator:'NLB',code:'TEST',direction:'I',routeId:987,origin:journey.orig,destination:journey.dest,stops:journey.stops};
test('NLB native request context confirms a journey without destination or timetable inference',()=>{
 const [arrival]=parseNlbNativeEta(native(),'P',987,journey);
 assert.equal(arrival!.etaIso,'2026-11-01T20:05:00+08:00');
 assert.equal(arrival!.seq,2);assert.equal(arrival!.state,'live');
 const result=resolveDeparture(arrival!,[entry,{...entry,routeId:988,variant:1}]);
 assert.equal(result.entry,entry);assert.equal(result.evidence,'native-id');assert.equal(result.patternClass,'baseline');
 assert.equal(arrival!.alternatives,undefined);
 assert.match(nlbUrls.nativeEta(987,'P'),/routeId=987&stopId=P/);
});
test('native NLB working names distinguish non-baseline departures inside one routeId',()=>{
 const [arrival]=parseNlbNativeEta(native({routeVariantName:'Via: Hospital',departed:0}),'P',987,journey);
 const result=resolveDeparture(arrival!,[entry]);
 assert.equal(result.entry,entry);assert.equal(result.patternClass,'non-baseline');assert.equal(arrival!.state,'scheduled');
 assert.equal(nlbVariantKey(' Via: A\\u3001B '),'via: a、b');
});
test('empty, malformed and repeated-call native NLB responses remain distinct',()=>{
 assert.deepEqual(parseNlbNativeEta({estimatedArrivals:[]},'P',987,journey),[]);
 assert.throws(()=>parseNlbNativeEta({},'P',987,journey));
 assert.equal(parseNlbNativeEta(native(),'P',987,{...journey,stops:['P','A','P']})[0]!.seq,null);
 assert.deepEqual(parseNlbNativeEta(native(),'OTHER',987,journey),[]);
 assert.equal(parseNlbNativeEta(native({estimatedArrivalTime:''}),'P',987,journey)[0]!.etaIso,null);
});
test('captured native NLB requests distinguish three journeys at a shared pole',()=>{
 const samples=JSON.parse(readFileSync(new URL('./fixtures/nlb-native-evidence.json',import.meta.url),'utf8')).samples;
 const catalogue=JSON.parse(readFileSync(new URL('../../../data/routes.index.json',import.meta.url),'utf8')).routes.map(expandRouteRow) as RouteEntry[];
 const counts:number[]=[];
 for(const sample of samples){
  const e=catalogue.find(e=>e.operator==='NLB'&&e.routeId===sample.routeId)!;
  const arrivals=parseNlbNativeEta(sample.payload,sample.stopId,sample.routeId,{code:e.code,direction:e.direction,orig:e.origin,dest:e.destination,stops:e.stops});
  counts.push(arrivals.length);
  for(const arrival of arrivals){
   assert.equal(resolveDeparture(arrival,catalogue).entry,e);
   assert.equal(arrival.service.kind==='nlb'&&arrival.service.routeId,sample.routeId);
  }
 }
 assert.deepEqual(counts,[2,1,0]);
});
test('native identity resolution and violet classification remain independent for every operator',()=>{
 for(const operator of ['KMB','LWB','CTB','GMB'] as const){
  const e:RouteEntry={...entry,operator,code:'TEST',direction:'I',routeId:operator==='GMB'?987:undefined,routeSeq:operator==='GMB'?2:undefined,
   serviceType:operator==='KMB'||operator==='LWB'?7:undefined,variant:operator==='CTB'?1:undefined,description:operator==='GMB'?names('Busy Hour'):undefined};
  const service:Arrival['service']=operator==='GMB'?{kind:'gmb',operator,region:'NT',routeId:987,routeSeq:2,routeCode:'TEST'}:
   operator==='CTB'?{kind:'ctb',operator,route:'TEST',direction:'I'}:{kind:'kmb',operator,route:'TEST',direction:'I',serviceType:7};
  const a:Arrival={service,stop:{operator,stopId:'P'},seq:2,etaSeq:1,etaIso:'2026-11-01T20:05:00+08:00',remark:null,state:'live',destination:names('Z'),dataTimestamp:null};
  const r=resolveDeparture(a,[e]);assert.equal(r.entry,e);assert.equal(r.patternClass,'non-baseline');
  assert.equal(r.evidence,operator==='CTB'?'native-call':'native-id');
  assert.equal(resolveDeparture({...a,seq:99},[e]).status,'unknown');
  assert.equal(resolveDeparture({...a,stop:{operator:'NLB',stopId:'P'}},[e]).status,'unknown');
 }
});

test('copied advertisements keep native candidate support while reporting a mixed pattern class',()=>{
 const normal={...entry,operator:'KMB' as const,routeId:undefined,serviceType:1};
 const special={...normal,serviceType:7};
 const first:Arrival={service:{kind:'kmb',operator:'KMB',route:'TEST',direction:'I',serviceType:1},stop:{operator:'KMB',stopId:'P'},
  seq:2,etaSeq:1,etaIso:'2026-11-01T20:05:00+08:00',remark:null,state:'live',destination:names('Z'),dataTimestamp:null};
 const second:Arrival={...first,service:{...first.service,kind:'kmb',operator:'KMB',route:'TEST',direction:'I',serviceType:7}};
 const result=resolveDeparture({...first,alternatives:[first,second]},[normal,special]);
 assert.equal(result.status,'ambiguous');assert.equal(result.patternClass,'mixed');assert.equal(result.evidence,'candidate-union');
 assert.deepEqual(result.observations.map(o=>o.candidates),[[normal],[special]]);
 assert.equal(resolveDeparture({...first,seq:0},[normal]).status,'unknown');
});
