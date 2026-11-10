import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { endCall, withBoardingEndpoints } from '../lib/boarding-endpoints.mjs';

const data = name => JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));

test('final-call evidence uses native order and records repeated final IDs', () => {
  assert.deepEqual(endCall(['A', 'B', 'C']), ['C', false, 3]);
  assert.deepEqual(endCall(['A', 'B', 'A']), ['A', true, 3]);
  assert.equal(endCall([]), undefined);
  assert.equal(endCall(['A', '']), undefined);
});

test('endpoint enrichment ignores fare values and separates KMB service types', async () => {
  const routes = [{ o: 'KMB', code: '1', dir: 'O', st: 1 }, { o: 'KMB', code: '1', dir: 'O', st: 2 }];
  const tables = { kmb: { '1|O|1': { ids: ['A', 'B'], f: [9, 9] }, '1|O|2': { ids: ['A', 'C'], f: [] } } };
  const result = await withBoardingEndpoints(routes, tables, () => { throw Error('Unexpected fetch'); });
  assert.deepEqual(result.map(r => r.end), [['B', false, 2], ['C', false, 2]]);
  assert.deepEqual(result.map(r => r.stops), [['A', 'B'], ['A', 'C']]);
  assert.equal(routes[0].end, undefined);
});

test('Citybus retains existing native pattern sequences rather than replacing them with ordinary journeys', async () => {
  const row = { o: 'CTB', code: '1', dir: 'O', v: 1, stops: ['A', 'SPECIAL'] };
  const result = await withBoardingEndpoints([row], { ctb: { '1|O': { ids: ['A', 'NORMAL'] } } }, () => { throw Error('Unexpected fetch'); });
  assert.equal(result[0], row);
});

test('missing native order is fetched at build time, and unavailable sources fail open', async () => {
  const rows = [{ o: 'KMB', code: '1', dir: 'O' }, { o: 'CTB', code: '1', dir: 'I' }];
  let fetched = 0;
  const result = await withBoardingEndpoints(rows, {}, async () => { fetched++; return ['A', 'B']; });
  assert.equal(fetched, 2);
  assert.deepEqual(result[0].end, ['B', false, 2]);
  assert.deepEqual(result[1].stops, ['A', 'B']);
  const unavailable = await withBoardingEndpoints(rows, {}, async () => []);
  assert.deepEqual(unavailable, rows);
});

test('GMB metadata survives enrichment without using a franchised-bus number namespace', async () => {
  const row = { o: 'GMB', code: '1', rid: 10, rseq: 2, end: ['GMB-END', false] };
  const result = await withBoardingEndpoints([row], { kmb: { '1|O|1': { ids: ['A', 'KMB-END'] } } }, () => { throw Error('Unexpected fetch'); });
  assert.equal(result[0], row);
});

test('every shipped native journey has final-call order, independently of fare coverage', () => {
  const { routes } = data('routes.index');
  assert.ok(routes.length > 3000);
  for (const row of routes) {
    if (row.o === 'KMB' || row.o === 'GMB') {
      assert.equal(typeof row.end?.[0], 'string', JSON.stringify(row));
      assert.equal(typeof row.end?.[1], 'boolean', JSON.stringify(row));
    } else assert.ok(endCall(row.stops), `${row.o} ${row.code} ${row.dir} missing published order`);
  }
});

test('KMB final-call metadata agrees with every already-shipped native ordered fare-table ID list', () => {
  const { routes } = data('routes.index');
  const tables = data('fare-stops');
  let checked = 0;
  for (const row of routes.filter(r => r.o === 'KMB')) {
    const ids = tables.kmb[`${row.code}|${row.dir}|${row.st ?? 1}`]?.ids;
    if (!ids) continue;
    assert.deepEqual(row.end, endCall(ids), `${row.code}|${row.dir}|${row.st}`);
    assert.deepEqual(row.stops, ids, `${row.code}|${row.dir}|${row.st} full published order`);
    checked++;
  }
  assert.ok(checked >= 1600);
});

test('GMB endpoint evidence survives the stop-index to route-catalogue refresh path', () => {
  const { gmbRoutes } = data('stops.index');
  const catalogue = new Map(data('routes.index').routes.filter(r => r.o === 'GMB').map(r => [`${r.rid}:${r.rseq}`, r]));
  assert.equal(gmbRoutes.length, catalogue.size);
  for (const row of gmbRoutes) assert.deepEqual(catalogue.get(`${row.routeId}:${row.routeSeq}`)?.end, row.end);
});
