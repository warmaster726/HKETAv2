import {afterEach,expect,it,vi} from 'vitest';
import {getJson,getRelayedJson,requestTimeoutMs,REQUEST_TIMEOUT_MS,RequestTimeoutError,UpstreamError} from '../src/api.js';

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
const never=()=>new Promise<never>(()=>{});
it('bounds a stalled connection, aborts the native request and releases its timer',async()=>{
 vi.useFakeTimers();let signal!:AbortSignal;
 vi.stubGlobal('fetch',vi.fn((_url,options)=>{signal=options.signal;return never();}));
 const result=getJson('https://data.etabus.gov.hk/stalled').catch(error=>error);
 await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS-1);expect(signal.aborted).toBe(false);
 await vi.advanceTimersByTimeAsync(1);
 expect(await result).toBeInstanceOf(RequestTimeoutError);expect(signal.aborted).toBe(true);
 expect(vi.getTimerCount()).toBe(0);
});
it('the deadline covers a stalled JSON body, not just response headers',async()=>{
 vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:never})));
 const result=getJson('/body-stalled').catch(error=>error);
 await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
 expect(await result).toBeInstanceOf(RequestTimeoutError);
 expect(vi.getTimerCount()).toBe(0);
});
it('propagates navigation cancellation immediately even if the transport ignores abort',async()=>{
 vi.useFakeTimers();let native!:AbortSignal;
 vi.stubGlobal('fetch',vi.fn((_url,options)=>{native=options.signal;return never();}));
 const parent=new AbortController();const reason=new DOMException('Leaving screen','AbortError');
 const result=getJson('/eta',parent.signal).catch(error=>error);
 parent.abort(reason);
 expect(await result).toBe(reason);expect(native.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
});
it('never starts a request with an already-cancelled query signal',async()=>{
 const network=vi.fn();vi.stubGlobal('fetch',network);
 const parent=new AbortController();parent.abort();
 await expect(getJson('/eta',parent.signal)).rejects.toHaveProperty('name','AbortError');
 expect(network).not.toHaveBeenCalled();
});
it('successful empty answers are valid and their deadline/listeners are removed',async()=>{
 vi.useFakeTimers();let native!:AbortSignal;
 vi.stubGlobal('fetch',vi.fn(async(_url,options)=>{native=options.signal;return new Response('{"data":[]}');}));
 const parent=new AbortController();expect(await getJson('/eta',parent.signal)).toEqual({data:[]});
 expect(vi.getTimerCount()).toBe(0);parent.abort();expect(native.aborted).toBe(false);
});
it('HTTP errors remain query failures and do not leave a live deadline',async()=>{
 vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:503})));
 await expect(getJson('/eta')).rejects.toBeInstanceOf(UpstreamError);expect(vi.getTimerCount()).toBe(0);
});
it('budgets legitimate multi-wave Citybus batches rather than aborting after one upstream wave',()=>{
 expect(requestTimeoutMs('/api/stop-eta?routes=1')).toBe(15000);
 expect(requestTimeoutMs('/api/stop-eta?routes=1,2,3,4,5,6,7')).toBe(21000);
 expect(requestTimeoutMs('/api/stop-eta?routes=1,1,1,1,1,1,1')).toBe(15000);
 expect(requestTimeoutMs('https://data.etabus.gov.hk/eta')).toBe(15000);
});
it('the relay path has the same cancellation and timeout protection',async()=>{
 vi.useFakeTimers();const network=vi.fn(never);vi.stubGlobal('fetch',network);
 const result=getRelayedJson('https://rt.data.gov.hk/v2/eta').catch(error=>error);
 await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
 expect(await result).toBeInstanceOf(RequestTimeoutError);
 expect(network.mock.calls[0][0]).toContain('/__relay?url=');
});
