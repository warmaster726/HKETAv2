import {readFileSync} from 'node:fs';
import {afterEach,expect,it,vi} from 'vitest';
import {MESSAGES,patternNote,translate,type MessageKey} from '@hkbus/core';
import {DataLoadError,describeLoadError,getStaticJson} from '../src/api.js';
import worker from '../../../workers/api/src/index.js';

const read=(path:string)=>JSON.parse(readFileSync(new URL(`../../../${path}`,import.meta.url),'utf8'));
const catalogue=read('data/routes.index.json');
const directory=read('data/stops.index.json');
const metadata=read('data/nlb-patterns.json');
const tc=(key:MessageKey,vars?:Record<string,string|number>)=>translate('tc',key,vars);
afterEach(()=>vi.unstubAllGlobals());

it('all shipped stops, termini, descriptions and service-pattern wording have Traditional Chinese counterparts',()=>{
  for(const stop of directory.stops)expect(stop.n[1]?.trim(),`${stop.o}:${stop.id}`).toBeTruthy();
  for(const row of [...catalogue.routes,...directory.gmbRoutes,...directory.nlbJourneys]){
    const id=`${row.o??'directory'}:${row.code}:${row.rid??row.routeId??''}`;
    for(const field of ['orig','dest','desc'])if(row[field]?.[0]?.trim())expect(row[field][1]?.trim(),`${id}:${field}`).toBeTruthy();
    for(const pattern of row.patterns??[]){
      expect(pattern.noteTc?.trim(),`${id}:${pattern.note}`).toBeTruthy();
      expect(patternNote(pattern,'tc')).toBe(pattern.noteTc.trim());
      expect(pattern.noteTc).toMatch(/[\u3400-\u9fff]/);
    }
  }
  for(const [id,journey] of Object.entries(metadata.journeys) as [string,any][]){
    if(journey.serviceNote?.en)expect(journey.serviceNote.tc?.trim(),id).toBeTruthy();
    for(const pattern of journey.patterns)expect(pattern.noteTc?.trim(),`${id}:${pattern.note}`).toBeTruthy();
  }
});

it('both installation manifests provide the matching localized description without changing app identity or icons',()=>{
  const en=read('apps/web/public/manifest.webmanifest');
  const tcManifest=read('apps/web/public/manifest-tc.webmanifest');
  expect(en.lang).toBe('en-HK');expect(tcManifest.lang).toBe('zh-Hant-HK');
  expect(en.description).toBe(MESSAGES['app.description'].en);
  expect(tcManifest.description).toBe(MESSAGES['app.description'].tc);
  expect({...en,lang:tcManifest.lang,description:tcManifest.description}).toEqual(tcManifest);
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  expect(html).toContain(`name="description" content="${en.description}"`);
});

it.each([
  ['offline',()=>Promise.reject(new Error('network_fault_code')),'無法連接'],
  ['http',()=>Promise.resolve(new Response('',{status:404})),'回傳 HTTP 404'],
  ['html',()=>Promise.resolve(new Response('<html></html>',{headers:{'content-type':'text/html'}})),'回傳網頁'],
  ['json',()=>Promise.resolve(new Response('invalid-json',{headers:{'content-type':'application/json'}})),'無法解析'],
] as const)('localizes the explanation, not just the heading, for %s data failures',async(_kind,response,wording)=>{
  vi.stubGlobal('fetch',vi.fn(response));
  let caught:unknown;
  try{await getStaticJson('/data/stops.index.json');}catch(error){caught=error;}
  expect(caught).toBeInstanceOf(DataLoadError);
  const shown=describeLoadError(caught,tc);
  expect(shown.message).toMatch(/[\u3400-\u9fff]/);
  expect(shown.detail).toContain(wording);
  expect(shown.detail).toContain('/data/stops.index.json');
});

it('unexpected technical errors get a localized heading without rewriting diagnostic evidence',()=>{
  const err=new Error('untranslated_external_diagnostic');
  const shown=describeLoadError(err,tc);
  expect(shown.message).toBe(MESSAGES['error.data'].tc);
  expect(shown.detail).toContain(err.message);
});

it.each(['HK','US','XX'])('serves the same app to a %s network without a location decision',async country=>{
  // The Worker has no country gate: the asset worker answers the page whatever country the
  // platform reports, and no refusal page or cf-ipcountry override survives in the source.
  let shown:Request|null=null;
  const request=new Request('https://hketa.example/');
  Object.defineProperty(request,'cf',{value:{country}});
  const response=await worker.fetch(request,{ASSETS:{fetch:async(next:Request)=>{shown=next;return new Response('<html>app</html>',{status:200});}}},{} as never);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('app');
  expect(shown).toBeInstanceOf(Request);
});
