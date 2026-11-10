import {test} from 'node:test';
import assert from 'node:assert/strict';
import {linkOverlappingAdvertisements} from '../src/advertisementOverlap.js';
import {resolveDeparture} from '../src/departureResolution.js';
import type {Arrival,RouteEntry} from '../src/types.js';
const names=(en:string)=>({en,tc:en,sc:null});
const entries:RouteEntry[]=[1,8].map(serviceType=>({operator:'KMB',code:'ARBITRARY',direction:'O',serviceType,
  origin:names('A'),destination:names(serviceType===1?'Z':'OTHER'),stops:serviceType===1?['A','P','Z']:['A','P','Z','OTHER']}));
function window(type:number,seq=2):Arrival[]{return [1,2,3].map(etaSeq=>({
  service:{kind:'kmb',operator:'KMB',route:'ARBITRARY',direction:'O',serviceType:type},
  stop:{operator:'KMB',stopId:'P'},seq,etaSeq,etaIso:`2026-11-01T20:${etaSeq*10}:00+08:00`,
  state:'scheduled',destination:names(type===1?'Z':'OTHER'),remark:null,dataTimestamp:'2026-11-01T20:00:00+08:00',
}));}
const normal=window(1),alternate=window(8);

test('directed published call and a complete identical window link possibilities without deleting either destination',()=>{
  const input=[...normal,...alternate];const output=linkOverlappingAdvertisements(input,entries);
  assert.equal(output.length,6);assert.equal(input[0]!.alternatives,undefined);
  assert.deepEqual(output.map(a=>a.service),input.map(a=>a.service));
  assert.deepEqual(output.map(a=>a.destination),input.map(a=>a.destination));
  for(const a of output){
    assert.equal(a.advertisementOverlap,true);assert.equal(a.alternatives!.length,2);
    const r=resolveDeparture(a,entries);assert.equal(r.status,'ambiguous');assert.equal(r.entry,null);
    assert.equal(r.evidence,'possible-overlap');assert.equal(r.patternClass,'mixed');
    assert.deepEqual(r.candidates.map(e=>e.serviceType).sort((a,b)=>a!-b!),[1,8]);
  }
  assert.deepEqual(linkOverlappingAdvertisements(output,entries),output);
});

test('timestamps alone, missing native order, and a single prediction cannot link patterns',()=>{
  for(const catalogue of [[],entries.map(e=>({...e,stops:undefined})),[entries[0]!,{...entries[1]!,stops:['DIFFERENT','P','Z']}],
    [entries[0]!,{...entries[1]!,stops:['A','P','DIFFERENT']}]] as RouteEntry[][]){
    assert.deepEqual(linkOverlappingAdvertisements([...normal,...alternate],catalogue),[...normal,...alternate]);
  }
  assert.deepEqual(linkOverlappingAdvertisements([normal[0]!,alternate[0]!],entries),[normal[0]!,alternate[0]!]);
});

test('different poles, bounds, routes, snapshots and prediction states are never linked',()=>{
  const changes:((a:Arrival)=>Arrival)[]=[
    a=>({...a,stop:{...a.stop,stopId:'ADJACENT'}}),a=>({...a,service:{...a.service,direction:'I'} as Arrival['service']}),
    a=>({...a,service:{...a.service,route:'UNRELATED'} as Arrival['service']}),
    a=>({...a,dataTimestamp:'2026-11-01T20:00:01+08:00'}),a=>({...a,dataTimestamp:null}),
    a=>({...a,state:'live'}),a=>({...a,etaIso:a.etaIso!.replace(':00+08',':01+08')}),
  ];
  for(const change of changes){const input=[...normal,...alternate.map(change)];assert.deepEqual(linkOverlappingAdvertisements(input,entries),input);}
});

test('partial windows and duplicate ranks or timestamps do not manufacture overlap',()=>{
  for(const rows of [alternate.slice(1),alternate.map(a=>({...a,etaSeq:1})),alternate.map(a=>({...a,etaIso:alternate[0]!.etaIso})),
    alternate.map(a=>({...a,etaIso:null})),alternate.map(a=>({...a,etaIso:'bad'}))]){
    const input=[...normal,...rows];assert.deepEqual(linkOverlappingAdvertisements(input,entries),input);
  }
});

test('repeated starting and final calls at the same pole keep different call roles',()=>{
  const catalogue=entries.map(e=>({...e,stops:e.serviceType===1?['P','Z','A','P']:['A','P']}));
  const input=[...window(1,1),...window(8,2)];
  assert.deepEqual(linkOverlappingAdvertisements(input,catalogue),input);
  const final=linkOverlappingAdvertisements([...window(1,4),...window(8,2)],catalogue);
  assert.equal(final.every(a=>a.advertisementOverlap),true);
  assert.equal(final.every(a=>resolveDeparture(a,catalogue).arrivalOnly),true);
});

test('an unknown or non-integer native call cannot claim overlap',()=>{
  for(const seq of [null,0,1.5,99]){const input=[...normal,...alternate.map(a=>({...a,seq}))];
    assert.deepEqual(linkOverlappingAdvertisements(input,entries),input);}
});

test('the same native advertisement is not linked merely because its destination text changes',()=>{
  const input=[...normal,...normal.map(a=>({...a,destination:names('OTHER')}))];
  assert.deepEqual(linkOverlappingAdvertisements(input,entries),input);
});

test('native NLB route IDs use the same evidence rule, not a KMB-specific route exception',()=>{
  const input=[...normal,...alternate].map(a=>({...a,service:{kind:'nlb' as const,operator:'NLB' as const,route:'ARBITRARY',direction:'O' as const,
    routeId:a.service.kind==='kmb'?a.service.serviceType:0},stop:{operator:'NLB' as const,stopId:'P'}}));
  const catalogue=entries.map(e=>({...e,operator:'NLB' as const,routeId:e.serviceType,serviceType:undefined}));
  assert.equal(linkOverlappingAdvertisements(input,catalogue).every(a=>a.advertisementOverlap),true);
});

test('an overlap union invalidates a previously resolved representative',()=>{
  const input=[...normal.map(a=>({...a,resolution:resolveDeparture(a,entries)})),...alternate];
  assert.equal(input[0]!.resolution!.entry,entries[0]);
  const output=linkOverlappingAdvertisements(input,entries);
  assert.equal(output[0]!.resolution,undefined);assert.equal(resolveDeparture(output[0]!,entries).entry,null);
});

test('ETA rank is native list order, not a cross-pattern identity or call-role key',()=>{
  const input=[...normal,...alternate.map(a=>({...a,etaSeq:a.etaSeq+3}))];
  const output=linkOverlappingAdvertisements(input,entries);
  assert.equal(output.every(a=>a.advertisementOverlap),true);
  assert.deepEqual(output.map(a=>a.etaSeq),input.map(a=>a.etaSeq));
});
