import {afterEach,describe,expect,it,vi} from 'vitest';
import type {Arrival, DepartureResolution, RouteEntry} from '@hkbus/core';
import {reportRuntimeAmbiguity} from '../src/data/ambiguityReports.js';

const names = {en:'Central',tc:'中環',sc:null};
const first:RouteEntry = {operator:'CTB',code:'R99',direction:'O',origin:names,destination:names,variant:1};
const second:RouteEntry = {operator:'CTB',code:'R99',direction:'O',origin:names,destination:names,variant:2};
const resolution:DepartureResolution = {
  status:'ambiguous',candidates:[first,second],siblings:[first,second],entry:null,arrivalOnly:false,
};
const departure = (overrides:Partial<Arrival>={}):Arrival => ({
  service:{kind:'ctb',operator:'CTB',route:'R99',direction:'O'},
  stop:{operator:'CTB',stopId:'TEST-STOP-DO-NOT-SEND'},
  etaSeq:1,etaIso:'2026-11-01T08:30:00+08:00',
  destination:names,remark:null,state:'live',seq:4,dataTimestamp:'2026-11-01T08:25:00+08:00',
  resolution,
  ...overrides,
});

afterEach(()=>vi.unstubAllGlobals());

describe('runtime ambiguity report client',()=>{
  it('sends one exact minimal payload and omits cookies and referrer',()=>{
    vi.stubGlobal('document',{
      querySelector:()=>({src:'https://hketa.example/assets/index-clientTest123.js'}),
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(null,{status:202}));
    vi.stubGlobal('fetch',fetchMock);

    const arrival = departure();
    reportRuntimeAmbiguity(arrival);
    reportRuntimeAmbiguity(arrival);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url,init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/ambiguity-report');
    expect(init).toMatchObject({
      method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',keepalive:true,
    });
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual([
      'appVersion','candidatePatternKeys','direction','feedVersion','operator','resolutionEvidence','route',
    ]);
    expect(body).toMatchObject({
      operator:'CTB',route:'R99',direction:'O',
      candidatePatternKeys:['CTB:R99:O::::1','CTB:R99:O::::2'],
      resolutionEvidence:{source:'native',basis:'multiple-native-patterns-fit'},
      appVersion:'clientTest123',
    });
    expect(JSON.stringify(body)).not.toContain('TEST-STOP-DO-NOT-SEND');
    expect(JSON.stringify(body)).not.toContain('08:30:00');
    expect(JSON.stringify(body)).not.toContain('08:25:00');
  });

  it('does not submit a no-time row or a departure with no remaining ambiguity',()=>{
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch',fetchMock);
    reportRuntimeAmbiguity(departure({etaIso:null,state:'no-signal'}));
    reportRuntimeAmbiguity(departure({etaIso:'not-a-time'}));
    reportRuntimeAmbiguity(departure({resolution:{...resolution,status:'resolved',entry:first}}));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
