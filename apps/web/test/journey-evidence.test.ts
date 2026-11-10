import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {expandRouteRow,parseKmbStopEta,parseCtbStopEta,parseGmbStopEta,parseNlbStopEta,
  patternSeqIndex,resolveDeparture,arrivalServiceTypes,type Arrival,type RawRouteRow} from '@hkbus/core';
import {buildLines,dropCopies,onePerTime} from '@hkbus/domain';
import {markArrivalOnly,scopedStopLines} from '../src/data/lines.js';
import {entryForDeparture,departurePredictionWindow} from '../src/data/departure.js';
import {savedLineState} from '../src/data/savedLines.js';
import {gmbResolver,nlbJourneysAt,type StopIndex} from '../src/data/stopIndex.js';
import {lineMarks} from '../src/lineLabels.js';
import {StopLineRow} from '../src/views/StopDetailView.js';
import {LanguageProvider} from '../src/i18n.js';
const read=(path:string)=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const routes=read('../../../data/routes.index.json').routes.map((r:RawRouteRow)=>expandRouteRow(r));
const rawIndex=read('../../../data/stops.index.json');
const index={...rawIndex,gmbByKey:new Map(rawIndex.gmbRoutes.map((r:any)=>[`${r.routeId}:${r.routeSeq}`,r])),nlbByRouteId:new Map(rawIndex.nlbJourneys.map((r:any)=>[r.routeId,r]))} as StopIndex;
const samples=read('../../../packages/core/test/fixtures/journey-evidence.json').samples;
const sample=(name:string)=>samples.find((s:{case:string})=>s.case===name).payload;
const kmb=(name:string,id:string)=>parseKmbStopEta(sample(name),id);
const ctb=(name:string,id:string,code:string)=>parseCtbStopEta(sample(name),id,code);
function board(arrivals:Arrival[]){const stop=arrivals[0]!.stop;return scopedStopLines([{pole:stop,own:true,jointKeys:[]}],[buildLines({departures:arrivals})],undefined,routes);}

describe('official-response journey and call evidence',()=>{
  it('80 reconciles copied times without promoting the representative into a known ordinary bus',()=>{
    const parsed=kmb('KMB80 copied','17F010FBF594E572');const lines=board(parsed);const bus=lines[0]!.arrivals[0]!;
    expect(lines[0]!.arrivals).toHaveLength(3);
    expect(bus.alternatives).toHaveLength(2);expect(bus.journeyAmbiguous).toBe(true);
    expect(resolveDeparture(bus,routes).candidates.map(r=>r.serviceType).sort()).toEqual([1,2]);
    expect(arrivalServiceTypes(lines[0]!.arrivals)).toEqual([1,2]);
    expect(lineMarks(lines[0]!).departures[0]).toEqual([{reason:'pattern',text:'Journey pattern unconfirmed',special:false}]);
    expect(entryForDeparture(bus,routes,null)).toBeNull();
    expect(dropCopies(lines[0]!.arrivals)).toEqual(lines[0]!.arrivals);
  });
  it('84M preserves different destinations instead of dropping the ordinary return under circular type 2',()=>{
    const lines=board(kmb('KMB84M Lok Fu','8569ED53DDB3A570'));
    expect(lines).toHaveLength(2);
    expect(lines.flatMap(l=>l.arrivals).some(a=>a.service.kind==='kmb'&&a.service.serviceType===3)).toBe(true);
    const ordinary=lines.find(l=>l.service.kind==='kmb'&&l.service.serviceType===3)!;
    expect(ordinary.destination?.en).toBe('CHEVALIER GARDEN');
    expect(lineMarks(ordinary).departures.flat().some(m=>m.special)).toBe(true);
  });
  it('84M distinguishes the starting and final calls, even when the terminal ID repeats',()=>{
    const lines=board(kmb('KMB84M repeated','36D7B643B6B5680A'));
    const buses=lines.flatMap(l=>l.arrivals);
    expect(buses.filter(a=>a.seq===42).every(a=>a.arrivalOnly)).toBe(true);
    expect(buses.filter(a=>a.seq===1).every(a=>!a.arrivalOnly)).toBe(true);
    expect(buses.filter(a=>a.seq===42).length).toBeGreaterThan(0);
    expect(onePerTime(buses).filter(a=>a.seq===42)).toHaveLength(buses.filter(a=>a.seq===42).length);
  });
  it('969 uses published sequence to select the same native journey for labels and following',()=>{
    const parsed=ctb('CTB969 shared','001992','969');const bus=parsed[0]!;
    expect(resolveDeparture(bus,routes).entry?.variant).toBeUndefined();
    expect(resolveDeparture(bus,routes).status).toBe('resolved');
    for(const [seq,variant]of [[4,1],[16,2]] as const){
      const test={...bus,seq}; // Controlled counterfactual using published catalogue call positions.
      expect(resolveDeparture(test,routes).entry?.variant).toBe(variant);
      expect(entryForDeparture(test,routes,null)?.variant).toBe(variant);
    }
  });
  it('12A resolves the final occurrence at call 12, while its shared starting call stays ambiguous',()=>{
    const parsed=ctb('CTB12A repeated','001157','12A');const lines=board(parsed);
    const final=lines.flatMap(l=>l.arrivals).find(a=>a.seq===12)!;
    expect(final.arrivalOnly).toBe(true);expect(final.resolution?.entry?.variant).toBe(2);
    expect(patternSeqIndex(routes)({operator:'CTB',route:'12A',direction:'O'},'001157',12)?.entry.variant).toBe(2);
    expect(entryForDeparture(final,routes,null)?.variant).toBe(2);
    expect(resolveDeparture(parsed.find(a=>a.seq===1)!,routes).status).toBe('ambiguous');
  });
  it('103 equal timestamps do not collapse consecutive poles or cross the selected-call window',()=>{
    const a=ctb('CTB103 call1','001115','103').filter(a=>a.service.kind==='ctb'&&a.service.direction==='O');
    const b=ctb('CTB103 call2','001111','103');
    expect(a.map(a=>a.etaIso)).toEqual(b.map(a=>a.etaIso));expect(onePerTime([...a,...b])).toHaveLength(6);
    expect(departurePredictionWindow(a[0]!,[{...a[0]!,etaIso:'2026-11-10T10:40:00+08:00'},...b]))
      .toEqual([Date.parse('2026-11-10T10:40:00+08:00')]);
  });
  it('NLB11 retains all same-destination journeys without asserting that baseline routeId 14 is the actual bus',()=>{
    const journeys=nlbJourneysAt(index,'240');
    const parsed=parseNlbStopEta(sample('NLB11 shared'),'240',journeys,[...journeys.keys()],{includeArrivalOnly:true});
    const bus=parsed.find(a=>a.etaIso)!;const result=resolveDeparture(bus,routes);
    expect(result.status).toBe('ambiguous');expect(result.candidates.map(c=>c.routeId).sort()).toEqual([14,17,18]);
    expect(bus.state).toBe('scheduled');expect(entryForDeparture(bus,routes,null)).toBeNull();
    expect(parsed.every(a=>a.remark===null)).toBe(true);
  });
  it('GMB621 retains separate intermediate visits to the hospital and separate prediction windows',()=>{
    const parsed=parseGmbStopEta(sample('GMB621 repeated hospital'),'20007365',gmbResolver(index)).filter(a=>a.service.kind==='gmb'&&a.service.routeId===2009774);
    const lines=board(parsed);const buses=lines.flatMap(l=>l.arrivals);
    expect(new Set(buses.map(a=>a.seq))).toEqual(new Set([12,22]));expect(onePerTime(buses)).toHaveLength(6);
    const first=buses.find(a=>a.seq===12)!;
    expect(departurePredictionWindow(first,buses)).toEqual(parsed.filter(a=>a.seq===12).map(a=>Date.parse(a.etaIso!)).sort((a,b)=>a-b));
  });
  it('GMB69 marks call43 as arrival-only without marking call1 at the same terminal',()=>{
    const parsed=parseGmbStopEta(sample('GMB69 repeated terminal'),'20003337',gmbResolver(index));const buses=board(parsed).flatMap(l=>l.arrivals);
    expect(buses.find(a=>a.seq===43)?.arrivalOnly).toBe(true);expect(buses.find(a=>a.seq===1)?.arrivalOnly).toBe(false);
  });
  it('GMB54 keeps a named busy-hour native journey distinct from the enabled but empty normal journey',()=>{
    const parsed=parseGmbStopEta(sample('GMB54 terminal'),'20000284',gmbResolver(index));
    expect(parsed.filter(a=>a.service.kind==='gmb'&&a.service.routeId===2003636).some(a=>a.etaIso)).toBe(true);
    expect(parsed.filter(a=>a.service.kind==='gmb'&&a.service.routeId===2003637).some(a=>a.state==='no-signal')).toBe(true);
    expect(board(parsed)).toHaveLength(2);
  });
  it('107 does not turn an untimed KMB Cycle remark into a partner prediction',()=>{
    const buses=ctb('CTB107 shared','002347','107');
    const cycle=buses.find(a=>a.remark?.en==='KMB Cycle')!;expect(cycle.etaIso).toBe('');
    expect(cycle.service.operator).toBe('CTB');expect(buses.filter(a=>a.etaIso)).toHaveLength(2);
  });
  it('a saved copied-pattern entry can find its candidate-aware combined row without slicing the feed',()=>{
    const line=board(kmb('KMB80 copied','17F010FBF594E572'))[0]!;
    const copy=line.arrivals[0]!.alternatives!.find(a=>a.service.kind==='kmb'&&a.service.serviceType===2)!;
    const pin={id:'fixture',service:copy.service,stop:copy.stop,destination:copy.destination,stopName:copy.destination,createdAt:'2026-11-01'};
    const state=savedLineState(pin,{data:{lines:[line],failedRoutes:[]},isPending:false,isError:false,failureReason:null,error:null},true);
    expect(state.line).toBe(line);expect(state.line!.arrivals).toHaveLength(3);
    expect(state.line!.arrivals[0]!.alternatives).toHaveLength(2);
  });
  it('renders uncertainty and final-call labels in the actual stop row without claiming a special bus',()=>{
    const line=board(kmb('KMB80 copied','17F010FBF594E572'))[0]!;
    const html=renderToStaticMarkup(createElement(LanguageProvider,null,createElement(StopLineRow,{line,stopOperator:'KMB',now:Date.parse(sample('KMB80 copied').generated_timestamp),expanded:true,pinned:false,alternate:null,patternAt:patternSeqIndex(routes),onToggle:()=>{},onPin:()=>{},onTraceDeparture:()=>{}})));
    expect(html).toContain('Journey pattern unconfirmed');expect(html).toContain('Choose a possible pattern to follow');
    expect(lineMarks(line).departures.flat().some(mark=>mark.special)).toBe(false);
    expect(html).not.toContain('Follow this departure down the route');
    const circular=board(kmb('KMB84M repeated','36D7B643B6B5680A')).find(l=>l.arrivals.some(a=>a.seq===42))!;
    const finalHtml=renderToStaticMarkup(createElement(LanguageProvider,null,createElement(StopLineRow,{line:circular,stopOperator:'KMB',now:Date.parse(sample('KMB84M repeated').generated_timestamp),expanded:true,pinned:false,alternate:null,patternAt:patternSeqIndex(routes),onToggle:()=>{},onPin:()=>{},onTraceDeparture:()=>{}})));
    expect(finalHtml).toContain('Arrival Only');
  });
});

describe('cross-destination advertisement uncertainty',()=>{
  it('84M retains all three destinations, linking starts and finals independently without choosing an actual pattern',()=>{
    const parsed=kmb('KMB84M repeated','36D7B643B6B5680A');
    const lines=board(parsed);const arrivals=lines.flatMap(line=>line.arrivals);
    expect(lines).toHaveLength(3);expect(arrivals).toHaveLength(parsed.length);
    expect(arrivals.every(a=>a.advertisementOverlap)).toBe(true);
    for(const a of arrivals){
      expect(a.resolution?.status).toBe('ambiguous');expect(entryForDeparture(a,routes,null)).toBeNull();
      expect(a.resolution?.evidence).toBe('possible-overlap');
      expect(a.alternatives?.map(o=>o.seq).sort((a,b)=>a!-b!)).toEqual(a.seq===1?[1,1]:[18,42]);
      expect(a.arrivalOnly).toBe(a.seq!==1);
      expect(a.resolution?.candidates.map(e=>e.serviceType).sort()).toEqual(a.seq===1?[1,2]:[2,3]);
    }
    const returns=lines.find(l=>l.destination?.en==='CHEVALIER GARDEN')!;
    expect(lineMarks(returns,{catalogue:routes}).departures.every(marks=>marks.some(m=>m.special))).toBe(true);
    expect(lineMarks(returns,{catalogue:routes}).departures.flat().some(m=>m.text==='Possible shared ETA')).toBe(true);
    expect(markArrivalOnly(lines,undefined,routes)).toEqual(lines);
  });
  it('the saved destination is resolved from the full native feed, not a pre-sliced row',()=>{
    const parsed=kmb('KMB84M repeated','36D7B643B6B5680A');const native=parsed.find(a=>a.service.kind==='kmb'&&a.service.serviceType===3)!;
    const pin={id:'return',service:native.service,stop:native.stop,destination:native.destination,stopName:native.destination,createdAt:'2026-11-01'};
    const state=savedLineState(pin,{data:{lines:buildLines({departures:parsed}),failedRoutes:[]},isPending:false,isError:false,failureReason:null,error:null},true,false,routes);
    expect(state.line?.destination?.en).toBe('CHEVALIER GARDEN');
    expect(state.line?.arrivals.every(a=>a.resolution?.status==='ambiguous'&&a.advertisementOverlap)).toBe(true);
    expect(state.line?.arrivals.every(a=>a.arrivalOnly)).toBe(true);
    const legacy=savedLineState({...pin,destination:null},{data:{lines:board(parsed),failedRoutes:[]},isPending:false,isError:false,failureReason:null,error:null},true,false,routes);
    expect(legacy.line?.destination?.en).toBe('CHEVALIER GARDEN');
  });
  it('Lok Fu through/start roles remain separate even when the predictions coincide',()=>{
    const lines=board(kmb('KMB84M Lok Fu','8569ED53DDB3A570'));
    expect(lines).toHaveLength(2);expect(lines.flatMap(l=>l.arrivals).every(a=>!a.advertisementOverlap)).toBe(true);
    expect(new Set(lines.flatMap(l=>l.arrivals).map(a=>a.seq))).toEqual(new Set([1,19]));
  });
});
