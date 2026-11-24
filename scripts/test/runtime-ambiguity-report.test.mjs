import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign as signJwt} from 'node:crypto';
import worker from '../../workers/api/src/index.ts';
import {RuntimeAmbiguityReportStore} from '../../workers/api/src/ambiguityReports.ts';

const token = 'runtime-report-test-secret-'.padEnd(48,'x');
const {publicKey:oidcPublicKey,privateKey:oidcPrivateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
const oidcKid = 'test-github-actions-kid';
const oidcJwk = {
  ...oidcPublicKey.export({format:'jwk'}),
  kid:oidcKid,
  alg:'RS256',
  use:'sig',
};
function createOidcToken(overrides={}) {
  const {workflowFile='pattern-runtime-issues.yml',...claimOverrides} = overrides;
  const now = Math.floor(Date.now()/1000);
  const claims = {
    iss:'https://token.actions.githubusercontent.com',
    aud:'hketa-pattern-alerts',
    sub:'repo:warmaster726/HKETA:ref:refs/heads/main',
    iat:now,
    nbf:now-5,
    exp:now+300,
    repository:'warmaster726/HKETA',
    repository_owner:'warmaster726',
    ref:'refs/heads/main',
    ref_type:'branch',
    workflow_ref:`warmaster726/HKETA/.github/workflows/${workflowFile}@refs/heads/main`,
    event_name:'schedule',
    runner_environment:'github-hosted',
    ...claimOverrides,
  };
  const encode = value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({alg:'RS256',kid:oidcKid,typ:'JWT'})}.${encode(claims)}`;
  return `${unsigned}.${signJwt('RSA-SHA256',Buffer.from(unsigned),oidcPrivateKey).toString('base64url')}`;
}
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

function createEnvironment(initialNow='2026-01-01T10:00:00.000Z') {
  const storage = new MemoryStorage();
  let now = new Date(initialNow);
  const store = new RuntimeAmbiguityReportStore({storage},()=>new Date(now));
  const namespace = {
    idFromName:name=>name,
    get:id=>({fetch:request=>store.fetch(request)}),
  };
  return {
    storage,
    store,
    setNow:value=>{now = new Date(value);},
    env:{
      AMBIGUITY_REPORTS:namespace,
      AMBIGUITY_REPORT_ADMIN_TOKEN:token,
      PATTERN_ALERT_GITHUB_REPOSITORY:'warmaster726/HKETA',
      PATTERN_ALERT_OIDC_AUDIENCE:'hketa-pattern-alerts',
    },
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

test('summary pagination returns distinct aggregate pages without exposing event-level fields',async()=>{
  const {env,ctx} = createEnvironment();
  for (const route of ['11','12']) {
    const response = await worker.fetch(request('/api/ambiguity-report',{
      method:'POST',
      headers:{origin:'http://localhost','content-type':'application/json'},
      body:JSON.stringify({...report,route}),
    }),env,ctx);
    assert.equal(response.status,202);
  }

  const fetchPage = offset => worker.fetch(request(`/api/ambiguity-reports?limit=1&offset=${offset}`,{
    headers:{authorization:`Bearer ${token}`},
  }),env,ctx);
  const first = await fetchPage(0);
  const second = await fetchPage(1);
  assert.equal(first.status,200);
  assert.equal(second.status,200);
  const a = await first.json();
  const b = await second.json();
  assert.equal(a.uniqueSignatures,2);
  assert.equal(b.uniqueSignatures,2);
  assert.equal(a.entries.length,1);
  assert.equal(b.entries.length,1);
  assert.notEqual(a.entries[0].route,b.entries[0].route);
  assert.equal(Object.hasOwn(a.entries[0],'stopId'),false);
  assert.equal(Object.hasOwn(a.entries[0],'etaIso'),false);
});

const auditFinding = {
  fingerprint:'a'.repeat(64),
  title:'KMB 1 O published service type 2 is missing from the catalogue',
  summary:'The live KMB route list publishes service type 2 for route 1 outbound.',
};
function auditRun(runId,{kmbComplete=true,kmbFindings=[auditFinding]}={}) {
  return {
    runId,
    sources:[
      {source:'kmb-variants',complete:kmbComplete,findings:kmbComplete?kmbFindings:[]},
      {source:'ctb-patterns',complete:true,findings:[]},
      {source:'joint-ledger',complete:true,findings:[]},
    ],
  };
}
async function postAudit(env,ctx,body,auth=`Bearer ${token}`) {
  return worker.fetch(request('/api/pattern-audit-runs',{
    method:'POST',
    headers:{authorization:auth,'content-type':'application/json'},
    body:JSON.stringify(body),
  }),env,ctx);
}

test('source finding becomes eligible only after two consecutive complete UTC-day snapshots',async()=>{
  const {env,ctx,setNow} = createEnvironment('2026-01-01T10:00:00.000Z');
  const first = await postAudit(env,ctx,auditRun('run-day-1'));
  assert.equal(first.status,202);
  const firstData = await first.json();
  assert.equal(firstData.observedDay,'2026-01-01');
  assert.equal(firstData.eligible.length,0);

  const sameDayRetry = await postAudit(env,ctx,auditRun('run-day-1-retry'));
  const duplicateData = await sameDayRetry.json();
  assert.equal(duplicateData.sources[0].duplicate,true);
  assert.equal(duplicateData.eligible.length,0,'a second run on the same UTC day never advances the streak');

  setNow('2026-01-02T10:00:00.000Z');
  const incomplete = await postAudit(env,ctx,auditRun('run-day-2-incomplete',{kmbComplete:false}));
  assert.equal((await incomplete.json()).sources[0].complete,false);

  setNow('2026-01-03T10:00:00.000Z');
  const afterGap = await postAudit(env,ctx,auditRun('run-day-3'));
  assert.equal((await afterGap.json()).eligible.length,0,'a gap in successful calendar days resets the streak');

  setNow('2026-01-04T10:00:00.000Z');
  const secondConsecutive = await postAudit(env,ctx,auditRun('run-day-4'));
  const eligible = await secondConsecutive.json();
  assert.equal(eligible.eligible.length,1);
  assert.equal(eligible.eligible[0].consecutiveRuns,2);
  assert.equal(eligible.eligible[0].source,'kmb-variants');

  setNow('2026-01-05T10:00:00.000Z');
  const disappeared = await postAudit(env,ctx,auditRun('run-day-5',{kmbFindings:[]}));
  assert.equal((await disappeared.json()).eligible.length,0);
  setNow('2026-01-06T10:00:00.000Z');
  const returned = await postAudit(env,ctx,auditRun('run-day-6'));
  assert.equal((await returned.json()).eligible.length,0,'a complete day without the finding breaks its streak');
});

test('foreign audit submissions are blocked without an approved GitHub OIDC identity',async()=>{
  const {env,ctx} = createEnvironment();
  const payload = auditRun('auth-check');
  const unauthorized = await postAudit(env,ctx,payload,'Bearer wrong');
  assert.equal(unauthorized.status,404);
  const outside = await worker.fetch(new Request('http://localhost/api/pattern-audit-runs',{
    method:'POST',
    headers:{'cf-ipcountry':'US',authorization:`Bearer ${token}`,'content-type':'application/json'},
    body:JSON.stringify(payload),
  }),env,ctx);
  assert.equal(outside.status,451);
  const outsideSummary = await worker.fetch(request('/api/ambiguity-reports',{
    headers:{'cf-ipcountry':'US',authorization:`Bearer ${token}`},
  }),env,ctx);
  assert.equal(outsideSummary.status,451,'the admin bearer secret alone cannot bypass the foreign region gate');
});

test('only the approved GitHub-hosted workflows may bypass the region gate on their endpoints',async()=>{
  const {env,ctx} = createEnvironment();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async(input,init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === 'https://token.actions.githubusercontent.com/.well-known/jwks') {
      return new Response(JSON.stringify({keys:[oidcJwk]}),{
        status:200,
        headers:{'content-type':'application/json'},
      });
    }
    return originalFetch(input,init);
  };

  try {
    const runtimeOidc = createOidcToken();
    const summary = await worker.fetch(request('/api/ambiguity-reports?limit=1&offset=0',{
      headers:{
        'cf-ipcountry':'US',
        authorization:`Bearer ${token}`,
        'x-github-oidc-token':runtimeOidc,
      },
    }),env,ctx);
    assert.equal(summary.status,200);

    const auditOidc = createOidcToken({workflowFile:'pattern-audit-issues.yml'});
    const audit = await worker.fetch(request('/api/pattern-audit-runs',{
      method:'POST',
      headers:{
        'cf-ipcountry':'US',
        authorization:`Bearer ${token}`,
        'x-github-oidc-token':auditOidc,
        'content-type':'application/json',
      },
      body:JSON.stringify(auditRun('foreign-audit')),
    }),env,ctx);
    assert.equal(audit.status,202);

    const rejectedClaims = [
      ['wrong repository',{repository:'untrusted/other-repo'}],
      ['wrong branch',{ref:'refs/heads/feature'}],
      ['wrong event',{event_name:'push'}],
      ['wrong audience',{aud:'another-service'}],
      ['wrong workflow',{workflowFile:'ci.yml'}],
      ['self-hosted runner',{runner_environment:'self-hosted'}],
    ];
    for (const [reason,claims] of rejectedClaims) {
      const denied = await worker.fetch(request('/api/ambiguity-reports',{
        headers:{
          'cf-ipcountry':'US',
          authorization:`Bearer ${token}`,
          'x-github-oidc-token':createOidcToken(claims),
        },
      }),env,ctx);
      assert.equal(denied.status,451,`must reject OIDC tokens with ${reason}`);
    }

    const wrongEndpoint = await worker.fetch(request('/api/pattern-audit-runs',{
      method:'POST',
      headers:{
        'cf-ipcountry':'US',
        authorization:`Bearer ${token}`,
        'x-github-oidc-token':runtimeOidc,
        'content-type':'application/json',
      },
      body:JSON.stringify(auditRun('wrong-endpoint')),
    }),env,ctx);
    assert.equal(wrongEndpoint.status,451);

    const missingBearer = await worker.fetch(request('/api/ambiguity-reports',{
      headers:{
        'cf-ipcountry':'US',
        authorization:'Bearer wrong',
        'x-github-oidc-token':runtimeOidc,
      },
    }),env,ctx);
    assert.equal(missingBearer.status,404,'valid OIDC does not replace the existing admin bearer token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
