import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

test('full native KMB paths do not invalidate different published schedule identities in the route audit',()=>{
  const cwd=new URL('../../',import.meta.url);
  const rows=JSON.parse(readFileSync(new URL('../../data/routes.index.json',import.meta.url),'utf8')).routes;
  const native=rows.filter(r=>r.o==='KMB'&&r.code==='37'&&r.dir==='O');
  assert.deepEqual(native.map(r=>r.st),[1,2]);
  assert.deepEqual(native[0].stops,native[1].stops);
  const report=JSON.parse(execFileSync(process.execPath,['scripts/audit-routes-listing.mjs','--json'],{cwd,encoding:'utf8'}));
  assert.deepEqual(report.repeatedJourney,[]);
});
