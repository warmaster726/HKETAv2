import {haversineMeters, headingDifference} from './geo.js';
import {jointPartnerBound, isJointRoute} from './joint.js';
import type {Operator, StopInfo, ServiceRef} from './types.js';

/** Canonical joint identity; independent operator bound letters must never be compared raw. */
export function jointBoardingKey(service: Pick<ServiceRef,'operator'|'kind'> & {route?:string;direction?:'O'|'I'}): string | null {
  const {operator,route,direction}=service;
  if (!route || !direction || !['KMB','LWB','CTB'].includes(operator) || !isJointRoute(route)) return null;
  if (operator!=='CTB') return `${route}:${direction}`;
  const partner=jointPartnerBound(route,operator,direction);
  if (!partner || jointPartnerBound(route,'KMB',partner)!==direction) return null;
  return `${route}:${partner}`;
}

export interface PoleJourney {operator:Operator;code:string;direction:'O'|'I';stops:readonly string[]}

/** Build-time evidence only; no route API calls are needed when searching or opening a stop. */
export function buildPoleEvidence(stops: readonly StopInfo[], journeys: readonly PoleJourney[]): Map<string,NonNullable<StopInfo['pole']>> {
  const byKey=new Map(stops.map(stop=>[`${stop.operator}:${stop.stopId}`,stop]));
  const through=new Set<string>();
  const headings=new Map<string,number[]>(), ends=new Map<string,Set<string>>(), joint=new Map<string,Set<string>>();
  const bearing=(a:StopInfo,b:StopInfo) => {
    const rad=Math.PI/180, delta=(b.lng-a.lng)*rad;
    const y=Math.sin(delta)*Math.cos(b.lat*rad);
    const x=Math.cos(a.lat*rad)*Math.sin(b.lat*rad)-Math.sin(a.lat*rad)*Math.cos(b.lat*rad)*Math.cos(delta);
    return (Math.atan2(y,x)/rad+360)%360;
  };
  for (const journey of journeys) {
    const list=journey.stops.map(id=>byKey.get(`${journey.operator}:${id}`));
    const jointKey=jointBoardingKey({operator:journey.operator,kind:journey.operator==='CTB'?'ctb':'kmb',route:journey.code,direction:journey.direction});
    for (let i=0;i<list.length;i++) {
      const stop=list[i]; if (!stop) continue;
      const key=`${stop.operator}:${stop.stopId}`;
      if (jointKey && i<list.length-1) {if(!joint.has(key))joint.set(key,new Set());joint.get(key)!.add(jointKey);}
      if (i===0 || i===list.length-1) {if(!ends.has(key))ends.set(key,new Set());ends.get(key)!.add(journey.code);continue;}
      through.add(key);
      const previous=list.slice(0,i).reverse().find(p=>p && haversineMeters(p,stop)>=45);
      const next=list.slice(i+1).find(p=>p && haversineMeters(p,stop)>=45);
      if (!previous || !next) continue;
      // U-turns or sharp bends at the stop cannot establish which roadside it boards from.
      const into=bearing(previous,stop),out=bearing(stop,next);
      if (headingDifference(into,out)>70) continue;
      const mid=(into+(((out-into+540)%360)-180)/2+360)%360;
      if(!headings.has(key))headings.set(key,[]);headings.get(key)!.push(mid);
    }
  }
  const evidence=new Map<string,NonNullable<StopInfo['pole']>>();
  for(const stop of stops) {
    const key=`${stop.operator}:${stop.stopId}`,angles=headings.get(key)??[];
    const radians=angles.map(a=>a*Math.PI/180);
    const mean=(Math.atan2(radians.reduce((n,a)=>n+Math.sin(a),0),radians.reduce((n,a)=>n+Math.cos(a),0))*180/Math.PI+360)%360;
    const heading=angles.length && angles.every(a=>headingDifference(a,mean)<=35) ? Math.round(mean)%360 : undefined;
    const endCount=ends.get(key)?.size??0;
    const terminal=(endCount>=2 && !through.has(key)) || (endCount>0 && /terminus|terminal|interchange|總站|总站/i.test(stop.name.en+' '+stop.name.tc));
    const keys=[...(joint.get(key)??[])].sort();
    const pole={...(stop.pole?.sharedPoleId?{sharedPoleId:stop.pole.sharedPoleId}:{}),...(heading!==undefined?{heading}:{}),...(terminal?{terminal:true}:{}),...(keys.length?{joint:keys}:{})};
    if(Object.keys(pole).length)evidence.set(key,pole);
  }
  return evidence;
}
