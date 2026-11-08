import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {nlbPatternMetadata, nlbPageData} from '../lib/nlb-patterns.mjs';
import {decorateNlbJourneys, nlbRouteRows} from '../lib/nlb-index.mjs';

test('NLB page decoding reads route data without executing embedded scripts', () => {
  const data=[['ShallowReactive',1],{data:2},['ShallowReactive',3],{routes:4},{data:5},[6],{routeId:7},'1'];
  const html=`<script id="__NUXT_DATA__">${JSON.stringify(data)}</script><script>throw Error('never execute')</script>`;
  assert.equal(nlbPageData(html).routes.data[0].routeId,'1');
  assert.throws(()=>nlbPageData('missing'),/no embedded route data/);
});

test('timetable footnotes survive with printed markers and Chinese, without copying timetable cells', () => {
  const metadata=nlbPatternMetadata({routeId:'1',stops:[{id:'A',partialService:true},{id:'B',partialService:false}],timetableHtml:{
    en:'<p>Daily</p><table><tr><td>10:00</td><td>T</td></tr></table><p>T via Old Town</p>',
    tc:'<p>每日</p><table><tr><td>10:00</td><td>T</td></tr></table><p>T 經舊墟</p>',
  }},{});
  assert.deepEqual(metadata.patterns,[{note:'T via Old Town',noteTc:'T 經舊墟'}]);
  assert.deepEqual(metadata.optionalStops,['A']);
  assert.equal(metadata.specialDeparture,false);
});

test('all published journeys have a source; explicit special departures beat route length', () => {
  const raw=JSON.parse(readFileSync(new URL('../../data/stops.index.json',import.meta.url)));
  const journeys=decorateNlbJourneys(structuredClone(raw.nlbJourneys));
  assert.equal(journeys.find(j=>j.routeId===9).variant,undefined);
  assert.equal(journeys.find(j=>j.routeId===10).variant,undefined);
  for(const id of [8,11,12,17,18]) {
    const row=journeys.find(j=>j.routeId===id);
    assert.equal(row.specialDeparture,true);
    assert.ok(row.variant>0);
  }
  const source=JSON.parse(readFileSync(new URL('../../data/nlb-patterns.json',import.meta.url)));
  assert.equal(Object.keys(source.journeys).length,journeys.length);
  assert.equal(source.journeys['1'].patterns.length,3);
});

test('pattern decoration is idempotent and keeps all journey IDs and their fare keys', () => {
  const raw=JSON.parse(readFileSync(new URL('../../data/stops.index.json',import.meta.url)));
  const journeys=structuredClone(raw.nlbJourneys);
  const once=nlbRouteRows(journeys);
  assert.deepEqual(nlbRouteRows(journeys),once);
  const book=JSON.parse(readFileSync(new URL('../../data/routes.index.json',import.meta.url))).stopFares;
  for(const row of once) assert.ok(book[`NLB:${row.code}:${row.dir}:${row.rid}`]);
});
