import {readFileSync,writeFileSync} from 'node:fs';
import {buildPoleEvidence,type PoleJourney,type StopInfo,type Operator} from '../packages/core/src/index.js';
const path=new URL('../data/stops.index.json',import.meta.url);
const raw=JSON.parse(readFileSync(path,'utf8'));
const fares=JSON.parse(readFileSync(new URL('../data/fare-stops.json',import.meta.url),'utf8'));
const variants=JSON.parse(readFileSync(new URL('../data/ctb-variants.json',import.meta.url),'utf8'));
const stops:StopInfo[]=raw.stops.map((s:any)=>({operator:s.o,stopId:s.id,name:{en:s.n[0],tc:s.n[1],sc:s.n[2]},lat:s.lat,lng:s.lng,pole:s.p}));
const journeys:PoleJourney[]=[];
for(const operator of ['KMB','CTB'] as Operator[]) {
  for(const [key,value] of Object.entries(fares[operator.toLowerCase()]??{})) {
    const [code,direction]=key.split('|');
    const ids=(value as {ids:string[]}).ids;
    if(code && (direction==='O'||direction==='I') && ids?.length)journeys.push({operator,code,direction,stops:ids});
  }
}
for(const [code,rows] of Object.entries(variants.numbers))for(const row of rows as any[]) {
  if(row.dir==='O'||row.dir==='I')journeys.push({operator:'CTB',code,direction:row.dir,stops:row.stops.map((s:any)=>s[0])});
}
for(const row of raw.nlbJourneys??[])journeys.push({operator:'NLB',code:row.code,direction:row.dir,stops:row.stops});
const evidence=buildPoleEvidence(stops,journeys);
for(const stop of raw.stops) {
  const pole=evidence.get(`${stop.o}:${stop.id}`);
  if(pole)stop.p=pole;else delete stop.p;
}
writeFileSync(path,JSON.stringify(raw));
console.log(`Pole evidence: ${evidence.size} stops, ${[...evidence.values()].filter(p=>p.heading!==undefined).length} unambiguous headings; no physical shared-pole IDs invented`);
