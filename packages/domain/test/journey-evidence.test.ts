import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildLines,dropCopies,onePerTime,type DepartureLike} from '../src/lines.js';
import {isSpecialDeparture} from '../src/specials.js';
const bus=(type:number,minute:number,over:Partial<DepartureLike>={}):DepartureLike=>({service:{kind:'kmb',operator:'KMB',route:'TEST',direction:'O',serviceType:type},stop:{operator:'KMB',stopId:'A'},seq:1,etaIso:new Date(Date.UTC(2026,10,1,2,minute)).toISOString(),state:'live',destination:{en:'Z',tc:'Z'},...over});
test('copy reconciliation is immutable and idempotent and preserves native evidence',()=>{
  const raw=[bus(1,0),bus(1,20),bus(2,0),bus(2,20)];const before=JSON.stringify(raw);
  const result=dropCopies(raw);assert.equal(result.length,2);assert.equal(result[0]!.alternatives?.length,2);
  assert.equal(result[0]!.journeyAmbiguous,true);assert.deepEqual(dropCopies(result),result);
  assert.equal(JSON.stringify(raw),before);
});
test('matching time lists never reconcile neighbouring poles, opposite bounds, or different destinations',()=>{
  const base=bus(1,0);
  for(const other of [bus(2,0,{stop:{operator:'KMB',stopId:'B'}}),bus(2,0,{service:{...base.service,serviceType:2,direction:'I'}}),bus(2,0,{destination:{en:'Y',tc:'Y'}})]){
    assert.equal(dropCopies([base,other]).length,2);assert.equal(onePerTime([base,other]).length,2);
  }
});
test('different visits and final/boarding roles survive even if the ETA timestamp is identical',()=>{
  const first=bus(1,0);const final=bus(1,0,{seq:12,arrivalOnly:true});
  assert.equal(onePerTime([first,final]).length,2);
  assert.equal(onePerTime([first,{...first,arrivalOnly:true}]).length,2);
  const repeated=[first,final,bus(2,0),bus(2,0,{seq:12})];assert.equal(dropCopies(repeated).length,4);
});
test('separate operator ETA ranks at the same timestamp are not timestamp-only duplicates',()=>{
  const first={...bus(1,0),etaSeq:1};const next={...first,etaSeq:2};
  assert.equal(onePerTime([first,next]).length,2);
});
test('same-bound different destinations remain separate flat rows for every bus feed',()=>{
  for(const kind of ['kmb','ctb','nlb'] as const){
    const a={...bus(1,0),service:{...bus(1,0).service,kind}};
    const b={...a,destination:{en:'Y',tc:'Y'}};
    assert.equal(buildLines({departures:[a,b]}).length,2);
  }
});
test('a copied representative cannot lend an explicit special remark to another possible journey',()=>{
  const first=bus(1,0);const second=bus(2,0,{remark:{en:'Special Departure'}});
  const combined=dropCopies([first,second])[0]!;assert.equal(isSpecialDeparture(combined),false);
  assert.equal(isSpecialDeparture({...combined,alternatives:[{...first,remark:{en:'Special Departure'}},second]}),true);
});

test('copied alternate schedules reconcile even when the baseline has a different timetable',()=>{
  const raw=[bus(1,0),bus(1,20),bus(2,5),bus(2,25),bus(3,5),bus(3,25)];
  const result=dropCopies(raw);
  assert.equal(result.length,4);
  const alternate=result.filter(a=>a.service.serviceType===2);
  assert.equal(alternate.length,2);
  assert.ok(alternate.every(a=>a.alternatives?.length===2 && a.journeyAmbiguous));
  assert.ok(alternate.every(isSpecialDeparture));
  assert.deepEqual(dropCopies(result),result);
  assert.equal(raw.length,6);
});

test('every evidence-combining path invalidates derived pattern caches without mutating its inputs',()=>{
  const first={...bus(1,0),resolution:{status:'resolved',entry:'baseline'}};
  const second={...bus(2,0),resolution:{status:'resolved',entry:'alternate'}};
  for(const output of [dropCopies([first,second]),onePerTime([first,second])]){
    assert.equal(output.length,1);
    assert.equal(output[0]!.resolution,undefined);
    assert.equal(output[0]!.alternatives?.length,2);
    assert.equal(output[0]!.journeyAmbiguous,true);
    assert.equal(first.resolution.entry,'baseline');
    assert.equal(second.resolution.entry,'alternate');
  }
});

test('NLB copied native windows preserve route IDs without duplicating a shared schedule',()=>{
 const nlb=(routeId:number,minute:number,seq:number,description='')=>({...bus(1,minute),
  service:{kind:'nlb' as const,operator:'NLB' as const,route:'TEST',direction:'O' as const,routeId},
  seq,routeDescription:description?{en:description,tc:description}:null});
 const result=dropCopies([nlb(14,0,3),nlb(14,20,3),nlb(18,0,2),nlb(18,20,2)]);
 assert.equal(result.length,2);
 assert.ok(result.every(a=>a.alternatives?.length===2&&a.journeyAmbiguous));
 assert.equal(dropCopies([nlb(14,0,3,'Via: Hospital'),nlb(18,0,2,'Via: Prison')]).length,2);
 assert.equal(onePerTime([nlb(14,0,3,'Via: Hospital'),nlb(14,0,3,'Via: Prison')]).length,2);
});
