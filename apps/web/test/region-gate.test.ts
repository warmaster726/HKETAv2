import {readFileSync} from 'node:fs';
import {expect,it,vi} from 'vitest';
import {countryName} from '@hkbus/core';
import worker from '../../../workers/api/src/index.js';

function request(path:string,country?:string,host='hketa.example',headers?:HeadersInit):Request {
  const value=new Request(`https://${host}${path}`,{headers});
  if(country!==undefined)Object.defineProperty(value,'cf',{value:{country}});
  return value;
}

function env(){
  return {ASSETS:{fetch:vi.fn(async(next:Request)=>{
    const path=new URL(next.url).pathname;
    if(path==='/version.json')return new Response(JSON.stringify({version:'/assets/index-8rt2f7Rv.js'}),{
      headers:{'content-type':'application/json'},
    });
    return new Response(`asset:${path}`);
  })}};
}

it.each(['US','GB','CN','MO','XX','T1',undefined])('blocks app pages outside HK or when location is unknown (%s)',async country=>{
  const assets=env();
  const response=await worker.fetch(request('/',country),assets,{} as never);
  expect(response.status).toBe(451);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('vary')).toBe('cf-ipcountry');
  expect(response.headers.get('content-type')).toContain('text/html');
  expect(assets.ASSETS.fetch.mock.calls.every(([next])=>new URL(next.url).pathname==='/version.json')).toBe(true);
  const html=await response.text();
  expect(html).toContain('Hong Kong only · 只限香港');
  expect(html).toContain('This app is for Hong Kong bus riders');
  expect(html).toContain('本應用程式只為香港巴士乘客而設');
  expect(html).toContain('Buses and minibuses are still running');
  expect(html).toContain('Build index-8rt2f7Rv.js.');
  expect(html).not.toContain('HKETA is available only from Hong Kong networks');
  const displayCountry=country===undefined || country==='XX' || country==='T1' ? 'XX' : country;
  expect(html).toContain(countryName(displayCountry,'en'));
  expect(html).toContain(countryName(displayCountry,'tc'));
  if(displayCountry==='XX'){
    expect(html).toContain('unknown location');
    expect(html).toContain('未知地區');
  }else{
    expect(html).not.toContain('unknown location');
  }
});

it.each(['/__relay','/api/stop-eta','/data/stops.index.json'])('returns JSON 451 for a blocked gateway request to %s',async path=>{
  const assets=env();
  const response=await worker.fetch(request(path,'GB'),assets,{} as never);
  expect(response.status).toBe(451);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(await response.json()).toMatchObject({error:'region_not_allowed',reason:'outside',country:'GB'});
  expect(assets.ASSETS.fetch).not.toHaveBeenCalled();
});

it.each(['/','/assets/app.js'])('serves app assets to a Hong Kong network: %s',async path=>{
  const assets=env();
  const response=await worker.fetch(request(path,'HK'),assets,{} as never);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(`asset:${path}`);
  expect(assets.ASSETS.fetch).toHaveBeenCalledOnce();
});

it('serves the stop directory to HK with its long-lived cache headers',async()=>{
  const assets=env();
  const response=await worker.fetch(request('/data/stops.index.json?v=1','HK'),assets,{} as never);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(response.headers.get('access-control-allow-origin')).toBe('*');
  expect(assets.ASSETS.fetch).toHaveBeenCalledOnce();
});

it('ignores a forged country header on public hostnames and trusts the edge country',async()=>{
  const foreign=env();
  const denied=await worker.fetch(request('/','US','hketa.example',{'cf-ipcountry':'HK'}),foreign,{} as never);
  expect(denied.status).toBe(451);
  expect(foreign.ASSETS.fetch).not.toHaveBeenCalled();

  const hongKong=env();
  const allowed=await worker.fetch(request('/','HK','hketa.example',{'cf-ipcountry':'US'}),hongKong,{} as never);
  expect(allowed.status).toBe(200);
  expect(hongKong.ASSETS.fetch).toHaveBeenCalledOnce();
});

it('allows a test country override only on loopback hosts',async()=>{
  const local=env();
  const allowed=await worker.fetch(request('/','US','localhost:8787',{'cf-ipcountry':'HK'}),local,{} as never);
  expect(allowed.status).toBe(200);
  expect(local.ASSETS.fetch).toHaveBeenCalledOnce();

  const publicHost=env();
  const denied=await worker.fetch(request('/','US','hketa.example',{'cf-ipcountry':'HK'}),publicHost,{} as never);
  expect(denied.status).toBe(451);
  expect(publicHost.ASSETS.fetch).not.toHaveBeenCalled();
});

it('routes every asset through the worker so the location check cannot be skipped',()=>{
  const config=readFileSync(new URL('../../../wrangler.jsonc',import.meta.url),'utf8');
  expect(config).toMatch(/"run_worker_first"\s*:\s*true/);
  expect(config).toMatch(/"tag"\s*:\s*"v1"[^}]*"new_sqlite_classes"\s*:\s*\[\s*"RuntimeAmbiguityReportStore"\s*\]/);
  expect(config).toMatch(/"tag"\s*:\s*"v2"[^}]*"deleted_classes"\s*:\s*\[\s*"RuntimeAmbiguityReportStore"\s*\]/);
});
