import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { names, parseNlbStopEta, type RouteEntry, type StopInfo } from "@hkbus/core";
import * as api from "../src/api.js";
import { etaDisplay } from "../src/ui.js";
import { fetchPoleLines, fetchLineAtStop } from "../src/data/lines.js";
import { fetchRouteTimeline } from "../src/data/routes.js";
import { nlbJourneysAt, type StopIndex } from "../src/data/stopIndex.js";

type Journey = StopIndex["nlbByRouteId"] extends Map<number, infer T> ? T : never;
const tuple = (en: string): [string, string, string] => [en, "", ""];
const stop = (stopId: string): StopInfo => ({
  operator: "NLB", stopId, name: names(stopId, null, null), lat: 22.3, lng: 113.9,
});
const journey = (routeId: number, code: string, dir: "O" | "I", from: string, to: string, stops: string[]): Journey => ({
  routeId, code, dir, orig: tuple(from), dest: tuple(to), stops, first: stops[0], last: stops.at(-1),
});
const indexFor = (journeys: Journey[]): StopIndex => {
  const nlbStopRoutes: Record<string, number[]> = {};
  for (const j of journeys) for (const id of new Set(j.stops)) (nlbStopRoutes[id] ??= []).push(j.routeId);
  return {
    generatedAt: "", counts: {}, stops: [], gmbRoutes: [], ctbStopRoutes: {},
    gmbByKey: new Map(), ctbByRoute: new Map(), byKey: new Map(),
    nlbStopRoutes, nlbByRouteId: new Map(journeys.map(j => [j.routeId, j])),
  };
};
const entryFor = (j: Journey): RouteEntry => ({
  operator: "NLB", routeId: j.routeId, code: j.code, direction: j.dir,
  origin: names(j.orig[0], null, null), destination: names(j.dest[0], null, null),
});
const eta = "2026-11-08T19:05:00+08:00";
const payload = (stopId: string, code: string, destination: string, extra: Record<string, unknown> = {}) => ({
  type: "StopETA", version: "1.0", generated_timestamp: "2026-11-08T19:00:00+08:00",
  data: [{co: "NLB", route: code, stop: stopId, dest: destination, eta, departed: 1, noGPS: 0, ...extra}],
});


const native = (extra: Record<string,unknown> = {}) => ({estimatedArrivals:[{
  estimatedArrivalTime:'2026-11-08 19:05:00',departed:1,noGPS:0,routeVariantName:'',generateTime:'2026-11-08 19:00:00',...extra,
}]});
const noNative = {estimatedArrivals:[]};

afterEach(() => vi.restoreAllMocks());

describe("NLB boarding information", () => {
  it("retains downstream in-service arrivals and lists the opposing line even with no prediction", async () => {
    const out = journey(1, "1", "O", "First", "Last", ["A", "X", "B"]);
    const back = journey(2, "1", "I", "Last", "First", ["B", "X", "A"]);
    const get = vi.spyOn(api, "getJson").mockImplementation(async url=>new URL(url).searchParams.get("routeId")==="1"?native():noNative);
    const lines = await fetchPoleLines(stop("X"), indexFor([out, back]));
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0]?.[0]).toContain("action=estimatedArrivals&routeId=1&stopId=X&language=en");
    expect(lines).toHaveLength(2);
    const line = lines.find(row => row.service.direction === "O");
    expect(line?.arrivals[0]?.etaIso).toBe(eta);
    expect(line?.arrivals[0]?.state).toBe("live");
    expect(lines.find(row => row.service.direction === "I")?.arrivals).toHaveLength(0);
  });

  it("displays an in-service GPS bus as a countdown, not-yet-started and no-GPS trips as scheduled clocks", () => {
    const j = journey(1, "1", "O", "First", "Last", ["A", "X", "B"]);
    const journeys = nlbJourneysAt(indexFor([j]), "X");
    const now = Date.parse("2026-11-08T19:00:00+08:00");
    for (const [departed, noGPS, expectedTone] of [[1, 0, "live"], [0, 0, "scheduled"], [1, 1, "scheduled"]] as const) {
      const [bus] = parseNlbStopEta(payload("X", "1", "Last", {departed, noGPS}), "X", journeys, [1]);
      expect(bus).toBeDefined();
      const display = etaDisplay(bus!, now, "en");
      expect(display.tone).toBe(expectedTone);
      expect(display.primary).toBe(expectedTone === "live" ? "5 min" : "19:05");
    }
  });

  it("does not reassign a final arrival to the departure going the other way", async () => {
    const out = journey(44, "N38", "O", "Yat Tung Estate", "Tung Chung Station Bus Terminus", ["A", "X"]);
    const back = journey(45, "N38", "I", "Tung Chung Station Bus Terminus", "Yat Tung Estate", ["X", "A"]);
    const get = vi.spyOn(api, "getJson").mockImplementation(async url=>new URL(url).searchParams.get("routeId")==="44"?native():noNative);
    const lines = await fetchPoleLines(stop("X"), indexFor([out, back]));
    expect(get).toHaveBeenCalledTimes(2);
    expect(lines).toHaveLength(2);
    const incoming = lines.find(line => line.service.direction === "O");
    expect(incoming?.arrivalOnly).toBe(true);
    expect(incoming?.arrivals[0]?.etaIso).toBe(eta);
    const departing = lines.find(line => line.service.direction === "I");
    expect(departing?.arrivals).toHaveLength(0);
    expect(departing?.arrivalOnly).toBe(false);
  });

  it("does not use a no-prediction reply to invent an ETA for either ambiguous bound", async () => {
    const out = journey(1, "1", "O", "First", "Last", ["A", "X", "B"]);
    const back = journey(2, "1", "I", "Last", "First", ["B", "X", "A"]);
    vi.spyOn(api, "getJson").mockResolvedValue(noNative);
    const lines = await fetchPoleLines(stop("X"), indexFor([out, back]));
    expect(lines).toHaveLength(2);
    expect(lines.every(line => line.arrivals.length === 0)).toBe(true);
  });

  it("retains terminal-only NLB rows with no prediction, without changing saved-board fetching", async () => {
    const ending = journey(1, "1", "O", "First", "Last", ["A", "END"]);
    const index = indexFor([ending]);
    const get = vi.spyOn(api, "getJson").mockResolvedValue(noNative);
    const lines = await fetchPoleLines(stop("END"), index);
    expect(get).toHaveBeenCalledTimes(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.arrivalOnly).toBe(true);
    expect(lines[0]?.arrivals).toEqual([]);
    expect(await fetchLineAtStop(stop("END"), index)).toEqual([]);
    expect(get).toHaveBeenCalledTimes(1); // Legacy saved-board terminal handling stays unchanged.
  });

  it("a repeated final stop retains every earlier boarding call, not just the first stop", () => {
    const index = indexFor([journey(1, "1", "O", "First", "Last", ["A", "B", "C", "B"])]);
    expect(nlbJourneysAt(index, "B").get(1)?.endsHere).toBe(false);
    expect(nlbJourneysAt(indexFor([journey(1, "1", "O", "First", "Last", ["A", "B"])]), "B").get(1)?.endsHere).toBe(true);
  });

  it("current 39M keeps Mun Tung boarding but not its separate final drop-off pole", () => {
    const raw = JSON.parse(readFileSync(new URL("../../../data/stops.index.json", import.meta.url), "utf8"));
    const index = indexFor(raw.nlbJourneys);
    expect(nlbJourneysAt(index, "309").get(95)?.endsHere).toBe(false);
    expect(nlbJourneysAt(index, "278").get(95)?.endsHere).toBe(false);
    expect(nlbJourneysAt(index, "79").get(95)?.endsHere).toBe(true);
  });
});

describe("NLB route arrival tracking", () => {
  it("uses the NLB endpoint and includes final arrivals instead of calling the minibus API", async () => {
    const out = journey(1, "1", "O", "First", "Last", ["A", "X", "B"]);
    const back = journey(2, "1", "I", "Last", "First", ["B", "X", "A"]);
    const get = vi.spyOn(api, "getJson").mockImplementation(async url => {
      expect(url).toContain('action=estimatedArrivals&routeId=1&stopId=');
      return native();
    });
    const rows = ["A", "X", "B"].map((id, i) => ({stop: stop(id), seq: i + 1, distanceM: 0}));
    const result = await fetchRouteTimeline(entryFor(out), rows, indexFor([out, back]));
    expect(get).toHaveBeenCalledTimes(3);
    expect([...result.byCall.keys()]).toEqual(["NLB:A:1", "NLB:X:2", "NLB:B:3"]);
    expect([...result.byCall.values()]).toEqual([[Date.parse(eta)], [Date.parse(eta)], [Date.parse(eta)]]);
  });

  it("queries a repeated loop pole once without dropping its separate route calls", async () => {
    const loop = journey(71, "34S", "O", "First", "Far End (Circular)", ["A", "X", "A"]);
    const get = vi.spyOn(api, "getJson").mockResolvedValue(native());
    const rows = ["A", "X", "A"].map((id, i) => ({stop: stop(id), seq: i + 1, distanceM: 0}));
    const result = await fetchRouteTimeline(entryFor(loop), rows, indexFor([loop]));
    expect(get).toHaveBeenCalledTimes(2);
    expect(result.byCall.has("NLB:A:1")).toBe(false);
    expect(result.byCall.has("NLB:A:3")).toBe(false);
    expect(result.byCall.get("NLB:X:2")).toEqual([Date.parse(eta)]);
    expect(rows).toHaveLength(3);
  });

  it("uses the selected native journey's own call order at a shared stop", async () => {
    const ordinary = journey(1, "1", "O", "First", "Last", ["A", "X", "B"]);
    const special = {...journey(2, "1", "O", "First", "Last", ["A", "Y", "X", "B"]), variant: 1};
    const get=vi.spyOn(api, "getJson").mockImplementation(async url => {
      expect(new URL(url).searchParams.get('routeId')).toBe('2');
      return native({routeVariantName:'Via: Somewhere'});
    });
    const rows = [{stop:stop('Y'),seq:2,distanceM:0},{stop:stop('X'),seq:3,distanceM:0}];
    const result = await fetchRouteTimeline(entryFor(special), rows, indexFor([ordinary, special]));
    expect(result.byCall.get("NLB:X:3")).toEqual([Date.parse(eta)]);
    expect(result.byCall.get("NLB:Y:2")).toEqual([Date.parse(eta)]);
    expect(result.byCall.has("NLB:X:2")).toBe(false);
    expect(get).toHaveBeenCalledTimes(2);
  });
});

it('queries the selected NLB routeId instead of using a shared batch representative',async()=>{
  const ordinary=journey(1,'11','I','Tai O','Tung Chung',['A','X','Z']);
  const short=journey(2,'11','I','Shui Hau','Tung Chung',['B','X','Z']);
  vi.spyOn(api,'getJson').mockImplementation(async url=>{expect(new URL(url).searchParams.get('routeId')).toBe('2');return native();});
  const result=await fetchRouteTimeline(entryFor(short),[{seq:2,distanceM:0,stop:stop('X')}],indexFor([ordinary,short]));
  expect(result.byCall.get('NLB:X:2')).toEqual([Date.parse(eta)]);
});

it('native requests determine shared-pole NLB patterns instead of assigning one batch ETA to every routeId',async()=>{
 const baseline=journey(14,'11','I','Tai O','Tung Chung',['A','X','Z']);
 const short={...journey(18,'11','I','Shui Hau','Tung Chung',['B','X','Z']),variant:1};
 const get=vi.spyOn(api,'getJson').mockImplementation(async url=>{
  expect(url).not.toContain('/batch/');
  return new URL(url).searchParams.get('routeId')==='14'?native():noNative;
 });
 const lines=await fetchPoleLines(stop('X'),indexFor([baseline,short]));
 const arrivals=lines.flatMap(line=>line.arrivals);
 expect(arrivals).toHaveLength(1);
 expect(arrivals[0]!.service).toMatchObject({kind:'nlb',routeId:14});
 expect(arrivals[0]!.journeyAmbiguous).not.toBe(true);
 expect(get).toHaveBeenCalledTimes(2);
});

it('Following never mixes named NLB workings, including blank basic workings, at one native routeId',async()=>{
 const j=journey(14,'11','I','Tai O','Tung Chung',['A','X','Z']);
 vi.spyOn(api,'getJson').mockResolvedValue({estimatedArrivals:[
  ...native({routeVariantName:'Via: Hospital'}).estimatedArrivals,
  ...native({estimatedArrivalTime:'2026-11-08 19:15:00',routeVariantName:'Via: Prison'}).estimatedArrivals,
  ...native({estimatedArrivalTime:'2026-11-08 19:25:00'}).estimatedArrivals,
 ]});
 const rows=[{stop:stop('X'),seq:2,distanceM:0}];
 expect((await fetchRouteTimeline(entryFor(j),rows,indexFor([j]),undefined,'Via: Hospital')).byCall.get('NLB:X:2')).toEqual([Date.parse(eta)]);
 expect((await fetchRouteTimeline(entryFor(j),rows,indexFor([j]),undefined,null)).byCall.get('NLB:X:2')).toEqual([Date.parse('2026-11-08T19:25:00+08:00')]);
});

it('one failed native journey does not erase healthy NLB predictions or assign them to the failed route',async()=>{
 const a=journey(14,'11','I','A','Z',['A','X','Z']);
 const b=journey(18,'11','I','B','Z',['B','X','Z']);
 vi.spyOn(api,'getJson').mockImplementation(async url=>{
  if(new URL(url).searchParams.get('routeId')==='18')throw new Error('Unavailable');
  return native();
 });
 const arrivals=(await fetchPoleLines(stop('X'),indexFor([a,b]))).flatMap(l=>l.arrivals);
 expect(arrivals).toHaveLength(1);
 expect(arrivals[0]!.service).toMatchObject({routeId:14});
});

it('saved NLB feeds retry partial native failures instead of presenting a failed route as an empty success',async()=>{
 const {fetchSavedFeed,SavedPartialError}=await import('../src/data/savedLines.js');
 const a=journey(14,'11','I','A','Z',['A','X','Z']);
 const b=journey(18,'11','I','B','Z',['B','X','Z']);
 vi.spyOn(api,'getJson').mockImplementation(async url=>{
  if(new URL(url).searchParams.get('routeId')==='18')return {};
  return native();
 });
 try{
  await fetchSavedFeed(stop('X'),indexFor([a,b]),new AbortController().signal);
  throw new Error('Expected partial feed error');
 }catch(error){
  expect(error).toBeInstanceOf(SavedPartialError);
  const partial=error as InstanceType<typeof SavedPartialError>;
  expect(partial.data.failedRoutes).toEqual(['18']);
  expect(partial.data.lines.flatMap(l=>l.arrivals)).toHaveLength(1);
 }
});

it('bounds native NLB fan-out at six while querying every published journey at the exact pole',async()=>{
 const journeys=Array.from({length:17},(_,i)=>journey(100+i,String(i+1),'O','A','Z',['A','X','Z']));
 let active=0,maximum=0;
 const get=vi.spyOn(api,'getJson').mockImplementation(async url=>{
  expect(new URL(url).searchParams.get('stopId')).toBe('X');
  active++;maximum=Math.max(maximum,active);
  await new Promise(resolve=>setTimeout(resolve,1));active--;
  return noNative;
 });
 await fetchPoleLines(stop('X'),indexFor(journeys));
 expect(get).toHaveBeenCalledTimes(17);expect(maximum).toBe(6);
});
