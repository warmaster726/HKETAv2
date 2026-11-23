import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../workers/api/src/index.ts';
import {RuntimeAmbiguityReportStore} from '../../workers/api/src/ambiguityReports.ts';

const token = 'runtime-report-test-secret-'.padEnd(48,'x');
const report = {
  operator:'CTB',
  route:'11',
  direction:'O',
  candidatePatternKeys:['CTB:11:O::::1','CTB:11:O::::2'],
  resolutionEvidence:{source:'native',basis:'multiple-native-patterns-fit'},
  appVersion:'appHash123',
  feedVersion:'feedHash456',
};

class MemoryStorage {
  values = new Map();
  alarmAt = null;
  async get(key) { return this.values.get(key); }
  async put(key,value) { this.values.set(key,value); }
  async delete(key) { return this.values.delete(key); }
  async getAlarm() { return this.alarmAt; }
  async setAlarm(time) { this.alarmAt = time instanceof Date ? time.getTime() : time; }
  async deleteAlarm() { this.alarmAt = null; }
  async list({prefix='',limit=1000,startAfter}={}) {
    const keys = [...this.values.keys()].sort().filter(key=>
      key.startsWith(prefix) && (startAfter===undefined || key>startAfter));
    return new Map(keys.slice(0,limit).map(key=>[key,this.values.get(key)]));
  }
  async transaction(closure) {
    return closure({
      get:key=>this.get(key),
      put:(key,value)=>this.put(key,value),
      delete:key=>this.delete(key),
    });
  }
}

function createEnvironment() {
  const storage = new MemoryStorage();
  const store = new RuntimeAmbiguityReportStore({storage});
  const namespace = {
    idFromName:name=>name,
    get:id=>({fetch:request=>store.fetch(request)}),
  };
  return {
    storage,
    store,
    env:{AMBIGUITY_REPORTS:namespace,AMBIGUITY_REPORT_ADMIN_TOKEN:token},
    ctx:{},
  };
}

function request(path,{method='GET',headers={},body}={}) {
  return new Request(`http://localhost${path}`,{
    method,
    headers:{'cf-ipcountry':'HK',...headers},
    ...(body===undefined?{}:{body}),
  });
}

test('Worker gates, validates, stores and summarizes only deduplicated signatures',async()=>{
  const {storage,env,ctx} = createEnvironment();
  const payload = JSON.stringify(report);
  const submit = () => worker.fetch(request('/api/ambiguity-report',{
    method:'POST',
    headers:{origin:'http://localhost','content-type':'application/json'},
    body:payload,
  }),env,ctx);

  assert.equal((await submit()).status,202);
  assert.equal((await submit()).status,202);
  const signatureRecord = [...storage.values.entries()].find(([key])=>key.startsWith('report:'))?.[1];
  assert.ok(signatureRecord);
  assert.equal(signatureRecord.activeHourBuckets,1,'repeated polls in one UTC hour are deduplicated');

  const summaryResponse = await worker.fetch(request('/api/ambiguity-reports',{
    headers:{authorization:`Bearer ${token}`},
  }),env,ctx);
  assert.equal(summaryResponse.status,200);
  const summary = await summaryResponse.json();
  assert.equal(summary.uniqueSignatures,1);
  assert.equal(summary.signatureHourBuckets,1);
  assert.equal(summary.byOperator.CTB.signatures,1);
  assert.equal(summary.entries[0].route,'11');
  assert.equal(Object.hasOwn(summary.entries[0],'stopId'),false);
  assert.equal(Object.hasOwn(summary.entries[0],'etaIso'),false);

  const denied = await worker.fetch(new Request('http://localhost/api/ambiguity-report',{
    method:'POST',
    headers:{
      'cf-ipcountry':'US',origin:'http://localhost','content-type':'application/json',
    },
    body:payload,
  }),env,ctx);
  assert.equal(denied.status,451);
  assert.equal((await (await worker.fetch(request('/api/ambiguity-reports',{
    headers:{authorization:`Bearer ${token}`},
  }),env,ctx)).json()).uniqueSignatures,1);
});

test('Worker refuses extra location fields, cross-origin submissions and unprotected summaries',async()=>{
  const {env,ctx} = createEnvironment();
  const invalid = await worker.fetch(request('/api/ambiguity-report',{
    method:'POST',
    headers:{origin:'http://localhost','content-type':'application/json'},
    body:JSON.stringify({...report,stopId:'PRIVATE-STOP-123'}),
  }),env,ctx);
  assert.equal(invalid.status,400);

  const crossOrigin = await worker.fetch(request('/api/ambiguity-report',{
    method:'POST',
    headers:{origin:'https://other.example','content-type':'application/json'},
    body:JSON.stringify(report),
  }),env,ctx);
  assert.equal(crossOrigin.status,403);

  const privateSummary = await worker.fetch(request('/api/ambiguity-reports'),env,ctx);
  assert.equal(privateSummary.status,404);
});

test('a new UTC hour increments the aggregate once, while same-hour duplicates do not',async()=>{
  const {storage,env,ctx} = createEnvironment();
  const submit = () => worker.fetch(request('/api/ambiguity-report',{
    method:'POST',
    headers:{origin:'http://localhost','content-type':'application/json'},
    body:JSON.stringify(report),
  }),env,ctx);
  assert.equal((await submit()).status,202);
  const stored = [...storage.values.entries()].find(([key])=>key.startsWith('report:'));
  assert.ok(stored);
  const [key,value] = stored;
  await storage.put(key,{...value,lastSeenHour:'2000-01-01T00'});
  assert.equal((await submit()).status,202);
  const updated = await storage.get(key);
  assert.equal(updated.activeHourBuckets,2);
});

test('the Durable Object prunes signatures older than its 90-day retention window',async()=>{
  const {storage,store,env,ctx} = createEnvironment();
  const response = await worker.fetch(request('/api/ambiguity-report',{
    method:'POST',
    headers:{origin:'http://localhost','content-type':'application/json'},
    body:JSON.stringify(report),
  }),env,ctx);
  assert.equal(response.status,202);

  const stored = [...storage.values.entries()].find(([key])=>key.startsWith('report:'));
  assert.ok(stored);
  const [key,value] = stored;
  await storage.put(key,{...value,lastSeenDay:'2000-01-01'});
  await store.alarm();

  assert.equal(await storage.get(key),undefined);
  assert.equal(await storage.get('meta:signature-count'),0);
  assert.equal(storage.alarmAt,null,'empty stores stop scheduling cleanup alarms');
});
