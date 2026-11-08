import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardingHeading, canMergePoles, clusterForStop, clusterNearbyStops, compatiblePoleEvidence } from '../src/geo.js';
import { hasDisjointPublishedRoutes } from '../src/poleDirection.js';
import type { StopInfo } from '../src/types.js';

type Routes=NonNullable<NonNullable<StopInfo['pole']>['routes']>;
const route=(bound:'O'|'I',destination='Airport')=>({bounds:[bound],destinations:[destination]});
const pole=(id:string,north:number,heading?:number):StopInfo=>({
  operator:'KMB',stopId:id,name:{en:'Test Street',tc:'測試街',sc:null},
  lat:22.3+north/111195,lng:114.17,
  pole:{routes:{[`KMB:${id}`]:route('O')},...(heading===undefined?{}:{heading})},
});
const groups=(stops:readonly StopInfo[])=>clusterNearbyStops(stops,stops[0]!,{maxClusters:100,maxMeters:1000});
const ids=(stops:readonly StopInfo[])=>groups(stops).map(group=>group.poles.map(p=>p.stopId).sort().join(',')).sort();

test('disjoint published lines permit one missing heading without geometric inference',()=>{
  const stops=[pole('a',0),pole('b',5,0)];
  const before=JSON.stringify(stops);
  assert.ok(hasDisjointPublishedRoutes(stops[0]!,stops[1]!));
  assert.ok(canMergePoles(stops[0]!,stops[1]!));
  assert.deepEqual(ids(stops),['a,b']);
  assert.equal(boardingHeading(groups(stops)[0]!.poles.find(p=>p.stopId==='a')!),undefined);
  assert.equal(JSON.stringify(stops),before);
});

test('two missing headings can merge when both published line lists are disjoint',()=>{
  const stops=[pole('a',0),pole('b',5)];
  assert.deepEqual(ids(stops),['a,b']);
  assert.ok(groups(stops)[0]!.poles.every(p=>boardingHeading(p)===undefined));
});

test('disjoint lines still require compatible known headings, including wraparound',()=>{
  for(const heading of [35.01,90,180])assert.ok(!canMergePoles(pole('a',0,0),pole('b',5,heading)));
  assert.ok(canMergePoles(pole('a',0,0),pole('b',5,35)));
  assert.ok(canMergePoles(pole('a',0,359),pole('b',5,1)));
});

test('an unknown-heading pole joins one side, not both known-opposite groups',()=>{
  const stops=[pole('a',0,0),pole('b',30,180),pole('c',5)];
  assert.deepEqual(ids(stops),['a,c','b'],'equal size profiles prefer the closer eligible pair');
  assert.ok(compatiblePoleEvidence(stops[0]!,stops[2]!));
  assert.ok(compatiblePoleEvidence(stops[1]!,stops[2]!));
  assert.ok(!compatiblePoleEvidence(stops[0]!,stops[1]!));
});

test('a missing-heading bridge cannot join distant known-opposite endpoints of a 40m chain',()=>{
  const stops=[pole('a',0,0),pole('b',30),pole('c',60,180)];
  assert.equal(groups(stops).length,2);
  for(const group of groups(stops))for(const a of group.poles)for(const b of group.poles)assert.ok(compatiblePoleEvidence(a,b));
});

test('the unknown pole joins the largest eligible group before applying distance ties',()=>{
  const stops=[pole('a',0,0),pole('b',30,180),pole('c',25),pole('d',10,0)];
  assert.deepEqual(ids(stops),['a,c,d','b'],'larger compatible group wins even though b is closer to c');
});

test('disjoint-line missing-heading poles can chain beyond 40m without inventing headings',()=>{
  const stops=[pole('a',0),pole('b',30),pole('c',60)];
  assert.deepEqual(ids(stops),['a,b,c']);
  assert.ok(groups(stops)[0]!.poles.every(p=>p.pole?.heading===undefined));
  assert.equal(groups([pole('a',0),pole('b',40.1)]).length,2);
});

test('shared lines with inconclusive or ambiguous directions are not disjoint',()=>{
  const variants:Routes[]=[
    {'KMB:1':{bounds:['O','I'],destinations:['Airport','City']}},
    {'KMB:1':{...route('O'),ambiguous:true}},
    {'KMB:1':route('O','Short Working')},
    {'KMB:1':route('I','Airport')},
  ];
  for(const routes of variants) {
    const a=pole('a',0),b=pole('b',5,0);
    a.pole!.routes=routes;b.pole!.routes={'KMB:1':route('O')};
    assert.ok(!hasDisjointPublishedRoutes(a,b));
    assert.ok(!canMergePoles(a,b),'a missing heading cannot bypass inconclusive shared-line evidence');
    a.pole!.heading=0;
    assert.ok(canMergePoles(a,b),'the existing known-heading fallback still works');
  }
});

test('opposing or conflicting shared lines still veto matching headings',()=>{
  const a=pole('a',0,0),b=pole('b',5,0);
  a.pole!.routes={'KMB:1':route('O')};b.pole!.routes={'KMB:1':route('I','City')};
  assert.ok(!canMergePoles(a,b));
  a.pole!.routes['KMB:2']=b.pole!.routes['KMB:2']=route('O');
  assert.ok(!canMergePoles(a,b),'conflicting shared directions cannot be bypassed');
});

test('positive published shared-route direction remains primary over geometric headings',()=>{
  const a=pole('a',0,0),b=pole('b',5,180);
  a.pole!.routes=b.pole!.routes={'KMB:1':route('O')};
  assert.ok(canMergePoles(a,b));
});

test('a canonical joint line is shared regardless of its bound',()=>{
  const a=pole('a',0),b=pole('b',5);
  a.pole!.routes={'joint:985':route('O')};b.pole!.routes={'joint:985':route('I','City')};
  assert.ok(!hasDisjointPublishedRoutes(a,b));
  assert.ok(!canMergePoles(a,b));
});

test('missing and empty route metadata are not proof of disjoint bus lines',()=>{
  for(const routes of [undefined,{}])for(const missingBoth of [false,true]) {
    const a=pole('a',0),b=pole('b',5);
    a.pole!.routes=routes;if(missingBoth)b.pole!.routes=routes;
    assert.ok(!hasDisjointPublishedRoutes(a,b));
    assert.ok(!canMergePoles(a,b));
  }
});

test('disjoint routes cannot bypass operator separation or compatible names',()=>{
  const a=pole('a',0),b=pole('b',5);
  b.operator='CTB';assert.ok(!canMergePoles(a,b));
  b.operator='KMB';b.name={en:'Other Street',tc:'另一街',sc:null};assert.ok(!canMergePoles(a,b));
});

test('confirmed same-operator terminal platforms retain their direction exception',()=>{
  const a=pole('a',0,0),b=pole('b',5,180);
  a.pole!.terminal=b.pole!.terminal=true;
  assert.ok(canMergePoles(a,b));
  b.operator='CTB';assert.ok(!canMergePoles(a,b));
});

test('disjoint-route grouping stays canonical across input order, navigation and partial pools',()=>{
  const stops=[pole('a',0,0),pole('b',30,180),pole('c',5)];
  assert.deepEqual(ids(stops),ids([...stops].reverse()));
  const partial=clusterNearbyStops(stops,stops[2]!,{pool:[stops[2]!],maxClusters:10});
  assert.deepEqual(partial[0]!.poles.map(p=>p.stopId).sort(),['a','c']);
  assert.deepEqual(clusterForStop(stops,stops[2]!)!.poles.map(p=>p.stopId).sort(),['a','c']);
});

test('recorded Holford Garden and Tai Wai Market poles merge without heading inference or exceptions',()=>{
  const raw=JSON.parse(readFileSync(new URL('../../../data/stops.index.json',import.meta.url),'utf8'));
  const directory:StopInfo[]=raw.stops.map((s:any)=>({operator:s.o,stopId:s.id,name:{en:s.n[0],tc:s.n[1],sc:s.n[2]},lat:s.lat,lng:s.lng,pole:s.p}));
  for(const [name,count] of [['HOLFORD GARDEN',4],['TAI WAI MARKET',3]] as const) {
    const poles=directory.filter(s=>s.operator==='KMB'&&s.name.en.startsWith(name));
    assert.equal(poles.length,count);
    for(const pole of poles) {
      const actual=clusterForStop(directory,pole)!;
      assert.equal(actual.poles.length,count);
      assert.ok(actual.poles.every(p=>p.operator==='KMB'&&p.name.en.startsWith(name)));
      for(const member of actual.poles)assert.equal(boardingHeading(member),boardingHeading(poles.find(p=>p.stopId===member.stopId)!),'no heading is added or changed');
    }
  }
});

test('disjoint adjacent lines cannot hide an opposing shared line between chain endpoints',()=>{
  const stops=[pole('a',0),pole('b',30),pole('c',60)];
  stops[0]!.pole!.routes={'KMB:1':route('O','Airport')};
  stops[2]!.pole!.routes={'KMB:1':route('I','City')};
  assert.ok(canMergePoles(stops[0]!,stops[1]!));
  assert.ok(canMergePoles(stops[1]!,stops[2]!));
  assert.ok(!compatiblePoleEvidence(stops[0]!,stops[2]!));
  assert.equal(groups(stops).length,2);
});
