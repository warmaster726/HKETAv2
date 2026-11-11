import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildKmbGtfsSchedules, parseCsv} from '../lib/kmb-gtfs-schedules.mjs';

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
});

test('CSV parsing preserves quoted commas and escaped quotes', () => {
  assert.deepEqual(parseCsv('route_id,route_long_name\r\n1349,"84M, CHEVALIER ""GARDEN"""\r\n'), [
    {route_id: '1349', route_long_name: '84M, CHEVALIER "GARDEN"'},
  ]);
});

test('builder keeps weekly calendars, exception dates, frequency windows, and verified route IDs', () => {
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
    ],
    frequencies: [
      {trip_id: '1349-1-287-0600', start_time: '06:00:00', end_time: '06:27:00', headway_secs: '1620'},
      {trip_id: '1349-2-287-0615', start_time: '06:15:00', end_time: '07:45:00', headway_secs: '1800'},
      {trip_id: '1000634-1-448-0530', start_time: '05:30:00', end_time: '08:00:00', headway_secs: '1500'},
      {trip_id: '1000634-1-287-1005', start_time: '10:05:00', end_time: '10:35:00', headway_secs: '1800'},
    ],
    calendar: [
      {service_id: '287', monday: '1', tuesday: '1', wednesday: '1', thursday: '1', friday: '1', saturday: '0', sunday: '0', start_date: '20200101', end_date: '20991231'},
    ],
    calendarDates: [{service_id: '448', date: '20260217', exception_type: '1'}],
  });
  assert.equal(rows.patterns['KMB:84M:O:1'].routeId, '1349');
  assert.equal(rows.patterns['KMB:84M:O:1'].services[0].days.includes(1), true);
  assert.deepEqual(rows.patterns['KMB:84M:O:1'].services[0].windows[0], {
    startSeconds: 21600, endSeconds: 23220, headwaySeconds: 1620,
  });
  const addedOnlyService = rows.patterns['KMB:84M:O:2'].services.find(service => service.serviceId === '448');
  assert.deepEqual(addedOnlyService, {
    serviceId: '448',
    days: [],
    startDate: '20260217',
    endDate: '20260217',
    exceptions: [{date: '20260217', exceptionType: 1}],
    windows: [{startSeconds: 19800, endSeconds: 28800, headwaySeconds: 1500}],
  });
  assert.equal(rows.patterns['KMB:84M:O:3'].directionId, '2');
  assert.equal(rows.verifiedMappings.find(row => row.key === 'KMB:84M:O:3').crosswalkEvidence.gtfsTripId, '1349-2-287-0615');
});
