import {test} from 'node:test';
import assert from 'node:assert/strict';
import {followDepartureBestEffort,refreshDepartureTime} from '../src/bestEffortTimeline.js';

const T=Date.parse('2026-11-01T20:00:00+08:00');
const at=(n:number)=>T+n*60_000;
const windows=(times:number[][])=>times.map((list,i)=>({seq:i+1,times:list.map(at)}));
const options=(now=0)=>({now:at(now),observedAt:at(now)});

test('local departure IDs persist through followed predictions and the in-memory session',()=>{
  const id='local-departure:short-working-at-pattern-origin';
  const result=followDepartureBestEffort([
    {seq:42,times:[at(5)]},{seq:43,times:[at(9)]},{seq:44,times:[at(13)]},
  ],42,at(5),{...options(),departureInstanceId:id});
  assert.equal(result.session.departureInstanceId,id);
  assert.equal(result.stops.find(stop=>stop.seq===42)?.departureInstanceId,id);
  assert.ok(result.stops.some(stop=>stop.seq===43&&stop.departureInstanceId===id));
  const next=followDepartureBestEffort([
    {seq:42,times:[at(5.2)]},{seq:43,times:[at(9.2)]},{seq:44,times:[at(13.2)]},
  ],42,at(5),{...options(),now:at(0.2),previous:result.session});
  assert.equal(next.session.departureInstanceId,id);
  assert.ok(next.stops.every(stop=>stop.atMs===null||stop.departureInstanceId===id));
});

test('best-effort windows show earlier and upcoming predictions instead of blanking a normal multi-bus chain',()=>{
  const data=windows([[5,15,25],[8,18,28],[12,22,32],[16,26,36],[20,30,40]]);
  const result=followDepartureBestEffort(data,3,at(22),options());
  assert.deepEqual(result.stops.map(s=>s.atMs),[15,18,22,26,30].map(at));
  assert.deepEqual(result.stops.map(s=>s.state),['inferred','inferred','anchor','inferred','inferred']);
});

test('the anchor may update and continue both directions with clearly inferred times',()=>{
  const result=followDepartureBestEffort(windows([[1.5,11.5],[5.5,15.5],[9.5,19.5]]),2,at(5),{
    ...options(),initialWindow:[at(5),at(15)],
  });
  assert.deepEqual(result.stops.map(s=>s.atMs),[1.5,5.5,9.5].map(at));
  assert.equal(result.stops[1]?.state,'inferred');
  assert.equal(result.session.anchorAtMs,at(5.5));
});

test('gradual refreshes use updated evidence instead of staying locked to the original selected time',()=>{
  const first=followDepartureBestEffort(windows([[5.5,15.5],[9.5,19.5]]),1,at(5),{
    ...options(),initialWindow:[at(5),at(15)],
  });
  const second=followDepartureBestEffort(windows([[5.75,15.75],[9.75,19.75]]),1,at(5),{
    ...options(1),previous:first.session,
  });
  assert.equal(second.session.anchorAtMs,at(5.75));
  assert.equal(second.stops[1]?.atMs,at(9.75));
});

test('temporal refresh rejects ties, large drift and the next bus rather than rolling silently',()=>{
  assert.equal(refreshDepartureTime(at(5),[at(5),at(15)],[at(4.5),at(5.5)]),null);
  assert.equal(refreshDepartureTime(at(5),[at(5),at(15)],[at(9),at(19)]),null);
  assert.equal(refreshDepartureTime(at(5),[at(5),at(6)],[at(6)]),null);
  assert.equal(refreshDepartureTime(at(5),[at(5)],[at(7)]),null);
  assert.equal(refreshDepartureTime(at(5),[at(5)],[at(5.5)]),at(5.5));
});

test('a missing call does not end all subsequent information',()=>{
  const result=followDepartureBestEffort(windows([[0],[],[9]]),1,T,options());
  assert.deepEqual(result.stops.map(s=>s.atMs),[T,null,at(9)]);
});

test('an uncertain call is revisited after a later match provides chronological bounds',()=>{
  const result=followDepartureBestEffort(windows([[0],[2,12],[9]]),1,T,options());
  assert.deepEqual(result.stops.map(s=>s.atMs),[T,at(2),at(9)]);
});

test('low-confidence forks stay gaps when no other evidence distinguishes the buses',()=>{
  const result=followDepartureBestEffort(windows([[0],[2,12]]),1,T,options());
  assert.equal(result.stops[1]?.atMs,null);
});

test('recent matched call memory resolves a later ambiguous prediction window',()=>{
  const first=followDepartureBestEffort(windows([[5],[9]]),1,at(5),options());
  const second=followDepartureBestEffort(windows([[5.2],[9.2,19.2]]),1,at(5),{
    ...options(1),previous:first.session,
  });
  assert.equal(second.stops[1]?.atMs,at(9.2));
  assert.equal(second.stops[1]?.state,'inferred');
});

test('past calls remain visible as earlier predictions and an upcoming match continues the trace',()=>{
  const first=followDepartureBestEffort(windows([[1],[5],[9],[13]]),2,at(5),options());
  const second=followDepartureBestEffort(windows([[21],[25],[9.5],[13.5]]),2,at(5),{
    ...options(9),previous:{...first.session,memory:first.session.memory.map(m=>({...m,seenAt:at(7)}))},
  });
  assert.deepEqual(second.stops.map(s=>s.atMs),[1,5,9.5,13.5].map(at));
  assert.deepEqual(second.stops.map(s=>s.state),['earlier','earlier','inferred','inferred']);
  assert.equal(second.session.anchorAtMs,at(5),'do not change the original call to the later 20:25 bus');
});

test('missing current anchor data does not erase supported upcoming call matches',()=>{
  const first=followDepartureBestEffort(windows([[5],[9],[13]]),1,at(5),options());
  const second=followDepartureBestEffort(windows([[],[9.2],[13.2]]),1,at(5),{
    ...options(1),previous:first.session,
  });
  assert.equal(second.stops[0]?.atMs,at(5));
  assert.equal(second.stops[0]?.state,'earlier');
  assert.deepEqual(second.stops.slice(1).map(s=>s.atMs),[9.2,13.2].map(at));
});

test('unknown past calls are never reconstructed or interpolated',()=>{
  const result=followDepartureBestEffort(windows([[],[5],[9]]),2,at(5),options(2));
  assert.equal(result.stops[0]?.atMs,null);
});

test('stale or failed current snapshots cannot supply current ETA cells',()=>{
  const first=followDepartureBestEffort(windows([[1],[5],[9]]),2,at(5),options());
  for(const observedAt of [at(0),Number.NEGATIVE_INFINITY]){
    const next=followDepartureBestEffort(windows([[21],[25],[29]]),2,at(5),{
      now:at(9),observedAt,previous:first.session,
    });
    assert.deepEqual(next.stops.map(s=>s.state),['earlier','earlier','no-prediction']);
  }
});

test('clock ticks do not renew future-match evidence age',()=>{
  const first=followDepartureBestEffort(windows([[5],[9]]),1,at(5),options());
  const tick=followDepartureBestEffort(windows([[5],[9]]),1,at(5),{
    now:at(0.5),observedAt:T,previous:first.session,
  });
  assert.ok(tick.session.memory.every(m=>m.seenAt===T));
});

test('expired future-match memory cannot re-acquire a later bus',()=>{
  const first=followDepartureBestEffort(windows([[1],[9],[13]]),1,at(1),options());
  const next=followDepartureBestEffort(windows([[21],[9.2],[13.2]]),1,at(1),{
    ...options(5),previous:first.session,
  });
  assert.equal(next.stops[0]?.state,'earlier');
  assert.ok(next.stops.slice(1).every(s=>s.atMs===null));
});

test('remembered earlier predictions expire at the 90-minute horizon',()=>{
  const first=followDepartureBestEffort(windows([[1],[5],[9]]),2,at(5),options());
  const next=followDepartureBestEffort(windows([[],[],[]]),2,at(5),{
    ...options(100),previous:first.session,
  });
  assert.ok(next.stops.every(s=>s.atMs===null));
});

test('all inferred values are published timestamps and remain ordered around a valid pivot',()=>{
  const data=windows([[3,13,23],[6,16,26],[10,20,30]]);
  const result=followDepartureBestEffort(data,2,at(16),options());
  const times=result.stops.flatMap(s=>s.atMs===null?[]:[s.atMs]);
  assert.deepEqual(times,[13,16,20].map(at));
  for(const stop of result.stops)if(stop.atMs!==null)assert.ok(data.find(s=>s.seq===stop.seq)!.times.includes(stop.atMs));
});

test('full-window matching agrees with exhaustive maximum-overlap alignments in both directions',()=>{
  const subsets=Array.from({length:15},(_,mask)=>[0,1,2,3].filter(i=>(mask+1)&(1<<i)));
  for(const from of subsets)for(const to of subsets)for(const forward of [true,false]){
    const paths:[number,number][][]=[];
    const visit=(i:number,j:number,path:[number,number][])=>{
      paths.push(path);
      for(let a=i;a<from.length;a++)for(let b=j;b<to.length;b++){
        if(forward?to[b]!>=from[a]!:to[b]!<=from[a]!)visit(a+1,b+1,[...path,[a,b]]);
      }
    };
    visit(0,0,[]);
    const maximum=Math.max(...paths.map(p=>p.length));
    const optimal=paths.filter(p=>p.length===maximum);
    for(let selected=0;selected<from.length;selected++){
      const matches=new Set(optimal.map(path=>path.find(([i])=>i===selected)?.[1]??null));
      const expected=matches.size===1&&!matches.has(null)?at(to[[...matches][0]!]!):null;
      const data=forward?windows([from,to]):windows([to,from]);
      const result=followDepartureBestEffort(data,forward?1:2,at(from[selected]!),options(-1));
      assert.equal(result.stops[forward?1:0]?.atMs,expected,
        JSON.stringify({from,to,forward,selected}));
    }
  }
});


test('downstream continuity and gap backfill cannot bypass a failed original-call drift limit',()=>{
  const first=followDepartureBestEffort(windows([[1],[5],[9]]),2,at(5),options());
  const next=followDepartureBestEffort(windows([[1.2],[7],[9.2]]),2,at(5),{
    ...options(0.5),previous:first.session,
  });
  assert.deepEqual(next.stops.map(s=>s.atMs),[at(1.2),at(5),at(9.2)]);
  assert.equal(next.stops[1]?.state,'earlier');
  assert.equal(next.session.anchorAtMs,at(5));
});

test('refresh cannot replace a known call with a later bus via cross-call inference',()=>{
  const first=followDepartureBestEffort(windows([[5],[9],[13]]),1,at(5),options());
  const next=followDepartureBestEffort(windows([[5.2],[19],[13.2]]),1,at(5),{
    ...options(1),previous:first.session,
  });
  assert.deepEqual(next.stops.map(s=>s.atMs),[5.2,9,13.2].map(at));
  assert.equal(next.stops[1]?.state,'earlier');
  assert.equal(next.session.memory.find(m=>m.seq===2)?.seenAt,T);
});

test('a partial refresh retains a recent call at its own stop without shifting it downstream',()=>{
  const first=followDepartureBestEffort(windows([[5],[9],[13]]),1,at(5),options());
  const next=followDepartureBestEffort(windows([[5.2],[],[13.2]]),1,at(5),{
    ...options(1),previous:first.session,
  });
  assert.deepEqual(next.stops.map(s=>s.atMs),[5.2,9,13.2].map(at));
  assert.equal(next.stops[1]?.state,'earlier');
  const expired=followDepartureBestEffort(windows([[5.2],[],[13.2]]),1,at(5),{
    ...options(4),previous:next.session,
  });
  assert.equal(expired.stops[1]?.atMs,null);
});


test('conservative following withholds isolated or shifted downstream predictions',()=>{
  for (const data of [[[5],[9]], [[5,15],[15,25]], [[5,15],[9,19]]]) {
    const result = followDepartureBestEffort(windows(data),1,at(5),{...options(),conservative:true});
    assert.equal(result.stops[0]?.atMs,at(5));
    assert.equal(result.stops[1]?.atMs,data[1]?.[0] === 9 && data[1].length === 2 ? at(9) : null);
  }
});

test('conservative matching does not backfill an isolated ETA from chronological bounds alone',()=>{
  const result = followDepartureBestEffort(windows([[5,15],[7],[9,19]]),1,at(5),{...options(),conservative:true});
  assert.deepEqual(result.stops.map(stop=>stop.atMs),[at(5),null,at(9)]);
});

test('headway cannot break a tie with one or many later departures',()=>{
  for (const extra of [1,2,3,6]) {
    const downstream = Array.from({length:2+extra},(_,i)=>9+10*i);
    const result = followDepartureBestEffort(windows([[5,15],downstream]),1,at(5),{
      ...options(),conservative:true,
    });
    assert.equal(result.stops[1]?.atMs,null,`downstream window: ${downstream}`);
    assert.equal(result.stops[1]?.state,'no-prediction');
  }
});

test('conservative following can show the later ETA when the selected counterpart is unique',()=>{
  const result = followDepartureBestEffort(windows([[5,15],[9,19]]),1,at(15),{
    ...options(),conservative:true,
  });
  assert.equal(result.stops[1]?.atMs,at(19));
  assert.equal(result.stops[1]?.state,'inferred');
});
