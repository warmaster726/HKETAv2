import {afterEach,expect,it,vi} from 'vitest';
import worker from '../../../workers/api/src/index.js';
import * as api from '../src/api.js';
import {fetchPoleLines} from '../src/data/lines.js';
import {PartialArrivalError} from '../src/data/arrivalQuery.js';
import type {StopIndex} from '../src/data/stopIndex.js';

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
const eta={co:'CTB',route:'1',dir:'O',stop:'native',seq:1,eta_seq:1,eta:'2026-11-01T12:05:00+08:00',dest_en:'Town',dest_tc:'市區'};
const index={ctbStopRoutes:{native:[{route:'1',dir:'O'},{route:'11',dir:'O'}]},ctbByRoute:new Map()} as unknown as StopIndex;

it('exposes the failed Citybus route while retaining reachable arrivals and every published row',async()=>{
 vi.spyOn(api,'getJson').mockResolvedValue({requested:2,failures:['11:timeout'],data:[eta]});
 const error=await fetchPoleLines({operator:'CTB',stopId:'native'},index).catch(error=>error);
 expect(error).toBeInstanceOf(PartialArrivalError);expect(error.failures).toEqual(['11:timeout']);
 expect(error.data).toHaveLength(2);
 expect(error.data.find((line:any)=>line.service.route==='1').arrivals).toHaveLength(1);
 expect(error.data.find((line:any)=>line.service.route==='11').arrivals).toHaveLength(0);
});
it('a fully successful but empty Citybus batch is not a failure',async()=>{
 vi.spyOn(api,'getJson').mockResolvedValue({requested:2,failures:[],data:[]});
 expect(await fetchPoleLines({operator:'CTB',stopId:'native'},index)).toHaveLength(2);
});

async function batch(mode:'partial'|'success'|'invalid') {
 const cache={match:vi.fn(async()=>undefined),put:vi.fn(async()=>{})};vi.stubGlobal('caches',{default:cache});
 vi.stubGlobal('fetch',vi.fn(async(url:RequestInfo)=>{
   if(String(url).endsWith('/11')) {
     if(mode==='partial')return new Response('',{status:503});
     if(mode==='invalid')return new Response(JSON.stringify({error:'no payload'}));
   }
   return new Response(JSON.stringify({data:String(url).endsWith('/1')?[eta]:[]}));
 }));
 const req=new Request('https://example.test/api/stop-eta?stop=001111&routes=1,11');Object.defineProperty(req,'cf',{value:{country:'HK'}});
 const pending:Promise<unknown>[]=[];
 const result=await worker.fetch(req,{}, {waitUntil:(promise:Promise<unknown>)=>pending.push(promise)} as any);
 await Promise.all(pending);
 return {result,cache,body:await result.json() as {data:unknown[];failures:string[]}};
}
it('the production Worker reports partial failures and never caches the incomplete batch',async()=>{
 const {result,cache,body}=await batch('partial');
 expect(result.status).toBe(200);expect(body.data).toHaveLength(1);expect(body.failures).toEqual(['11:503']);
 expect(result.headers.get('cache-control')).toBe('no-store');expect(cache.put).not.toHaveBeenCalled();
});
it('the production Worker still caches a complete batch with its ordinary short TTL',async()=>{
 const {result,cache,body}=await batch('success');
 expect(body.failures).toEqual([]);expect(result.headers.get('cache-control')).toBe('public, max-age=20');expect(cache.put).toHaveBeenCalledTimes(1);
});
it('a malformed successful upstream answer is reported as a failure, not cached as empty data',async()=>{
 const {result,cache,body}=await batch('invalid');
 expect(body.failures).toEqual(['11:invalid']);expect(result.headers.get('cache-control')).toBe('no-store');expect(cache.put).not.toHaveBeenCalled();
});

it.each(['KMB','LWB','CTB','GMB','NLB'] as const)('a failed %s native stop request stays a failure rather than becoming empty success',async operator=>{
 const native={...index,gmbByKey:new Map(),nlbStopRoutes:{native:[1]},nlbByRouteId:new Map([[1,{routeId:1,code:'1',dir:'O',orig:['Origin','起點',''],dest:['Destination','終點',''],first:'native',last:'elsewhere'}]])} as unknown as StopIndex;
 const get=vi.spyOn(api,'getJson').mockRejectedValue(new Error('Transient network failure'));
 await expect(fetchPoleLines({operator,stopId:'native'},native)).rejects.toThrow('Transient network failure');expect(get).toHaveBeenCalledTimes(1);
});
