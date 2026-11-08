import { test } from 'node:test';
import assert from 'node:assert/strict';
import { optimalPoleGroups } from '../src/poleGroups.js';
import { clusterNearbyStops, clusterForStop, haversineMeters, canMergePoles } from '../src/geo.js';
import { searchStops } from '../src/search.js';
import type { StopInfo } from '../src/types.js';

const stop = (id:string,north:number,east=0,heading=0):StopInfo => ({
  operator:'KMB',stopId:id,name:{en:'Test Road',tc:'測試路',sc:null},
  lat:22.3+north/111195,lng:114.17+east/(111195*Math.cos(22.3*Math.PI/180)),pole:{heading},
});
const groups = (stops:StopInfo[]) => clusterNearbyStops(stops,stops[0]!,{maxMeters:1000,maxClusters:100});
const ids = (clusters:ReturnType<typeof groups>) => clusters.map(c=>c.poles.map(p=>p.stopId).sort().join(',')).sort();

test('compatible subsets maximize the next-largest group after the largest group ties',()=>{
  // Compatibility path c-a-b-d: greedy a+b leaves c and d alone (3 rows).
  // The optimal answer is a+c and b+d (2 rows), every pair still within 70m.
  const stops=[stop('a',45),stop('b',90),stop('c',0),stop('d',135)];
  const actual=groups(stops);
  assert.deepEqual(ids(actual),['a,c','b,d']);
  for(const cluster of actual)for(const a of cluster.poles)for(const b of cluster.poles) {
    assert.ok(haversineMeters(a,b)<=70);
    assert.ok(canMergePoles(a,b));
  }
});

test('equal-size-profile partitions prefer closer poles rather than the first compatible match',()=>{
  const stops=[stop('a',0,0),stop('b',60,0),stop('c',0,50),stop('d',60,50)];
  assert.deepEqual(ids(groups(stops)),['a,c','b,d'],'50m pairs beat 60m pairs');
});

test('incompatible directions/operators do not prevent a qualifying subset from merging',()=>{
  const stops=[stop('a',0),stop('b',5),stop('c',8,0,180),{...stop('d',10),operator:'CTB' as const}];
  assert.deepEqual(ids(groups(stops)),['a,b','c','d']);
});

test('optimal partial groups are canonical across input order, nearby, search and direct navigation',()=>{
  const stops=[stop('a',45),stop('b',90),stop('c',0),stop('d',135)];
  const expected=ids(groups(stops));
  assert.deepEqual(ids(groups([...stops].reverse())),expected);
  const hits=searchStops(stops,'Test Road',stops[0]!,20);
  assert.deepEqual(ids(hits.map(hit=>hit.cluster)),expected);
  for(const selected of stops) {
    const direct=clusterForStop(stops,selected)!;
    const nearby=clusterNearbyStops(stops,selected,{maxMeters:1,maxClusters:100})[0]!;
    assert.equal(direct.id,nearby.id);
    assert.deepEqual(new Set(direct.poles.map(p=>p.stopId)),new Set(nearby.poles.map(p=>p.stopId)));
  }
});

/** Independent exhaustive assignment oracle (not the implementation's subset recurrence). */
function oracle(graph:readonly ReadonlySet<number>[],capacity:number,distance:(a:number,b:number)=>number):{sizes:number[];cost:number} {
  let best:{sizes:number[];cost:number}|undefined;
  const buckets:number[][]=[];
  const visit=(vertex:number,cost:number):void=>{
    if(vertex===graph.length) {
      const sizes=buckets.map(bucket=>bucket.length).sort((a,b)=>b-a);
      let order=0;
      if(best)for(let i=0;i<Math.max(sizes.length,best.sizes.length);i++) {
        order=(sizes[i]??0)-(best.sizes[i]??0);if(order)break;
      }
      if(!best||order>0||(order===0&&cost<best.cost))best={sizes,cost};
      return;
    }
    for(const bucket of buckets)if(bucket.length<capacity&&bucket.every(other=>graph[vertex]!.has(other))) {
      const extra=bucket.reduce((sum,other)=>sum+distance(vertex,other),0);
      bucket.push(vertex);visit(vertex+1,cost+extra);bucket.pop();
    }
    buckets.push([vertex]);visit(vertex+1,cost);buckets.pop();
  };
  visit(0,0);return best!;
}

test('optimizer matches an independent largest-cluster and distance oracle for every five-pole compatibility graph',()=>{
  const stops=Array.from({length:5},(_,i)=>stop(String(i),i*5));
  const pairs=stops.flatMap((_,a)=>stops.flatMap((_,b)=>b>a?[[a,b] as const]:[]));
  const distance=(a:number,b:number)=>Math.abs(a-b)+((a+b)%3)/10;
  for(let edges=0;edges<(1<<pairs.length);edges++)for(const capacity of [3,5]) {
    const graph=stops.map(()=>new Set<number>());
    pairs.forEach(([a,b],bit)=>{if(edges&(1<<bit)){graph[a]!.add(b);graph[b]!.add(a);}});
    const expected=oracle(graph,capacity,distance);
    const actual=optimalPoleGroups(stops,graph,capacity,(a,b)=>distance(Number(a.stopId),Number(b.stopId)));
    const cost=actual.reduce((sum,group)=>sum+group.reduce((subtotal,a,i)=>subtotal+group.slice(i+1).reduce((n,b)=>n+distance(Number(a.stopId),Number(b.stopId)),0),0),0);
    assert.deepEqual(actual.map(group=>group.length).sort((a,b)=>b-a),expected.sizes,`size profile: graph ${edges}, cap ${capacity}`);
    assert.ok(Math.abs(cost-expected.cost)<1e-6,`distance: graph ${edges}, cap ${capacity}`);
    assert.equal(new Set(actual.flat().map(p=>p.stopId)).size,5,'all poles preserved exactly once');
    for(const group of actual)for(const a of group)for(const b of group) {
      if(a!==b)assert.ok(graph[Number(a.stopId)]!.has(Number(b.stopId)));
    }
  }
});


test('largest clusters take priority even when a smaller-cluster partition has fewer rows',()=>{
  // Central triangle + one outward leaf per vertex: 3 pairs would make fewer rows,
  // but the preferred largest valid cluster is the central triangle (3 + 1 + 1 + 1).
  const stops=[stop('a',0,20),stop('b',17.3205,-10),stop('c',-17.3205,-10),
    stop('d',0,65),stop('e',56.2917,-32.5),stop('f',-56.2917,-32.5)];
  assert.deepEqual(ids(groups(stops)),['a,b,c','d','e','f']);
});

test('a largest valid cluster is found even when it does not contain the first pole',()=>{
  const stops=[stop('a',0),stop('b',45),stop('c',46),stop('d',47),stop('e',94)];
  assert.deepEqual(groups(stops).map(c=>c.poles.length).sort((a,b)=>b-a),[4,1]);
});
