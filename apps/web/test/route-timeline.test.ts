import { PartialArrivalError } from '../src/data/arrivalQuery.js';
import {afterEach,expect,it,vi} from 'vitest';
import type {Operator,RouteEntry,StopInfo} from '@hkbus/core';
import * as api from '../src/api.js';
import {fetchRouteTimeline} from '../src/data/routes.js';
import type {StopIndex} from '../src/data/stopIndex.js';

const iso = (minute: string) => `2026-11-01T20:${minute}:00+08:00`;
const envelope = (data: unknown[]) => ({type:'ETA',version:'2.0',generated_timestamp:iso('00'),data});
const row = (operator: Operator, stopId: string, seq: number) => ({
  seq,distanceM:0,stop:{operator,stopId,name:{en:stopId,tc:'',sc:null},lat:22.3,lng:114.17} as StopInfo,
});
const entry = (operator: Operator): RouteEntry => ({operator,code:'1',direction:'O',serviceType:1,
  origin:{en:'A',tc:'',sc:null},destination:{en:'B',tc:'',sc:null}});
const index = {gmbByKey:new Map()} as StopIndex;
afterEach(() => vi.restoreAllMocks());

it('keeps KMB predictions separate for two calls at the same native pole', async () => {
  const get = vi.spyOn(api,'getJson').mockResolvedValue(envelope([
    {co:'KMB',route:'1',dir:'O',service_type:1,seq:1,eta:iso('01')},
    {co:'KMB',route:'1',dir:'O',service_type:1,seq:3,eta:iso('11')},
    {co:'KMB',route:'1',dir:'I',service_type:1,seq:1,eta:iso('30')},
    {co:'KMB',route:'1',dir:'O',service_type:2,seq:1,eta:iso('40')},
  ]));
  const result = await fetchRouteTimeline(entry('KMB'),[row('KMB','loop',1),row('KMB','loop',3)],index);
  expect(get).toHaveBeenCalledTimes(1);
  expect(result.byCall.get('KMB:loop:1')).toEqual([Date.parse(iso('01'))]);
  expect(result.byCall.get('KMB:loop:3')).toEqual([Date.parse(iso('11'))]);
});

it('queries a repeated Citybus pole once and uses its published visit sequence', async () => {
  const get = vi.spyOn(api,'getJson').mockResolvedValue(envelope([
    {co:'CTB',route:'1',dir:'O',stop:'loop',seq:1,eta:iso('01')},
    {co:'CTB',route:'1',dir:'O',stop:'loop',seq:3,eta:iso('11')},
    {co:'CTB',route:'1',dir:'I',stop:'loop',seq:1,eta:iso('30')},
    {co:'CTB',route:'1',dir:'O',stop:'wrong',seq:1,eta:iso('40')},
  ]));
  const result = await fetchRouteTimeline(entry('CTB'),[row('CTB','loop',1),row('CTB','loop',3)],index);
  expect(get).toHaveBeenCalledTimes(1);
  expect(result.byCall.get('CTB:loop:1')).toEqual([Date.parse(iso('01'))]);
  expect(result.byCall.get('CTB:loop:3')).toEqual([Date.parse(iso('11'))]);
});

it('does not copy an unnumbered Citybus prediction to both laps', async () => {
  vi.spyOn(api,'getJson').mockResolvedValue(envelope([{co:'CTB',route:'1',dir:'O',eta:iso('05')}]));
  expect((await fetchRouteTimeline(entry('CTB'),[row('CTB','loop',1),row('CTB','loop',3)],index)).byCall.size).toBe(0);
});

it('still resolves a sole Citybus call by native stop when ETA and stop-list numbering differ', async () => {
  vi.spyOn(api,'getJson').mockResolvedValue(envelope([{co:'CTB',route:'1',dir:'O',seq:1,eta:iso('05')}]));
  expect((await fetchRouteTimeline(entry('CTB'),[row('CTB','only',2)],index)).byCall.get('CTB:only:2'))
    .toEqual([Date.parse(iso('05'))]);
});

it('keeps minibus routeId, routeSeq and repeated-call stop_seq distinct', async () => {
  vi.spyOn(api,'getJson').mockResolvedValue(envelope([
    {route_id:7,route_seq:2,stop_seq:1,eta:[{eta_seq:1,timestamp:iso('01')}]},
    {route_id:7,route_seq:2,stop_seq:3,eta:[{eta_seq:1,timestamp:iso('11')}]},
    {route_id:7,route_seq:1,stop_seq:1,eta:[{eta_seq:1,timestamp:iso('30')}]},
    {route_id:8,route_seq:2,stop_seq:1,eta:[{eta_seq:1,timestamp:iso('40')}]},
  ]));
  const result=await fetchRouteTimeline({...entry('GMB'),routeId:7,routeSeq:2},[row('GMB','loop',1),row('GMB','loop',3)],index);
  expect(result.byCall.get('GMB:loop:1')).toEqual([Date.parse(iso('01'))]);
  expect(result.byCall.get('GMB:loop:3')).toEqual([Date.parse(iso('11'))]);
});

it('keeps reachable predictions when an independent pole request fails', async () => {
  vi.spyOn(api,'getJson').mockImplementation(async url => {
    if(url.includes('stop=bad')) throw new Error('Unreachable');
    return envelope([{co:'CTB',route:'1',dir:'O',seq:1,eta:iso('05')}]);
  });
  const error=await fetchRouteTimeline(entry('CTB'),[row('CTB','bad',1),row('CTB','good',2)],index).catch(error=>error);
  expect(error).toBeInstanceOf(PartialArrivalError);
  expect(error.failures).toEqual(['CTB:bad']);
  const result=error.data;
  expect(result.byCall.has('CTB:bad:1')).toBe(false);
  expect(result.byCall.get('CTB:good:2')).toEqual([Date.parse(iso('05'))]);
});
