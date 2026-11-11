import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {expandRouteRow, evaluateGtfsSchedule, resolveDeparture, type Arrival, type GtfsPatternSchedule, type RawRouteRow} from '../src/index.js';

const raw = JSON.parse(readFileSync(new URL('../../../data/routes.index.json', import.meta.url), 'utf8')) as {routes: RawRouteRow[]};
const catalogue = raw.routes.map(expandRouteRow);
const type1 = catalogue.find(row => row.operator === 'KMB' && row.code === '84M' && row.serviceType === 1)!;
const type2 = catalogue.find(row => row.operator === 'KMB' && row.code === '84M' && row.serviceType === 2)!;
const type3 = catalogue.find(row => row.operator === 'KMB' && row.code === '84M' && row.serviceType === 3)!;
const names = (en: string) => ({en, tc: en, sc: null});

function bus(serviceType: number, etaIso: string, seq = 1): Arrival {
  return {
    service: {kind: 'kmb', operator: 'KMB', route: '84M', direction: 'O', serviceType},
    stop: {operator: 'KMB', stopId: '36D7B643B6B5680A'},
    etaSeq: 1,
    etaIso,
    destination: names(serviceType === 2 ? 'LOK FU, KWONG YUEN & CHEVALIER GARDEN' : 'LOK FU'),
    remark: null,
    state: 'live',
    seq,
    dataTimestamp: null,
  };
}

test('84M GTFS profiles are carried through the compact route catalogue with the verified crosswalk', () => {
  assert.equal(type1.gtfsSchedule?.routeId, '1349');
  assert.equal(type1.gtfsSchedule?.directionId, '1');
  assert.equal(type2.gtfsSchedule?.routeId, '1000634');
  assert.equal(type2.gtfsSchedule?.directionId, '1');
  assert.equal(type3.gtfsSchedule?.routeId, '1349');
  assert.equal(type3.gtfsSchedule?.directionId, '2');
  assert.equal(type1.gtfsSchedule?.origin.stopId, '36D7B643B6B5680A');
  assert.equal(type3.gtfsSchedule?.origin.stopId, '8569ED53DDB3A570');
});

test('a weekday peak candidate is supported at its origin while the circular pattern is outside its window', () => {
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, '2026-11-02T08:00:00+08:00')), 'supported');
  assert.equal(evaluateGtfsSchedule(type2.gtfsSchedule, bus(2, '2026-11-02T08:00:00+08:00')), 'outside-window');
});

test('ETAs are interpreted in Hong Kong local time and only the exact mapped origin call is eligible', () => {
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, '2026-11-02T00:00:00Z')), 'supported');
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, {
    ...bus(1, '2026-11-02T08:00:00+08:00'),
    stop: {operator: 'KMB', stopId: 'different-stop'},
  }), 'not-applicable');
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, {
    ...bus(1, '2026-11-02T08:00:00'),
  }), 'not-applicable');
});

test('calendar-date additions override the weekly range; removals override a running weekday', () => {
  const schedule: GtfsPatternSchedule = {
    source: 'td-pt-headway-gtfs',
    revisionDate: '2026-01-01',
    routeId: 'fixture',
    directionId: '1',
    origin: {operator: 'KMB', stopId: '36D7B643B6B5680A', sequence: 1},
    services: [{
      serviceId: 'fixture',
      days: [1],
      startDate: '20260101',
      endDate: '20260131',
      exceptions: [
        {date: '20260201', exceptionType: 1},
        {date: '20260112', exceptionType: 2},
      ],
      windows: [{startSeconds: 21_600, endSeconds: 28_800, headwaySeconds: 1_800}],
    }],
  };
  assert.equal(evaluateGtfsSchedule(schedule, bus(1, '2026-02-01T06:30:00+08:00')), 'supported');
  assert.equal(evaluateGtfsSchedule(schedule, bus(1, '2026-01-12T06:30:00+08:00')), 'outside-window');
  assert.equal(evaluateGtfsSchedule(schedule, bus(1, '2026-02-02T06:30:00+08:00')), 'not-applicable');
});

test('Sunday and public-holiday exceptions use the GTFS service calendar, not weekday guesses', () => {
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, '2026-11-01T08:00:00+08:00')), 'outside-window');
  assert.equal(evaluateGtfsSchedule(type2.gtfsSchedule, bus(2, '2026-11-01T08:00:00+08:00')), 'supported');
  // 17 February 2026 is explicitly removed from weekday service_id 287 and added to the
  // Sunday/public-holiday service_id 448 in the checked official calendar.
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, bus(1, '2026-02-17T06:00:00+08:00')), 'outside-window');
  assert.equal(evaluateGtfsSchedule(type2.gtfsSchedule, bus(2, '2026-02-17T06:00:00+08:00')), 'supported');
});

test('a unique GTFS fit resolves a duplicate pattern while preserving all native candidates', () => {
  const peak = bus(1, '2026-11-02T19:45:00+08:00');
  const circular = bus(2, peak.etaIso!);
  const result = resolveDeparture({...peak, alternatives: [peak, circular], journeyAmbiguous: true}, catalogue);
  assert.equal(result.status, 'resolved');
  assert.equal(result.resolutionSource, 'td-gtfs');
  assert.equal(result.entry?.serviceType, 2);
  assert.deepEqual(result.candidates.map(row => row.serviceType), [1, 2]);
  assert.equal(result.gtfsEvidence?.status, 'unique-fit');
  assert.equal(result.gtfsEvidence?.basis, 'origin-window');
  assert.equal(result.gtfsEvidence?.recommended?.serviceType, 2);
  assert.equal(result.gtfsEvidence?.supported[0]?.serviceType, 2);
  assert.equal(result.gtfsEvidence?.outsideWindow[0]?.serviceType, 1);
});

test('an out-of-window single pattern is flagged but never reassigned to a different journey', () => {
  const result = resolveDeparture(bus(1, '2026-11-02T19:45:00+08:00'), catalogue);
  assert.equal(result.status, 'resolved');
  assert.equal(result.entry?.serviceType, 1);
  assert.equal(result.gtfsEvidence?.status, 'outside-window');
  assert.equal(result.gtfsEvidence?.recommended, null);
});

test('intermediate calls use a mapped whole-trip envelope; the terminal uses its exact GTFS offset', () => {
  const type1Call2 = type1.gtfsSchedule!.calls!.find(call => call.sequence === 2)!;
  const type2Call2 = type2.gtfsSchedule!.calls!.find(call => call.sequence === 2)!;
  assert.equal(type1Call2.stopId, type2Call2.stopId);
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, {
    ...bus(1, '2026-11-02T10:00:00+08:00', 2),
    stop: {operator: 'KMB', stopId: type1Call2.stopId},
  }), 'supported');
  assert.equal(evaluateGtfsSchedule(type2.gtfsSchedule, {
    ...bus(2, '2026-11-02T10:00:00+08:00', 2),
    stop: {operator: 'KMB', stopId: type2Call2.stopId},
  }), 'outside-window');
  assert.equal(evaluateGtfsSchedule(type1.gtfsSchedule, {
    ...bus(1, '2026-11-02T10:00:00+08:00', 2),
    stop: {operator: 'KMB', stopId: 'not-a-mapped-kmb-call'},
  }), 'not-applicable');
  const terminal = type3.gtfsSchedule!.calls!.find(call => call.sequence === type3.gtfsSchedule!.terminalSequence)!;
  assert.equal(evaluateGtfsSchedule(type3.gtfsSchedule, {
    ...bus(3, '2026-11-02T06:56:00+08:00', terminal.sequence),
    stop: {operator: 'KMB', stopId: terminal.stopId},
  }), 'supported');
});

test('a unique intermediate-envelope fit resolves the shared 84M call without losing alternatives', () => {
  const type1Call2 = type1.gtfsSchedule!.calls!.find(call => call.sequence === 2)!;
  const type2Call2 = type2.gtfsSchedule!.calls!.find(call => call.sequence === 2)!;
  const first = {
    ...bus(1, '2026-11-02T10:00:00+08:00', 2),
    stop: {operator: 'KMB' as const, stopId: type1Call2.stopId},
  };
  const second = {
    ...bus(2, first.etaIso!, 2),
    stop: {operator: 'KMB' as const, stopId: type2Call2.stopId},
  };
  const result = resolveDeparture({...first, alternatives: [first, second], journeyAmbiguous: true}, catalogue);
  assert.equal(result.status, 'resolved');
  assert.equal(result.resolutionSource, 'td-gtfs');
  assert.equal(result.entry?.serviceType, 1);
  assert.deepEqual(result.candidates.map(row => row.serviceType), [1, 2]);
  assert.equal(result.gtfsEvidence?.basis, 'route-envelope');
  assert.equal(result.gtfsEvidence?.status, 'unique-fit');
});
