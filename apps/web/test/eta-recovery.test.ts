// @vitest-environment jsdom
import {QueryClient,QueryObserver,focusManager} from '@tanstack/react-query';
import {afterEach,expect,it,vi} from 'vitest';
import {getJson,REQUEST_TIMEOUT_MS} from '../src/api.js';
import {arrivalQueryFn,PartialArrivalError} from '../src/data/arrivalQuery.js';
import {fetchPoleLines} from '../src/data/lines.js';
import type {StopIndex} from '../src/data/stopIndex.js';

const clients:QueryClient[]=[];const stops:(()=>void)[]=[];
function client(){const value=new QueryClient({defaultOptions:{queries:{retry:1,retryDelay:1000,gcTime:Infinity}}});clients.push(value);return value;}
afterEach(async()=>{stops.splice(0).forEach(stop=>stop());await Promise.all(clients.map(c=>c.cancelQueries()));clients.splice(0).forEach(c=>c.clear());focusManager.setFocused(undefined);vi.useRealTimers();vi.unstubAllGlobals();});
const payload=()=>({type:'ETA',version:'2.0',generated_timestamp:'2026-11-01T12:00:00+08:00',data:[{co:'KMB',route:'1',dir:'O',service_type:1,seq:1,eta_seq:1,eta:'2026-11-01T12:05:00+08:00',dest_en:'Town',dest_tc:'市區'}]});

it('recovers a stalled first stop request through its existing retry without reload or a new poll',async()=>{
 vi.useFakeTimers();focusManager.setFocused(true);
 const network=vi.fn().mockImplementationOnce(()=>new Promise(()=>{})).mockImplementation(async()=>new Response(JSON.stringify(payload())));vi.stubGlobal('fetch',network);
 const c=client();const key=['pole-lines','KMB','native'];
 const observer=new QueryObserver(c,{queryKey:key,queryFn:arrivalQueryFn(c,key,signal=>fetchPoleLines({operator:'KMB',stopId:'native'},{} as StopIndex,signal)),refetchInterval:30000,staleTime:15000});
 stops.push(observer.subscribe(()=>{}));
 await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS+1001);
 expect(network).toHaveBeenCalledTimes(2);expect(c.getQueryState(key)?.status).toBe('success');expect(c.getQueryData<unknown[]>(key)).toHaveLength(1);
});
it('does not turn a rejected initial stop request into successful empty data',async()=>{
 vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn().mockRejectedValueOnce(new TypeError('Offline')).mockImplementation(async()=>new Response(JSON.stringify(payload()))));
 const c=client();const key=['pole-lines','KMB','native'];
 const load=c.fetchQuery({queryKey:key,queryFn:arrivalQueryFn(c,key,signal=>fetchPoleLines({operator:'KMB',stopId:'native'},{} as StopIndex,signal))});
 await vi.advanceTimersByTimeAsync(10);expect(c.getQueryData(key)).toBeUndefined();expect(c.getQueryState(key)?.fetchFailureCount).toBe(1);
 await vi.advanceTimersByTimeAsync(1000);expect(await load).toHaveLength(1);
});
it('publishes reachable partial data immediately, retries once, then replaces it with a complete answer',async()=>{
 vi.useFakeTimers();const c=client();const key=['pole-lines','CTB','native'];
 const load=vi.fn().mockRejectedValueOnce(new PartialArrivalError(['reachable'],['11:timeout'])).mockResolvedValue(['reachable','recovered']);
 const result=c.fetchQuery({queryKey:key,queryFn:arrivalQueryFn(c,key,load)});
 await vi.advanceTimersByTimeAsync(1);expect(c.getQueryData(key)).toEqual(['reachable']);expect(c.getQueryState(key)?.fetchFailureCount).toBe(1);expect(c.getQueryState(key)?.fetchStatus).toBe('fetching');
 await vi.advanceTimersByTimeAsync(1000);expect(await result).toEqual(['reachable','recovered']);expect(load).toHaveBeenCalledTimes(2);expect(c.getQueryState(key)?.error).toBeNull();
});
it('keeps partial results on exhausted retry, reports failure, and recovers on the normal poll',async()=>{
 vi.useFakeTimers();focusManager.setFocused(true);const c=client();const key=['pole-lines','CTB','native'];
 const load=vi.fn().mockRejectedValueOnce(new PartialArrivalError(['good'],['bad:timeout'])).mockRejectedValueOnce(new PartialArrivalError(['good'],['bad:timeout'])).mockResolvedValue(['good','bad recovered']);
 const observer=new QueryObserver(c,{queryKey:key,queryFn:arrivalQueryFn(c,key,load),refetchInterval:30000});stops.push(observer.subscribe(()=>{}));
 await vi.advanceTimersByTimeAsync(1001);expect(load).toHaveBeenCalledTimes(2);expect(c.getQueryState(key)?.status).toBe('error');expect(c.getQueryData(key)).toEqual(['good']);
 await vi.advanceTimersByTimeAsync(30000);expect(load).toHaveBeenCalledTimes(3);expect(c.getQueryData(key)).toEqual(['good','bad recovered']);expect(c.getQueryState(key)?.status).toBe('success');
});
it('a failed pole does not blank its successful sibling or its own previously obtained data',async()=>{
 const c=client();c.setQueryData(['pole-lines','old'],['previous']);
 const bad=c.fetchQuery({queryKey:['pole-lines','old'],retry:false,queryFn:arrivalQueryFn(c,['pole-lines','old'],async()=>{throw new Error('Offline');})});
 const good=c.fetchQuery({queryKey:['pole-lines','good'],queryFn:arrivalQueryFn(c,['pole-lines','good'],async()=>['fresh'])});
 await expect(bad).rejects.toThrow('Offline');expect(await good).toEqual(['fresh']);expect(c.getQueryData(['pole-lines','old'])).toEqual(['previous']);
});
it('navigation cancellation releases the request without retry or late partial cache writes',async()=>{
 vi.useFakeTimers();let signal!:AbortSignal;const network=vi.fn((_url,options)=>{signal=options.signal;return new Promise(()=>{});});vi.stubGlobal('fetch',network);
 const c=client();const key=['pole-lines','leaving'];const load=c.fetchQuery({queryKey:key,queryFn:arrivalQueryFn(c,key,s=>getJson('/eta',s))}).catch(()=>undefined);
 await c.cancelQueries({queryKey:key});await load;await vi.advanceTimersByTimeAsync(60000);expect(signal.aborted).toBe(true);expect(network).toHaveBeenCalledTimes(1);expect(c.getQueryData(key)).toBeUndefined();
 const abort=new AbortController();abort.abort();await expect(arrivalQueryFn(c,key,async()=>{throw new PartialArrivalError(['late'],['failed']);})({signal:abort.signal})).rejects.toHaveProperty('name','AbortError');expect(c.getQueryData(key)).toBeUndefined();
});
it('a valid empty answer is not retried and successful concurrent reads still share one native request',async()=>{
 const c=client();const key=['pole-lines','empty'];const load=vi.fn(async()=>[]);const options={queryKey:key,queryFn:arrivalQueryFn(c,key,load)};
 const results=await Promise.all([c.fetchQuery(options),c.fetchQuery(options)]);expect(results).toEqual([[],[]]);expect(load).toHaveBeenCalledTimes(1);expect(c.getQueryState(key)?.status).toBe('success');
});
