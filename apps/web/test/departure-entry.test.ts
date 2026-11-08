import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {expandRouteRow,type Arrival,type RouteEntry} from '@hkbus/core';
import {entryForDeparture} from '../src/data/departure.js';
import {routeStopsKey} from '../src/data/routes.js';

const catalogue: RouteEntry[] = JSON.parse(readFileSync(new URL('../../../data/routes.index.json',import.meta.url),'utf8')).routes.map(expandRouteRow);
const departure = (service: Arrival['service']): Arrival => ({
  service,stop:{operator:service.operator,stopId:'test'},etaIso:'2026-11-01T20:05:00+08:00',etaSeq:1,
  destination:{en:'Destination',tc:'',sc:null},remark:null,state:'live',seq:1,dataTimestamp:null,
});

it('selects NLB ordinary and special journeys by native routeId, not catalogue position',()=>{
  for(const id of [7,8,14,17,18]) {
    const published = catalogue.find(r=>r.operator==='NLB'&&r.routeId===id)!;
    const bus = departure({kind:'nlb',operator:'NLB',route:published.code,direction:published.direction,routeId:id});
    expect(entryForDeparture(bus,catalogue,null)).toBe(published);
  }
});

it('selects both minibus routeId and routeSeq, including the opposite direction',()=>{
  for(const routeSeq of [1,2]) {
    const bus=departure({kind:'gmb',operator:'GMB',routeCode:'69X',routeId:2000511,routeSeq,region:'HKI'});
    const entry=entryForDeparture(bus,catalogue,null);
    expect(entry.routeId).toBe(2000511);
    expect(entry.routeSeq).toBe(routeSeq);
    expect(entry.direction).toBe(routeSeq===1?'O':'I');
  }
});

it('keeps native journey identifiers when no matching catalogue entry exists',()=>{
  const nlb=entryForDeparture(departure({kind:'nlb',operator:'NLB',route:'TEST',direction:'I',routeId:999}),catalogue,null);
  expect(nlb).toMatchObject({operator:'NLB',code:'TEST',direction:'I',routeId:999});
  const gmb=entryForDeparture(departure({kind:'gmb',operator:'GMB',routeCode:'TEST',routeId:999,routeSeq:2,region:'NT'}),catalogue,null);
  expect(gmb).toMatchObject({operator:'GMB',routeId:999,routeSeq:2,direction:'I'});
});

it('still uses the tapped KMB departure type and bound rather than a joint row representative',()=>{
  const published=catalogue.find(r=>r.operator==='KMB'&&r.serviceType===2)!;
  const bus=departure({kind:'kmb',operator:'KMB',route:published.code,direction:published.direction,serviceType:2});
  expect(entryForDeparture(bus,catalogue,null)).toBe(published);
});

it('preserves Citybus stop-specific pattern selection',()=>{
  const ordinary:RouteEntry={operator:'CTB',code:'TEST',direction:'O',origin:{en:'A',tc:'',sc:null},destination:{en:'B',tc:'',sc:null},stops:['base','shared']};
  const special:RouteEntry={...ordinary,variant:2,stops:['unique','shared'],onlyStops:['unique']};
  const bus=departure({kind:'ctb',operator:'CTB',route:'TEST',direction:'O'});
  bus.stop.stopId='unique';
  expect(entryForDeparture(bus,[ordinary,special],null)).toBe(special);
});

it('never shares a cache key between the shipped catalogues distinct native journey IDs',()=>{
  const groups=new Map<string,Set<number|undefined>>();
  for(const entry of catalogue) {
    const key=routeStopsKey(entry);
    if(!groups.has(key))groups.set(key,new Set());
    groups.get(key)!.add(entry.routeId);
  }
  expect([...groups.values()].filter(ids=>ids.size>1)).toHaveLength(0);
});

it('distinguishes different baked call lists as well as native route IDs',()=>{
  const entry=catalogue.find(r=>r.operator==='CTB')!;
  expect(routeStopsKey({...entry,stops:['a','b']})).not.toBe(routeStopsKey({...entry,stops:['a','c']}));
});
