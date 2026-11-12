import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildKmbGtfsSchedules, parseCsv, parseTripStopTimes} from '../lib/kmb-gtfs-schedules.mjs';

const source = JSON.parse(readFileSync(new URL('../../data/kmb-gtfs-schedules.json', import.meta.url), 'utf8'));
const routeIndex = JSON.parse(readFileSync(new URL('../../data/routes.index.json', import.meta.url), 'utf8'));

test('the 84M schedule input contains only the three verified KMB service-type mappings', () => {
  assert.deepEqual(Object.keys(source.patterns).sort(), [
    'KMB:84M:O:1', 'KMB:84M:O:2', 'KMB:84M:O:3',
  ]);
  const attached = routeIndex.routes.filter(row => row.gtfs).map(row => `KMB:${row.code}:${row.dir}:${row.st}`).sort();
  assert.deepEqual(attached, Object.keys(source.patterns).sort());
  assert.ok(Object.values(source.patterns).every(pattern => pattern.source === 'td-pt-headway-gtfs'));
  const evidence = Object.fromEntries(source.verifiedMappings.map(row => [row.key, row.crosswalkEvidence]));
  assert.deepEqual(Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, [value.kmbStopCount, value.gtfsTripId, value.gtfsStopCount, value.matchedBoardingCalls]])), {
    'KMB:84M:O:1': [15, '1349-1-287-0600', 16, 15],
    'KMB:84M:O:2': [42, '1000634-1-287-1005', 42, 42],
    'KMB:84M:O:3': [18, '1349-2-287-0615', 18, 18],
  });
  assert.equal(source.patterns['KMB:84M:O:1'].calls.length, 15);
  assert.equal(source.patterns['KMB:84M:O:1'].terminalSequence, undefined);
  assert.equal(source.patterns['KMB:84M:O:2'].terminalSequence, 42);
  assert.equal(source.patterns['KMB:84M:O:3'].terminalSequence, 18);
  assert.deepEqual(
    [...new Set(Object.values(source.patterns).flatMap(pattern => pattern.services.map(service => service.maxJourneyDurationSeconds)))].sort(),
    [2460, 3180],
  );
  assert.ok(Object.values(source.patterns).flatMap(pattern => pattern.services)
    .flatMap(service => service.windows)
    .every(window => Number.isInteger(window.journeyDurationSeconds) && window.journeyDurationSeconds > 0));
});

test('CSV parsing preserves quoted commas and escaped quotes', () => {
  assert.deepEqual(parseCsv('route_id,route_long_name\r\n1349,"84M, CHEVALIER ""GARDEN"""\r\n'), [
    {route_id: '1349', route_long_name: '84M, CHEVALIER "GARDEN"'},
  ]);
});

test('stop_times extraction reads only requested trip rows from the large table', () => {
  const text = 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n' +
    'wanted,06:00:00,06:00:00,1,1,0,0\n' +
    'other,06:01:00,06:01:00,2,1,0,0\n' +
    'wanted,06:41:00,06:41:00,3,2,0,1\n';
  assert.deepEqual(parseTripStopTimes(text, new Set(['wanted'])).map(row => [row.trip_id, row.stop_sequence]), [
    ['wanted', '1'], ['wanted', '2'],
  ]);
});

function kmbCalls(count, origin) {
  return Array.from({length: count}, (_, index) => ({
    sequence: index + 1,
    stopId: index === 0 ? origin : `KMB-${count}-${index + 1}`,
  }));
}

function stopTimesForTrip(tripId, count, start, end, routeKey) {
  return Array.from({length: count}, (_, index) => ({
    trip_id: tripId,
    arrival_time: index === 0 ? start : index === count - 1 ? end : '',
    departure_time: index === 0 ? start : index === count - 1 ? end : '',
    stop_id: `${routeKey}-${index + 1}`,
    stop_sequence: String(index + 1),
    pickup_type: index === 0 ? '1' : '0',
    drop_off_type: index === count - 1 ? '1' : '0',
  }));
}

test('builder keeps calendars, windows, reviewed KMB calls, and GTFS route durations', () => {
  const rows = buildKmbGtfsSchedules({
    revisionDate: '2026-01-01',
    routes: [
      {route_id: '1349', agency_id: 'KMB', route_short_name: '84M', route_long_name: '84M (PEAK HOURS SERVICE)'},
      {route_id: '1000634', agency_id: 'KMB', route_short_name: '84M', route_long_name: '84M (CIRCULAR) (NON-PEAK HOURS SERVICE)'},
    ],
    trips: [
      {route_id: '1349', service_id: '287', trip_id: '1349-1-287-0600'},
      {route_id: '1349', service_id: '287', trip_id: '1349-2-287-0615'},
      {route_id: '1000634', service_id: '448', trip_id: '1000634-1-448-0530'},
      {route_id: '1000634', service_id: '287', trip_id: '1000634-1-287-1005'},
      {route_id: '1000634', service_id: '287', trip_id: '1000634-1-287-1115'},
    ],
    frequencies: [
      {trip_id: '1349-1-287-0600', start_time: '06:00:00', end_time: '06:27:00', headway_secs: '1620'},
      {trip_id: '1349-2-287-0615', start_time: '06:15:00', end_time: '07:45:00', headway_secs: '1800'},
      {trip_id: '1000634-1-448-0530', start_time: '05:30:00', end_time: '08:00:00', headway_secs: '1500'},
      {trip_id: '1000634-1-287-1005', start_time: '10:05:00', end_time: '10:35:00', headway_secs: '1800'},
      {trip_id: '1000634-1-287-1115', start_time: '11:15:00', end_time: '11:45:00', headway_secs: '1800'},
    ],
    calendar: [
      {service_id: '287', monday: '1', tuesday: '1', wednesday: '1', thursday: '1', friday: '1', saturday: '0', sunday: '0', start_date: '20200101', end_date: '20991231'},
    ],
    calendarDates: [{service_id: '448', date: '20260217', exception_type: '1'}],
    stopTimes: [
      ...stopTimesForTrip('1349-1-287-0600', 16, '06:00:00', '06:41:00', 'GTFS-1349-1'),
      ...stopTimesForTrip('1349-2-287-0615', 18, '06:15:00', '06:56:00', 'GTFS-1349-2'),
      ...stopTimesForTrip('1000634-1-448-0530', 42, '05:30:00', '06:23:00', 'GTFS-1000634-1'),
      ...stopTimesForTrip('1000634-1-287-1005', 42, '10:05:00', '10:58:00', 'GTFS-1000634-1'),
      ...stopTimesForTrip('1000634-1-287-1115', 42, '11:15:00', '12:05:00', 'GTFS-1000634-1'),
    ],
    kmbCalls: {
      'KMB:84M:O:1': kmbCalls(15, '36D7B643B6B5680A'),
      'KMB:84M:O:2': kmbCalls(42, '36D7B643B6B5680A'),
      'KMB:84M:O:3': kmbCalls(18, '8569ED53DDB3A570'),
    },
  });
  assert.equal(rows.patterns['KMB:84M:O:1'].routeId, '1349');
  assert.equal(rows.patterns['KMB:84M:O:1'].services[0].days.includes(1), true);
  assert.deepEqual(rows.patterns['KMB:84M:O:1'].services[0].windows[0], {
    startSeconds: 21600, endSeconds: 23220, headwaySeconds: 1620, journeyDurationSeconds: 2460,
  });
  const weekdayCircular = rows.patterns['KMB:84M:O:2'].services.find(service => service.serviceId === '287');
  assert.deepEqual(weekdayCircular.windows.map(window => [window.startSeconds, window.endSeconds, window.journeyDurationSeconds]), [
    [36300, 38100, 3180], [40500, 42300, 3000],
  ]);
  assert.equal(rows.patterns['KMB:84M:O:1'].calls.length, 15);
  assert.equal(rows.patterns['KMB:84M:O:1'].terminalSequence, undefined);
  assert.equal(rows.patterns['KMB:84M:O:1'].services[0].maxJourneyDurationSeconds, 2460);
  const addedOnlyService = rows.patterns['KMB:84M:O:2'].services.find(service => service.serviceId === '448');
  assert.deepEqual(addedOnlyService, {
    serviceId: '448',
    days: [],
    startDate: '20260217',
    endDate: '20260217',
    exceptions: [{date: '20260217', exceptionType: 1}],
    windows: [{startSeconds: 19800, endSeconds: 28800, headwaySeconds: 1500, journeyDurationSeconds: 3180}],
    maxJourneyDurationSeconds: 3180,
  });
  assert.equal(rows.patterns['KMB:84M:O:2'].terminalSequence, 42);
  assert.equal(rows.patterns['KMB:84M:O:3'].directionId, '2');
  assert.equal(rows.patterns['KMB:84M:O:3'].terminalSequence, 18);
  assert.equal(rows.verifiedMappings.find(row => row.key === 'KMB:84M:O:3').crosswalkEvidence.gtfsTripId, '1349-2-287-0615');
});
