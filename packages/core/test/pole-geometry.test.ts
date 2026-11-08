import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardingHeading, clusterForStop, clusterNearbyStops, compatiblePoleEvidence, headingDifference } from '../src/geo.js';
import type { StopInfo } from '../src/types.js';

const pole=(id:string,north:number,east=0,heading?:number,operator:StopInfo['operator']='KMB'):StopInfo=>({
  operator,stopId:id,name:{en:'Test Street',tc:'測試街',sc:null},
  lat:22.3+north/111195,lng:114.17+east/(111195*Math.cos(22.3*Math.PI/180)),
  pole:heading===undefined?{}:{heading},
});
const groups=(stops:readonly StopInfo[],withinM=40)=>clusterNearbyStops(stops,stops[0]!,{withinM,maxClusters:100,maxMeters:1000});
const resolved=(stops:readonly StopInfo[],id='a',withinM=40)=>groups(stops,withinM).flatMap(group=>group.poles).find(p=>p.stopId===id)!;
const route=(bound:'O'|'I',destination:string)=>({bounds:[bound],destinations:[destination]});

test('two original-heading anchors and an aligned layout fill a missing heading without shared routes',()=>{
  const stops=[pole('a',0),pole('b',5,0,359),pole('c',10,0,1)];
  const before=JSON.stringify(stops);
  assert.equal(groups(stops).length,1);
  const a=resolved(stops);
  assert.ok(headingDifference(boardingHeading(a)!,0)<1e-6,'circular mean handles north wraparound');
  assert.deepEqual(a.pole!.inferredHeading!.supportingPoles,['KMB:b','KMB:c']);
  assert.equal(a.pole!.heading,undefined,'inference is distinct from original evidence');
  assert.equal(JSON.stringify(stops),before,'source directory is not mutated');
  for(const group of groups(stops))for(const one of group.poles)for(const two of group.poles)assert.ok(compatiblePoleEvidence(one,two));
});

test('the unknown pole can sit between anchors or beyond either end of their directed axis',()=>{
  for(const north of [-15,0,15]) {
    const stops=[pole('a',north),pole('b',-5,0,0),pole('c',5,0,0)];
    assert.equal(groups(stops).length,1);
    assert.equal(boardingHeading(resolved(stops)),0);
  }
});

test('one known heading cannot supply the two independent anchors',()=>{
  const stops=[pole('a',0),pole('b',5,0,0),pole('c',10)];
  assert.equal(groups(stops).length,3);
  assert.equal(resolved(stops).pole?.inferredHeading,undefined);
});

test('inferred headings never become anchors for recursive propagation',()=>{
  const stops=[pole('a',0),pole('b',-10,0,0),pole('c',-20,0,0),pole('d',35)];
  assert.ok(resolved(stops).pole?.inferredHeading);
  assert.equal(resolved(stops,'d').pole?.inferredHeading,undefined);
  assert.equal(groups(stops).length,2);
});

test('headings agreeing within 35 degrees qualify, but greater disagreement does not',()=>{
  const accepted=[pole('a',0),pole('b',5,0,0),pole('c',10,0,35)];
  assert.ok(resolved(accepted).pole?.inferredHeading);
  for(const heading of [35.01,90,180]) {
    const stops=[pole('a',0),pole('b',5,0,0),pole('c',10,0,heading)];
    assert.equal(resolved(stops).pole?.inferredHeading,undefined);
  }
});

test('heading agreement alone does not qualify a perpendicular or bent layout',()=>{
  for(const stops of [
    [pole('a',0,0),pole('b',0,5,0),pole('c',0,10,0)],
    [pole('a',5,20),pole('b',0,0,0),pole('c',10,0,0)],
    [pole('a',0),pole('b',5,0,0),pole('c',5,10,0)],
  ])assert.equal(resolved(stops).pole?.inferredHeading,undefined);
});

test('coincident or sub-metre anchor coordinates are not independent geometric support',()=>{
  for(const gap of [0,0.5]) {
    const stops=[pole('a',0),pole('b',5,0,0),pole('c',5+gap,0,0)];
    assert.equal(resolved(stops).pole?.inferredHeading,undefined);
  }
});

test('other operators, differently named poles and different stop kinds cannot lend headings',()=>{
  for(const kind of ['operator','name','kind']) {
    const a=pole('a',0),b=pole('b',5,0,0),c=pole('c',10,0,0);
    if(kind==='operator')c.operator='CTB';
    if(kind==='name')c.name={en:'Other Street',tc:'另一街',sc:null};
    if(kind==='kind')c.operator='GMB';
    assert.equal(resolved([a,b,c]).pole?.inferredHeading,undefined);
  }
});

test('anchors must lie within 40m or the caller’s tighter link radius',()=>{
  assert.ok(resolved([pole('a',0),pole('b',20,0,0),pole('c',39.9,0,0)]).pole?.inferredHeading);
  assert.equal(resolved([pole('a',0),pole('b',20,0,0),pole('c',40.1,0,0)]).pole?.inferredHeading,undefined);
  assert.equal(resolved([pole('a',0),pole('b',5,0,0),pole('c',20,0,0)],'a',15).pole?.inferredHeading,undefined);
});

test('known headings are never replaced by neighbouring consensus',()=>{
  const stops=[pole('a',0,0,180),pole('b',5,0,0),pole('c',10,0,0)];
  assert.equal(boardingHeading(resolved(stops)),180);
  assert.equal(resolved(stops).pole?.inferredHeading,undefined);
  assert.equal(groups(stops).length,2);
});

test('opposing published routes prevent geometrically aligned anchors from lending direction',()=>{
  const a=pole('a',0),b=pole('b',5,0,0),c=pole('c',10,0,0);
  a.pole!.routes={'KMB:1':route('I','City')};
  b.pole!.routes=c.pole!.routes={'KMB:1':route('O','Airport')};
  assert.equal(resolved([a,b,c]).pole?.inferredHeading,undefined);
  assert.equal(groups([a,b,c]).length,2);
});

test('an opposing route between the anchors also prevents their joint support',()=>{
  const a=pole('a',0),b=pole('b',5,0,0),c=pole('c',10,0,0);
  b.pole!.routes={'KMB:1':route('I','City')};c.pole!.routes={'KMB:1':route('O','Airport')};
  assert.equal(resolved([a,b,c]).pole?.inferredHeading,undefined);
});

test('inconclusive shared routes can use the aligned-neighbour fallback',()=>{
  const a=pole('a',0),b=pole('b',5,0,0),c=pole('c',10,0,0);
  a.pole!.routes={'KMB:1':{bounds:['O','I'],destinations:['City','Airport']}};
  b.pole!.routes=c.pole!.routes={'KMB:1':route('O','Airport')};
  assert.ok(resolved([a,b,c]).pole?.inferredHeading);
  assert.equal(groups([a,b,c]).length,1);
});

test('conflicting plausible directional layouts are not resolved by majority vote',()=>{
  const stops=[pole('a',0),pole('b',5,0,0),pole('c',10,0,0),pole('d',15,0,180),pole('e',20,0,180)];
  assert.equal(resolved(stops).pole?.inferredHeading,undefined);
});

test('inference does not override opposing route evidence against another nearby pole',()=>{
  const stops=[pole('a',0),pole('b',5,0,0),pole('c',10,0,0),pole('d',15,0,0)];
  stops[0]!.pole!.routes={'KMB:1':route('I','City')};
  stops[3]!.pole!.routes={'KMB:1':route('O','Airport')};
  const actual=groups(stops);
  assert.ok(resolved(stops).pole?.inferredHeading);
  assert.ok(!actual.some(group=>group.poles.some(p=>p.stopId==='a')&&group.poles.some(p=>p.stopId==='d')));
  for(const group of actual)for(const a of group.poles)for(const b of group.poles)assert.ok(compatiblePoleEvidence(a,b));
});

test('geometric inference is deterministic and canonical across input order, search pools and navigation',()=>{
  const stops=[pole('a',0),pole('b',5,0,359),pole('c',10,0,1)];
  const signature=(directory:StopInfo[])=>groups(directory).map(group=>group.poles.map(p=>p.stopId).sort().join(',')).sort();
  assert.deepEqual(signature(stops),signature([...stops].reverse()));
  const partial=clusterNearbyStops(stops,stops[0]!,{pool:[stops[0]!],maxClusters:10});
  assert.equal(partial[0]!.poles.length,3,'anchors are found in the full directory, not the pool');
  assert.deepEqual(clusterForStop(stops,stops[0]!)!.poles.map(p=>p.stopId).sort(),['a','b','c']);
});

test('recorded Holford Garden geometry now joins all four KMB poles without a stop-specific rule',()=>{
  const raw=JSON.parse(readFileSync(new URL('../../../data/stops.index.json',import.meta.url),'utf8'));
  const directory:StopInfo[]=raw.stops.map((s:any)=>({operator:s.o,stopId:s.id,name:{en:s.n[0],tc:s.n[1],sc:s.n[2]},lat:s.lat,lng:s.lng,pole:s.p}));
  const target=directory.find(s=>s.operator==='KMB'&&s.name.en==='HOLFORD GARDEN (TA142)')!;
  const cluster=clusterForStop(directory,target)!;
  assert.deepEqual(cluster.poles.map(p=>p.name.en).sort(),[
    'HOLFORD GARDEN (TA142)','HOLFORD GARDEN (TA143)','HOLFORD GARDEN (TA144)','HOLFORD GARDEN (TA145)',
  ]);
  const inferred=cluster.poles.find(p=>p.stopId===target.stopId)!.pole!.inferredHeading!;
  assert.ok(headingDifference(inferred.heading,335.7)<0.1);
  assert.equal(inferred.supportingPoles.length,3);
  assert.equal(target.pole!.heading,undefined);
  assert.equal(target.pole!.inferredHeading,undefined,'the original directory stays untouched');
  const market=directory.filter(s=>s.operator==='KMB'&&s.name.en.startsWith('TAI WAI MARKET'));
  for(const stop of market)assert.equal(clusterForStop(directory,stop)!.poles.length,1,'one original-heading anchor is insufficient at Tai Wai Market');
});

test('explicit compass wording can supply original anchors without a numeric stored heading',()=>{
  const stops=[pole('a',0),pole('b',5),pole('c',10)];
  stops[1]!.name.en=stops[2]!.name.en='Test Street northbound';
  assert.ok(resolved(stops).pole?.inferredHeading);
  assert.equal(boardingHeading(resolved(stops)),0);
});

test('conflicting shared-route evidence is not overridden by a geometric consensus',()=>{
  const a=pole('a',0),b=pole('b',5,0,0),c=pole('c',10,0,0);
  a.pole!.routes={'KMB:1':route('O','Airport'),'KMB:2':route('O','Airport')};
  b.pole!.routes=c.pole!.routes={'KMB:1':route('O','Airport'),'KMB:2':route('I','City')};
  assert.equal(resolved([a,b,c]).pole?.inferredHeading,undefined);
  assert.equal(groups([a,b,c]).length,2);
});
