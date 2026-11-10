import assert from 'node:assert/strict';
import {test} from 'node:test';
import {foldOverlappingAdvertisements} from '../src/overlapPresentation.js';
import type {Arrival} from '../src/types.js';

const destination = {en:'Chevalier Garden',tc:'翠竹花園',sc:null};
const other = {en:'Lok Fu',tc:'樂富',sc:null};

const kmb = (type: number, time: string, extra: Partial<Arrival> = {}): Arrival => ({
  service:{kind:'kmb',operator:'KMB',route:'84M',direction:'O',serviceType:type},
  stop:{operator:'KMB',stopId:'36D7B643B6B5680A'},destination,etaIso:time,etaSeq:1,
  remark:null,state:'live',seq:42,dataTimestamp:null,...extra,
});
const ctb = (time: string, extra: Partial<Arrival> = {}): Arrival => ({
  service:{kind:'ctb',operator:'CTB',route:'969',direction:'I'},
  stop:{operator:'CTB',stopId:'001115'},destination,etaIso:time,etaSeq:1,
  remark:null,state:'live',seq:8,dataTimestamp:null,...extra,
});

test('folds only the same destination and same time into the ordinary KMB row', () => {
  // Shaped like the resolver's output: the possible-overlap flag always arrives with the
  // native observations it compared, never as a bare boolean.
  const circular = kmb(2,'2026-11-10T14:16:56+08:00');
  const later = kmb(2,'2026-11-10T14:39:48+08:00');
  const ordinary = kmb(1,'2026-11-10T14:16:56+08:00',
    {advertisementOverlap:true,alternatives:[kmb(1,'2026-11-10T14:16:56+08:00'),circular]});
  const observed = {...circular,advertisementOverlap:true,alternatives:[ordinary,circular]};
  const observedLater = {...later,advertisementOverlap:true,alternatives:[later]};
  const output = foldOverlappingAdvertisements([ordinary,observed,observedLater]);
  assert.equal(output.length,2);
  assert.equal(output.includes(observed),false);
  assert.equal(output.includes(observedLater),true);
  assert.equal(output[0]!.overlapFolded,true);
});

test('never folds a different destination even when the times coincide', () => {
  const ga = kmb(1,'2026-11-10T14:16:56+08:00',{advertisementOverlap:true});
  const lokfu = kmb(2,'2026-11-10T14:16:56+08:00',{destination:other,advertisementOverlap:true});
  assert.deepEqual(foldOverlappingAdvertisements([ga,lokfu]),[ga,lokfu]);
});

test('leaves CTB, NLB and GMB rows alone, including an equal-time duplicate', () => {
  const a = ctb('2026-11-10T14:16:56+08:00',{advertisementOverlap:true});
  const b = ctb('2026-11-10T14:16:56+08:00',{advertisementOverlap:true});
  assert.deepEqual(foldOverlappingAdvertisements([a,b]),[a,b]);
});

test('does nothing without the possible-overlap evidence or a predicted time', () => {
  const plain = kmb(2,'2026-11-10T14:16:56+08:00');
  const ordinary = kmb(1,'2026-11-10T14:16:56+08:00',{advertisementOverlap:true});
  assert.deepEqual(foldOverlappingAdvertisements([ordinary,plain]),[ordinary,plain]);
  const untimed = kmb(2,null as never,{advertisementOverlap:true});
  assert.deepEqual(foldOverlappingAdvertisements([ordinary,untimed]),[ordinary,untimed]);
});
